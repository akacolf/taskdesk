// ⇧⌘F: full-text search across all task chats (GET /api/tasks/search, server/chatsearch.ts).
// Debounces queries, ignores stale responses, highlights matched terms in snippets, and supports ↑/↓/↵/Esc navigation.
import { useEffect, useRef, useState } from "react";
import { api, type ChatSearchHit, type ChatSearchKind } from "./api.ts";
import { Input } from "./components/ui/input.tsx";
import { agoText } from "./ago.ts";
import { I } from "./icons.tsx";
import { useT } from "./i18n.ts";
import { Badge, Button, Dialog, Empty, SkeletonRows } from "./ui.tsx";
import "./css/chat-search.css";

function Highlighted({ text, ranges }: { text: string; ranges: [number, number][] }) {
  if (!ranges.length) return <>{text}</>;
  const parts: React.ReactNode[] = [];
  let cursor = 0;
  for (let i = 0; i < ranges.length; i++) {
    const [s, e] = ranges[i];
    if (s > cursor) parts.push(text.slice(cursor, s));
    parts.push(<mark key={i} className="csearch-mark">{text.slice(s, e)}</mark>);
    cursor = e;
  }
  if (cursor < text.length) parts.push(text.slice(cursor));
  return <>{parts}</>;
}

const folderBase = (cwd: string) => cwd.replace(/[\\/]+$/, "").split(/[\\/]/).pop() || cwd;

export function ChatSearch({
  onSelect,
  onClose,
}: {
  onSelect: (taskId: string, archived: boolean) => void;
  onClose: () => void;
}) {
  const tr = useT();
  const [query, setQuery] = useState("");
  const [archived, setArchived] = useState(false);
  const [hits, setHits] = useState<ChatSearchHit[]>([]);
  const [truncated, setTruncated] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [active, setActive] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const seq = useRef(0);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  useEffect(() => {
    const q = query.trim();
    const id = ++seq.current;
    if (!q) {
      setHits([]);
      setTruncated(false);
      setLoading(false);
      setError("");
      setActive(0);
      return;
    }
    setLoading(true);
    setError("");
    const timer = setTimeout(() => {
      api
        .searchChats(q, { archived, limit: 40 })
        .then((res) => {
          if (seq.current !== id) return;
          setHits(res.hits);
          setTruncated(res.truncated);
          setActive(0);
          setLoading(false);
        })
        .catch((e: unknown) => {
          if (seq.current !== id) return;
          setError(e instanceof Error ? e.message : String(e));
          setLoading(false);
        });
    }, 160);
    return () => clearTimeout(timer);
  }, [query, archived]);

  useEffect(() => {
    const el = listRef.current?.querySelector<HTMLElement>(".csearch-hit.active");
    el?.scrollIntoView({ block: "nearest" });
  }, [active]);

  const kindLabel = (k: ChatSearchKind) => {
    switch (k) {
      case "user": return tr("You");
      case "assistant": return tr("Agent");
      case "ask": return tr("Question");
      case "done": return tr("Done");
      case "error": return tr("Error");
    }
  };

  const openHit = (hit: ChatSearchHit | undefined) => {
    if (!hit) return;
    onSelect(hit.taskId, hit.archived);
    onClose();
  };

  return (
    <Dialog className="csearch-dialog" onClose={onClose} aria-label={tr("Search all chats")}>
      <div className="csearch-head">
        <span className="csearch-icon" aria-hidden>
          <I.search />
        </span>
        <Input
          bare
          ref={inputRef}
          value={query}
          placeholder={tr("Search messages across all tasks…")}
          aria-label={tr("Search messages across all tasks")}
          spellCheck={false}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown") {
              e.preventDefault();
              if (hits.length) setActive((i) => (i + 1) % hits.length);
            } else if (e.key === "ArrowUp") {
              e.preventDefault();
              if (hits.length) setActive((i) => (i - 1 + hits.length) % hits.length);
            } else if (e.key === "Enter") {
              e.preventDefault();
              openHit(hits[active]);
            } else if (e.key === "Escape") {
              e.preventDefault();
              onClose();
            } else if (e.altKey && e.key.toLowerCase() === "a") {
              e.preventDefault();
              setArchived((v) => !v);
            }
          }}
        />
        <Button
          variant={archived ? "outline" : "ghost"}
          size="sm"
          onClick={() => setArchived((v) => !v)}
          tip={tr("Include archived tasks · ⌥A")}
          aria-pressed={archived}
        >
          {tr("Archive")}
        </Button>
      </div>
      <div className="csearch-body" ref={listRef} role="listbox" aria-label={tr("Matching chats")}>
        {!query.trim() && (
          <Empty title={tr("Search across all task chats")}>
            {tr("Type words or “quoted phrases” to find messages, answers and summaries.")}
          </Empty>
        )}
        {query.trim() && loading && !hits.length && <SkeletonRows rows={4} label={tr("Searching…")} />}
        {error && <p className="muted csearch-note">{error}</p>}
        {query.trim() && !loading && !error && !hits.length && (
          <Empty title={tr("No matching messages")}>
            {archived ? tr("Try different words.") : tr("Try different words, or include archived tasks.")}
          </Empty>
        )}
        {hits.map((hit, idx) => (
          <div
            key={`${hit.taskId}:${hit.eventId}`}
            role="option"
            tabIndex={-1}
            aria-selected={idx === active}
            className={`csearch-hit ${idx === active ? "active" : ""}`}
            onMouseEnter={() => setActive(idx)}
            onClick={() => openHit(hit)}
          >
            <div className="csearch-hit-top">
              <span className="csearch-title">{hit.title}</span>
              {hit.archived && <Badge>{tr("Archived")}</Badge>}
              {hit.matches > 1 && <Badge>{tr("+{n} more", { n: hit.matches - 1 })}</Badge>}
              <span className="csearch-fill" />
              <span className="csearch-meta muted">{agoText(hit.eventAt, Date.now(), { date: true })}</span>
            </div>
            <div className="csearch-snippet">
              <span className="csearch-kind">{kindLabel(hit.eventKind)}</span>
              <Highlighted text={hit.snippet} ranges={hit.ranges} />
            </div>
            <div className="csearch-foot muted">{folderBase(hit.cwd)}</div>
          </div>
        ))}
        {truncated && <p className="muted csearch-note">{tr("Showing the newest matches. Add more words to narrow down.")}</p>}
      </div>
    </Dialog>
  );
}
