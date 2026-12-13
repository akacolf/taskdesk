// Settings › Memory (⇧J, ⌘K "Memory"): the person's Taskdesk memory (server/memory.ts, docs/memory.md), one store every
// model shares. The mode (Taskdesk memory, each model its own, off), full-text search, type filters and sorting,
// portable JSON/Markdown backup export & import with dry-run preview, each note inline to read, edit or forget (to the
// trash, with Undo), the trash, and the import of Claude Code's own memory. No dialogs.
// Keys: / search, N new note, E export JSON, I import JSON.
import { keyAway } from "./surface.tsx";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api, type MemoryHit, type MemoryImportResult, type MemoryMode, type MemoryNote, type MemoryNoteMeta, type MemoryState, type MemoryType } from "./api.ts";
import { SetAdvanced, SetGroup, SetRow, SetTitle } from "./Settings.tsx";
import { isTyping } from "./typing.ts";
import { uiLocale, useT } from "./i18n.ts";
import { Empty, Segmented, Select, Badge, Button, SkeletonRows, Switch } from "./ui.tsx";
import { Input } from "./components/ui/input.tsx";
import { Textarea } from "./components/ui/textarea.tsx";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "./components/ui/collapsible.tsx";
import { countNotesByType, filterAndSortNotes, type MemorySort, type MemoryTypeFilter } from "./memorylist.ts";
import "./css/memory.css";

/** ⌘K commands that trigger backup export/import on the Memory page. */
export const MEMORY_EXPORT = "taskdesk:memory-export";
export const MEMORY_IMPORT = "taskdesk:memory-import";

const MODES: [MemoryMode, string, string][] = [
  ["taskdesk", "Taskdesk memory", "One memory for every model: Claude Code, Codex, Antigravity and local models read and write the same notes, also after a switch"],
  ["native", "Each model its own", "Claude Code keeps its own memory; the other models get none from Taskdesk"],
  ["off", "Off", "No memory: agents start every session without notes"],
];
const TYPES: MemoryType[] = ["user", "feedback", "project", "reference"];
const TYPE_TIP: Record<MemoryType, string> = {
  user: "Who you are: role, preferences", // i18n-ignore: translated where shown
  feedback: "How agents should work, with the why", // i18n-ignore: translated where shown
  project: "Ongoing work, goals, decisions", // i18n-ignore: translated where shown
  reference: "Where something is: a URL, a dashboard, a ticket", // i18n-ignore: translated where shown
};
const kb = (b: number) => (b < 1024 ? `${b} B` : `${(b / 1024).toFixed(b < 10240 ? 1 : 0)} KB`);

/** The notes that match the search words (all words, in name, description or type), newest first. */
export function filterNotes(notes: MemoryNoteMeta[], q: string): MemoryNoteMeta[] {
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  const hit = (n: MemoryNoteMeta) => words.every((w) => `${n.name} ${n.description} ${n.type ?? ""}`.toLowerCase().includes(w));
  return notes.filter(hit).sort((a, b) => b.mtimeMs - a.mtimeMs);
}

function downloadText(filename: string, content: string, mime: string) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

type PendingImport = {
  fileName: string;
  bundle: unknown;
  overwrite: boolean;
  preview: MemoryImportResult;
};

export function MemoryPage({ flash }: { flash: (text: string) => void }) {
  const tr = useT();
  const [state, setState] = useState<MemoryState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const [typeFilter, setTypeFilter] = useState<MemoryTypeFilter>("all");
  const [sort, setSort] = useState<MemorySort>("newest");
  const [bodyHits, setBodyHits] = useState<MemoryHit[]>([]);
  const [searching, setSearching] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [busy, setBusy] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [importing, setImporting] = useState(false);
  const [pendingImport, setPendingImport] = useState<PendingImport | null>(null);
  // The note just forgotten: a row with Undo above the list (the trash below keeps it too).
  const [gone, setGone] = useState<string | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const load = useCallback(
    () =>
      api
        .memory()
        .then((s) => {
          setState(s);
          setError(null);
        })
        .catch((e) => setError((e as Error).message)),
    [],
  );
  useEffect(() => {
    void load();
  }, [load]);

  // Debounced full-text body search against GET /api/memory/search?q=
  useEffect(() => {
    const trimmed = q.trim();
    if (trimmed.length < 2) {
      setBodyHits([]);
      setSearching(false);
      return;
    }
    let cancelled = false;
    setSearching(true);
    const timer = window.setTimeout(() => {
      api
        .memorySearch(trimmed)
        .then((hits) => {
          if (!cancelled) setBodyHits(hits);
        })
        .catch(() => {
          if (!cancelled) setBodyHits([]);
        })
        .finally(() => {
          if (!cancelled) setSearching(false);
        });
    }, 180);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [q]);

  const exportNotes = useCallback(
    (format: "json" | "md" = "json") => {
      setExporting(true);
      api
        .exportMemory(format)
        .then((r) => {
          if (r.format === "md") {
            downloadText(r.filename, r.markdown, "text/markdown;charset=utf-8");
          } else {
            downloadText(r.filename, `${JSON.stringify(r.bundle, null, 2)}\n`, "application/json;charset=utf-8");
          }
          flash(r.count === 1 ? tr("Exported 1 note to {file}.", { file: r.filename }) : tr("Exported {n} notes to {file}.", { n: r.count, file: r.filename }));
        })
        .catch((e) => flash((e as Error).message))
        .finally(() => setExporting(false));
    },
    [flash, tr],
  );

  const previewImportFile = useCallback(
    async (file: File) => {
      setImporting(true);
      try {
        const text = await file.text();
        let parsed: unknown;
        try {
          parsed = JSON.parse(text);
        } catch {
          throw new Error(tr("That file is not valid JSON."));
        }
        const preview = await api.importMemoryBundle(parsed, { overwrite: false, dryRun: true });
        setPendingImport({ fileName: file.name, bundle: parsed, overwrite: false, preview });
      } catch (e) {
        flash((e as Error).message);
      } finally {
        setImporting(false);
      }
    },
    [flash, tr],
  );

  const toggleImportOverwrite = useCallback(
    async (overwrite: boolean) => {
      if (!pendingImport) return;
      setImporting(true);
      try {
        const preview = await api.importMemoryBundle(pendingImport.bundle, { overwrite, dryRun: true });
        setPendingImport((cur) => (cur ? { ...cur, overwrite, preview } : null));
      } catch (e) {
        flash((e as Error).message);
      } finally {
        setImporting(false);
      }
    },
    [pendingImport, flash],
  );

  const applyImport = useCallback(async () => {
    if (!pendingImport) return;
    setImporting(true);
    try {
      const res = await api.importMemoryBundle(pendingImport.bundle, { overwrite: pendingImport.overwrite, dryRun: false });
      setPendingImport(null);
      await load();
      const changed = res.added.length + res.updated.length;
      if (changed === 0) {
        flash(tr("Nothing to import: all notes already match or were skipped."));
      } else {
        flash(tr("Imported {added} new, {updated} updated.", { added: res.added.length, updated: res.updated.length }));
      }
    } catch (e) {
      flash((e as Error).message);
    } finally {
      setImporting(false);
    }
  }, [pendingImport, load, flash, tr]);

  // Keyboard shortcuts while this page is open: "/" searches, "N" adds a note, "E" exports JSON, "I" imports JSON.
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if (keyAway() || e.metaKey || e.ctrlKey || e.altKey || isTyping(e)) return;
      const k = e.key.toLowerCase();
      if (e.key === "/") {
        e.preventDefault();
        e.stopPropagation();
        searchRef.current?.focus();
      } else if (k === "n") {
        e.preventDefault();
        e.stopPropagation();
        setAdding(true);
      } else if (k === "e") {
        e.preventDefault();
        e.stopPropagation();
        exportNotes("json");
      } else if (k === "i") {
        e.preventDefault();
        e.stopPropagation();
        fileRef.current?.click();
      }
    };
    const onExport = (ev: Event) => exportNotes((ev as CustomEvent<"json" | "md">).detail === "md" ? "md" : "json");
    const onImport = () => fileRef.current?.click();
    window.addEventListener("keydown", on, true);
    window.addEventListener(MEMORY_EXPORT, onExport);
    window.addEventListener(MEMORY_IMPORT, onImport);
    return () => {
      window.removeEventListener("keydown", on, true);
      window.removeEventListener(MEMORY_EXPORT, onExport);
      window.removeEventListener(MEMORY_IMPORT, onImport);
    };
  }, [exportNotes]);

  const counts = useMemo(() => countNotesByType(state?.notes ?? []), [state]);
  const shown = useMemo(
    () => (state ? filterAndSortNotes(state.notes, { query: q, type: typeFilter, sort, bodyHits }) : []),
    [state, q, typeFilter, sort, bodyHits],
  );

  const setMode = (m: MemoryMode) =>
    void api
      .saveSettings({ memory: m })
      .then(() => load())
      .then(() => flash(m === "taskdesk" ? tr("Every model now shares one memory, from its next turn.") : m === "native" ? tr("Each model keeps its own memory from its next turn.") : tr("Memory is off from the next turn.")))
      .catch((e) => flash((e as Error).message));
  const importNow = () => {
    setBusy(true);
    api
      .importMemory()
      .then((r) => {
        const n = r.imported.length + r.updated.length;
        flash(n ? (n === 1 ? tr("{n} note from Claude Code imported.", { n }) : tr("{n} notes from Claude Code imported.", { n })) : tr("Nothing new in Claude Code's memory."));
        return load();
      })
      .catch((e) => flash((e as Error).message))
      .finally(() => setBusy(false));
  };
  const forget = (name: string) =>
    void api
      .forgetMemoryNote(name)
      .then(() => {
        setOpen(null);
        setGone(name);
        void load();
      })
      .catch((e) => flash((e as Error).message));
  const restore = (name: string) =>
    void api
      .restoreMemoryNote(name)
      .then(() => load())
      .then(() => flash(tr('"{name}" is back.', { name })))
      .catch((e) => flash((e as Error).message));

  if (error) return <SetTitle title={tr("Memory")}><Badge tone="bad">{error}</Badge></SetTitle>;
  if (!state)
    return (
      <>
        <SetTitle title={tr("Memory")} />
        <SetGroup title={tr("How agents remember")}>
          <SkeletonRows rows={2} label={tr("Loading…")} className="set-skel" />
        </SetGroup>
        <SetGroup title={tr("Notes")}>
          <SkeletonRows rows={4} label={tr("Loading…")} className="set-skel" />
        </SetGroup>
      </>
    );
  const l = state.lint;
  const issues = [
    l.duplicates.length && (l.duplicates.length === 1 ? tr("{n} pair that look like duplicates", { n: 1 }) : tr("{n} pairs that look like duplicates", { n: l.duplicates.length })),
    l.tooLong.length && tr("{n} too long", { n: l.tooLong.length }),
    l.gonePaths.length && tr("{n} with a path that is gone", { n: l.gonePaths.length }),
    l.secrets?.length && tr("{n} with a secret", { n: l.secrets.length }),
    l.indexOver && tr("the index is over 4 KB"),
  ].filter(Boolean) as string[];
  const filtered = Boolean(q.trim() || typeFilter !== "all");
  return (
    <>
      <input /* design-lint: allow hidden file picker for JSON backup import */
        ref={fileRef}
        type="file"
        hidden
        accept="application/json,.json"
        onChange={(e) => {
          const file = e.currentTarget.files?.[0];
          e.currentTarget.value = "";
          if (file) void previewImportFile(file);
        }}
      />
      <SetTitle title={tr("Memory")}>
        <Button size="sm" onClick={() => fileRef.current?.click()} disabled={importing} tip={tr("Import notes from a JSON backup · I")}>
          {tr("Import")}
        </Button>
        <Button size="sm" onClick={() => exportNotes("json")} disabled={exporting || !state.notes.length} tip={tr("Export all notes as JSON · E")}>
          {tr("Export")}
        </Button>
        <Button variant="primary" size="sm" onClick={() => setAdding(true)} tip={tr("Write a note yourself · N")}>
          {tr("Add note")}
        </Button>
      </SetTitle>
      {pendingImport && (
        <div className="mgroup mem-import-preview" role="region" aria-label={tr("Import preview")}>
          <div className="mrow mem-import-head">
            <span className="mem-name">{pendingImport.fileName}</span>
            <div className="mem-import-badges">
              <Badge tone="ok" size="sm">{tr("+{n} new", { n: pendingImport.preview.added.length })}</Badge>
              {pendingImport.preview.updated.length > 0 && (
                <Badge tone="warn" size="sm">{tr("~{n} updated", { n: pendingImport.preview.updated.length })}</Badge>
              )}
              {pendingImport.preview.skipped.length > 0 && (
                <Badge tone="neutral" size="sm">{tr("{n} existing", { n: pendingImport.preview.skipped.length })}</Badge>
              )}
              {pendingImport.preview.unchanged.length > 0 && (
                <Badge tone="neutral" size="sm">{tr("{n} unchanged", { n: pendingImport.preview.unchanged.length })}</Badge>
              )}
              {pendingImport.preview.invalid.length > 0 && (
                <Badge tone="bad" size="sm">{tr("{n} invalid", { n: pendingImport.preview.invalid.length })}</Badge>
              )}
            </div>
          </div>
          {(pendingImport.preview.skipped.length > 0 || pendingImport.preview.updated.length > 0) && (
            <div className="mrow mem-import-opt">
              <span>{tr("Overwrite existing notes that differ")}</span>
              <span className="mrow-fill" />
              <Switch
                checked={pendingImport.overwrite}
                onCheckedChange={(v) => void toggleImportOverwrite(v)}
                aria-label={tr("Overwrite existing notes")}
              />
            </div>
          )}
          {pendingImport.preview.invalid.length > 0 && (
            <div className="mrow mem-import-invalid muted">
              {pendingImport.preview.invalid.slice(0, 4).map((x) => `${x.name}: ${x.reason}`).join(" · ")}
              {pendingImport.preview.invalid.length > 4 ? ` · +${pendingImport.preview.invalid.length - 4}` : ""}
            </div>
          )}
          <div className="mrow mem-import-actions">
            <span className="mrow-fill" />
            <Button variant="ghost" size="sm" onClick={() => setPendingImport(null)} disabled={importing}>
              {tr("Cancel")}
            </Button>
            <Button
              variant="primary"
              size="sm"
              busy={importing}
              disabled={importing || (pendingImport.preview.added.length === 0 && pendingImport.preview.updated.length === 0)}
              onClick={() => void applyImport()}
            >
              {tr("Import {n}", { n: pendingImport.preview.added.length + pendingImport.preview.updated.length })}
            </Button>
          </div>
        </div>
      )}
      <SetGroup>
        <SetRow label={tr("How agents remember")} tip={tr("Taskdesk memory: one store in your home folder (~/.taskdesk/memory) that every model uses. Claude Code reads it as its own memory; the other models through Taskdesk's memory tools.")}>
          <Select
            className="mem-mode"
            ariaLabel={tr("How agents remember")}
            value={state.setting}
            onChange={(m) => setMode(m as MemoryMode)}
            options={MODES.map(([m, label, tip]) => ({
              value: m,
              short: tr(label),
              label: (
                <span className="mem-mode-opt">
                  <span>{tr(label)}</span>
                  <small>{tr(tip)}</small>
                </span>
              ),
            }))}
          />
        </SetRow>
        {state.mode !== state.setting && (
          <SetRow label={tr("This server")}>
            <span className="muted">{tr("An admin set it to “{mode}” for everyone", { mode: tr(MODES.find(([m]) => m === state.mode)?.[1] ?? "") })}</span>
          </SetRow>
        )}
      </SetGroup>
      {adding && (
        <SetGroup title={tr("New note")}>
          <NoteEditor
            onCancel={() => setAdding(false)}
            onSaved={(name) => {
              setAdding(false);
              void load();
              setOpen(name);
              flash(tr('Saved "{name}".', { name }));
            }}
          />
        </SetGroup>
      )}
      <SetGroup
        title={filtered ? tr("Notes · {n} of {total}", { n: shown.length, total: state.notes.length }) : tr("Notes")}
        tip={`${l.notes} · ${kb(l.bytes)} · ${tr("index {size}", { size: kb(l.indexBytes) })} · ${state.dir}`}
        actions={<Input ref={searchRef} className="set-input mem-search-input" placeholder={tr("Search notes & text  /")} value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.key === "Escape" && (setQ(""), e.currentTarget.blur())} aria-label={tr("Search notes")} spellCheck={false} />}
      >
        {state.notes.length > 0 && (
          <div className="mrow mem-toolbar">
            <Segmented
              tabs
              className="mem-filter-seg"
              label={tr("Filter by type")}
              value={typeFilter}
              onChange={(v) => setTypeFilter(v as MemoryTypeFilter)}
              options={[
                { value: "all", label: tr("All"), count: counts.all },
                ...TYPES.map((t) => ({ value: t, label: tr(t), count: counts[t] })),
              ]}
            />
            <span className="mrow-fill" />
            {searching && <span className="muted mem-searching">{tr("Searching…")}</span>}
            <Select
              className="mem-sort"
              ariaLabel={tr("Sort notes")}
              value={sort}
              onChange={(v) => setSort(v as MemorySort)}
              options={[
                { value: "newest", label: tr("Newest") },
                { value: "name", label: tr("Name A–Z") },
                { value: "size", label: tr("Largest") },
              ]}
            />
          </div>
        )}
        {gone && (
          <div className="mrow mem-gone">
            <span>
              {tr("Forgot “{name}”.", { name: gone })}
            </span>
            <span className="mrow-fill" />
            <Button variant="ghost" size="sm" onClick={() => (restore(gone), setGone(null))}>
              {tr("Undo")}
            </Button>
          </div>
        )}
        {shown.length === 0 && <Empty>{state.notes.length ? tr("No note matches.") : tr("No notes yet. Agents save what you tell them to remember, and the nightly run adds what the day taught.")}</Empty>}
        {shown.map(({ note: n, excerpt, bodyMatch }) => (
          <NoteRow key={n.name} note={n} excerpt={excerpt} bodyMatch={bodyMatch} open={open === n.name} onToggle={() => setOpen(open === n.name ? null : n.name)} onForget={() => forget(n.name)} onSaved={() => void load()} flash={flash} />
        ))}
      </SetGroup>
      <SetAdvanced>
        <SetRow label={tr("Import from Claude Code")} tip={tr("Bring in what Claude Code saved in its own memory folders (also runs every 6 hours)")}>
          <Button busy={busy} size="sm" onClick={importNow} disabled={busy}>
            {busy ? tr("Importing…") : tr("Import")}
          </Button>
        </SetRow>
        <div className="mrow mem-md-export">
          <span className="set-label">{tr("Readable Markdown copy")}</span>
          <span className="mrow-fill" />
          <Button size="sm" onClick={() => exportNotes("md")} disabled={exporting || !state.notes.length} tip={tr("Download all notes as one Markdown file")}>
            {tr("Export Markdown")}
          </Button>
        </div>
        {issues.length > 0 && (
          <SetRow label={tr("Notes to clean up")} tip={tr("The nightly run merges duplicates, removes what is stale and keeps the index small")}>
            <span className="muted">{issues.join(" · ")}</span>
          </SetRow>
        )}
        {state.trash.length > 0 && <SetRow label={tr("Trash")} tip={tr("Forgotten notes: bring one back with Restore. The trash keeps the last 200 for 180 days.")} />}
        {state.trash.slice(0, 8).map((t) => (
          <SetRow key={`${t.name}-${t.at}`} label={<span className="mem-trash-name">{t.name}</span>}>
            <span className="muted">{new Date(t.at).toLocaleDateString(uiLocale())}</span>
            {!state.notes.some((n) => n.name === t.name) && (
              <Button variant="ghost" size="sm" onClick={() => restore(t.name)}>
                {tr("Restore")}
              </Button>
            )}
          </SetRow>
        ))}
      </SetAdvanced>
    </>
  );
}

/** A note's day, short for a long list: "12 Dec", with the year only when it is not this year. */
function shortDay(d: Date): string {
  if (Number.isNaN(d.getTime())) return "";
  const thisYear = d.getFullYear() === new Date().getFullYear();
  return d.toLocaleDateString(uiLocale(), thisYear ? { day: "numeric", month: "short" } : { day: "numeric", month: "short", year: "numeric" });
}

function NoteRow({ note, excerpt, bodyMatch, open, onToggle, onForget, onSaved, flash }: { note: MemoryNoteMeta; excerpt?: string; bodyMatch?: boolean; open: boolean; onToggle: () => void; onForget: () => void; onSaved: () => void; flash: (t: string) => void }) {
  const tr = useT();
  const [full, setFull] = useState<MemoryNote | null>(null);
  const [editing, setEditing] = useState(false);
  useEffect(() => {
    if (!open) {
      setEditing(false);
      return;
    }
    api
      .memoryNote(note.name)
      .then(setFull)
      .catch((e) => flash((e as Error).message));
  }, [open, note.name, note.mtimeMs]);
  return (
    <Collapsible className={`mem-note ${open ? "open" : ""}`} open={open} onOpenChange={onToggle}>
      <CollapsibleTrigger className="mrow mem-head">
        <Badge className={`mem-type t-${note.type ?? "none"}`} tip={tr(TYPE_TIP[(note.type ?? "") as MemoryType] ?? "No type")}>
          {tr(note.type ?? "note")}
        </Badge>
        <span className="mem-text">
          <span className="mem-name">{note.name}</span>
          <span className="mem-desc">{note.description}</span>
          {excerpt && !open && (
            <span className="mem-excerpt">
              {bodyMatch ? <Badge size="sm" tone="neutral">{tr("in text")}</Badge> : null}
              <span>{excerpt}</span>
            </span>
          )}
        </span>
        <span className="muted mem-date" title={note.updated ?? new Date(note.mtimeMs).toISOString().slice(0, 10)}>{shortDay(note.updated ? new Date(note.updated) : new Date(note.mtimeMs))}</span>
      </CollapsibleTrigger>
      <CollapsibleContent>
      {full && !editing && (
        <div className="mem-body">
          <pre>{full.body}</pre>
          <div className="mem-meta muted">
            {full.source && <span>{tr("from {source}", { source: full.source })}</span>}
            {full.project && <span>{tr("only in {project}", { project: full.project })}</span>}
          </div>
          <div className="mem-actions">
            <Button variant="ghost" size="sm" onClick={() => setEditing(true)}>
              {tr("Edit")}
            </Button>
            <Button variant="ghost" size="sm" onClick={onForget} tip={tr("To the trash: Undo, or Restore below")}>
              {tr("Forget")}
            </Button>
          </div>
        </div>
      )}
      {full && editing && (
        <div className="mem-body">
          <NoteEditor
            note={full}
            onCancel={() => setEditing(false)}
            onSaved={() => {
              setEditing(false);
              onSaved();
              flash(tr('Saved "{name}".', { name: note.name }));
            }}
          />
        </div>
      )}
      </CollapsibleContent>
    </Collapsible>
  );
}

/** Inline editor of one note (new or existing): type, one-line description, the text. ⌘↵ saves, esc cancels. */
function NoteEditor({ note, onCancel, onSaved }: { note?: MemoryNote; onCancel: () => void; onSaved: (name: string) => void }) {
  const tr = useT();
  const [type, setType] = useState<MemoryType>(((note?.type as MemoryType) ?? "user") as MemoryType);
  const [description, setDescription] = useState(note?.description ?? "");
  const [body, setBody] = useState(note?.body ?? "");
  const [err, setErr] = useState<string | null>(null);
  const [similar, setSimilar] = useState(false);
  const save = () => {
    setErr(null);
    api
      .saveMemoryNote({ name: note?.name, type, description, body, ...(similar ? { new: true } : {}) })
      .then((r) => onSaved(r.name))
      .catch((e) => {
        const m = (e as Error).message;
        setErr(m);
        if (/nearly the same/.test(m)) setSimilar(true);
      });
  };
  const keys = (e: React.KeyboardEvent) => {
    if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
      e.preventDefault();
      save();
    } else if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      onCancel();
    }
  };
  return (
    <div className="mem-edit" onKeyDown={keys}>
      <Segmented className="mem-types" label={tr("Type")} value={type} onChange={setType} options={TYPES.map((t) => ({ value: t, label: tr(t), tip: tr(TYPE_TIP[t]) }))} />
      <Input className="set-input" placeholder={tr("One line: what it is and when it matters")} value={description} onChange={(e) => setDescription(e.target.value)} maxLength={200} autoFocus={!note} aria-label={tr("Description")} />
      <Textarea className="set-input mem-area" placeholder={type === "feedback" || type === "project" ? tr("The fact. Then a line **Why:** with the reason.") : tr("The fact, in plain words.")} value={body} onChange={(e) => setBody(e.target.value)} rows={Math.min(14, Math.max(4, body.split("\n").length + 1))} aria-label={tr("Text")} />
      {err && <div className="mem-err">{err}</div>}
      <div className="mem-actions">
        <Button variant="ghost" size="sm" onClick={onCancel}>
          {tr("Cancel")}
        </Button>
        <Button variant="primary" size="sm" onClick={save} disabled={!description.trim() || !body.trim()} tip="⌘↵">
          {similar ? tr("Save anyway") : tr("Save")}
        </Button>
      </div>
    </div>
  );
}
