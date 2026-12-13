// Task templates picker & manager (New task chip + ⇧⌘L + ⌘K): browse, search, fill {{variables}}, and save reusable prompts.
import { useEffect, useMemo, useRef, useState } from 'react';
import { api, type TaskTemplate } from './api.ts';
import { I } from './icons.tsx';
import { useT } from './i18n.ts';
import { extractPlaceholders, filterTaskTemplates, renderTemplatePrompt, sortTaskTemplates } from './tasktemplates.ts';
import { Input } from './components/ui/input.tsx';
import { Textarea } from './components/ui/textarea.tsx';
import { Badge, Button, Empty, IconButton, Notice } from './ui.tsx';

type Mode =
  | { kind: 'browse' }
  | { kind: 'fill'; template: TaskTemplate }
  | { kind: 'edit'; editing: TaskTemplate | null };

export function TaskTemplatesPicker({
  currentPrompt,
  currentCwd,
  onApply,
  onClose,
}: {
  currentPrompt: string;
  currentCwd?: string;
  onApply: (prompt: string, cwd?: string) => void;
  onClose: () => void;
}) {
  const tr = useT();
  const [list, setList] = useState<TaskTemplate[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [q, setQ] = useState('');
  const [active, setActive] = useState(0);
  const [mode, setMode] = useState<Mode>({ kind: 'browse' });

  // Variable fill state
  const [vars, setVars] = useState<Record<string, string>>({});

  // Create / edit form state
  const [name, setName] = useState('');
  const [prompt, setPrompt] = useState('');
  const [description, setDescription] = useState('');
  const [tagsRaw, setTagsRaw] = useState('');
  const [cwd, setCwd] = useState('');
  const [saving, setSaving] = useState(false);

  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    api
      .taskTemplates()
      .then((res) => {
        if (!alive) return;
        setList(sortTaskTemplates(res.templates));
        setError(null);
      })
      .catch((e) => {
        if (alive) setError((e as Error).message);
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, []);

  const filtered = useMemo(() => filterTaskTemplates(list, q), [list, q]);
  useEffect(() => setActive(0), [q, mode.kind]);
  useEffect(() => {
    listRef.current?.querySelector('.pick-row.on')?.scrollIntoView({ block: 'nearest' });
  }, [active]);

  const applyTemplate = (t: TaskTemplate, renderedPrompt: string) => {
    void api.useTaskTemplate(t.id).catch(() => {});
    onApply(renderedPrompt, t.cwd);
  };

  const pickTemplate = (t: TaskTemplate) => {
    const placeholders = extractPlaceholders(t.prompt);
    if (placeholders.length > 0) {
      const init: Record<string, string> = {};
      for (const p of placeholders) init[p] = '';
      setVars(init);
      setMode({ kind: 'fill', template: t });
      return;
    }
    applyTemplate(t, t.prompt);
  };

  const openEditor = (editing: TaskTemplate | null) => {
    setError(null);
    if (editing) {
      setName(editing.name);
      setPrompt(editing.prompt);
      setDescription(editing.description ?? '');
      setTagsRaw((editing.tags ?? []).join(', '));
      setCwd(editing.cwd ?? '');
    } else {
      setName('');
      setPrompt(currentPrompt.trim());
      setDescription('');
      setTagsRaw('');
      setCwd(currentCwd ?? '');
    }
    setMode({ kind: 'edit', editing });
  };

  const save = async () => {
    if (saving || mode.kind !== 'edit') return;
    setSaving(true);
    setError(null);
    try {
      const tags = tagsRaw
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      const res = await api.saveTaskTemplate({
        ...(mode.editing ? { id: mode.editing.id } : {}),
        name,
        prompt,
        ...(description.trim() ? { description: description.trim() } : {}),
        ...(cwd.trim() ? { cwd: cwd.trim() } : {}),
        ...(tags.length ? { tags } : {}),
      });
      setList((prev) => sortTaskTemplates([res.template, ...prev.filter((t) => t.id !== res.template.id)]));
      setMode({ kind: 'browse' });
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const remove = async (t: TaskTemplate) => {
    try {
      await api.deleteTaskTemplate(t.id);
      setList((prev) => prev.filter((x) => x.id !== t.id));
    } catch (e) {
      setError((e as Error).message);
    }
  };

  if (mode.kind === 'fill') {
    const { template } = mode;
    const placeholders = extractPlaceholders(template.prompt);
    const preview = renderTemplatePrompt(template.prompt, vars);
    return (
      <div
        className="pick flex flex-col gap-2 p-3 w-80"
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            e.preventDefault();
            e.stopPropagation();
            setMode({ kind: 'browse' });
          }
        }}
      >
        <div className="flex items-center justify-between gap-2">
          <Button variant="ghost" size="sm" onClick={() => setMode({ kind: 'browse' })}>
            <I.back />
            <span>{template.name}</span>
          </Button>
          <Badge>{tr('{n} fields', { n: placeholders.length })}</Badge>
        </div>
        <div className="flex flex-col gap-2 max-h-56 overflow-y-auto">
          {placeholders.map((key, idx) => (
            <label key={key} className="flex flex-col gap-1 text-xs">
              <span className="font-mono text-muted-foreground">{`{{${key}}}`}</span>
              <Input
                autoFocus={idx === 0}
                value={vars[key] ?? ''}
                placeholder={key}
                onChange={(e) => setVars((prev) => ({ ...prev, [key]: e.target.value }))}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && (e.metaKey || e.ctrlKey || idx === placeholders.length - 1)) {
                    e.preventDefault();
                    applyTemplate(template, preview);
                  }
                }}
              />
            </label>
          ))}
        </div>
        <div className="flex items-center justify-end gap-1.5 pt-1">
          <Button variant="ghost" size="sm" onClick={() => setMode({ kind: 'browse' })}>
            {tr('Cancel')}
          </Button>
          <Button variant="primary" size="sm" onClick={() => applyTemplate(template, preview)}>
            {tr('Use template')}
          </Button>
        </div>
      </div>
    );
  }

  if (mode.kind === 'edit') {
    const placeholders = extractPlaceholders(prompt);
    return (
      <div
        className="pick flex flex-col gap-2 p-3 w-80"
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            e.preventDefault();
            e.stopPropagation();
            setMode({ kind: 'browse' });
          }
        }}
      >
        <div className="flex items-center justify-between gap-2">
          <span className="text-sm font-medium">
            {mode.editing ? tr('Edit template') : tr('New template')}
          </span>
          {placeholders.length > 0 && (
            <Badge>{tr('{n} fields', { n: placeholders.length })}</Badge>
          )}
        </div>
        <Input
          autoFocus
          value={name}
          maxLength={80}
          placeholder={tr('Template name (e.g. Review PR)')}
          aria-label={tr('Template name')}
          onChange={(e) => setName(e.target.value)}
        />
        <Textarea
          rows={4}
          value={prompt}
          placeholder={tr('Prompt text. Use {{variable}} for placeholders.')}
          aria-label={tr('Template prompt')}
          onChange={(e) => setPrompt(e.target.value)}
        />
        <Input
          value={description}
          maxLength={200}
          placeholder={tr('Short description (optional)')}
          aria-label={tr('Description')}
          onChange={(e) => setDescription(e.target.value)}
        />
        <Input
          value={tagsRaw}
          placeholder={tr('Tags, comma-separated (optional)')}
          aria-label={tr('Tags')}
          onChange={(e) => setTagsRaw(e.target.value)}
        />
        <Input
          value={cwd}
          placeholder={tr('Default folder (optional)')}
          aria-label={tr('Default folder')}
          spellCheck={false}
          onChange={(e) => setCwd(e.target.value)}
        />
        {error && <Notice tone="danger" inline>{error}</Notice>}
        <div className="flex items-center justify-end gap-1.5 pt-1">
          <Button variant="ghost" size="sm" onClick={() => setMode({ kind: 'browse' })}>
            {tr('Cancel')}
          </Button>
          <Button variant="primary" size="sm" disabled={saving || !name.trim() || !prompt.trim()} onClick={() => void save()}>
            {saving ? tr('Saving…') : tr('Save')}
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="pick w-80">
      <Input
        bare
        autoFocus
        className="pick-search"
        aria-label={tr('Search task templates')}
        placeholder={tr('Search templates…')}
        value={q}
        spellCheck={false}
        onChange={(e) => setQ(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') {
            e.preventDefault();
            setActive((a) => Math.min(Math.max(0, filtered.length - 1), a + 1));
          } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            setActive((a) => Math.max(0, a - 1));
          } else if (e.key === 'Enter') {
            e.preventDefault();
            const t = filtered[active];
            if (t) pickTemplate(t);
          } else if (e.key === 'Escape') {
            e.preventDefault();
            e.stopPropagation();
            onClose();
          }
        }}
      />
      {error && <Notice tone="danger" inline>{error}</Notice>}
      <div className="pick-list" ref={listRef}>
        {loading ? (
          <Empty>{tr('Loading…')}</Empty>
        ) : filtered.length === 0 ? (
          <Empty>{list.length === 0 ? tr('No task templates yet.') : tr('No template matches.')}</Empty>
        ) : (
          filtered.map((t, i) => {
            const fields = extractPlaceholders(t.prompt);
            return (
              <div
                key={t.id}
                className={`pick-row ${i === active ? 'on' : ''}`}
                onMouseEnter={() => setActive(i)}
                onClick={() => pickTemplate(t)}
              >
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-1.5">
                    <span className="truncate font-medium">{t.name}</span>
                    {fields.length > 0 && <Badge size="sm">{`{{${fields.length}}}`}</Badge>}
                  </div>
                  <div className="text-xs text-muted-foreground truncate">
                    {t.description || t.prompt}
                  </div>
                </div>
                <div className="flex items-center gap-0.5 shrink-0" onClick={(e) => e.stopPropagation()}>
                  <IconButton size="xs" label={tr('Edit template')} tip={tr('Edit')} onClick={() => openEditor(t)}>
                    <I.pencil />
                  </IconButton>
                  <IconButton size="xs" label={tr('Delete template')} tip={tr('Delete')} onClick={() => void remove(t)}>
                    <I.closeCard />
                  </IconButton>
                </div>
              </div>
            );
          })
        )}
      </div>
      <div className="flex items-center justify-between gap-2 px-2 py-1.5 border-t border-border">
        <Button variant="ghost" size="sm" onClick={() => openEditor(null)}>
          {currentPrompt.trim() ? tr('Save draft as template') : tr('New template')}
        </Button>
        <span className="text-xs text-muted-foreground">⇧⌘L</span>
      </div>
    </div>
  );
}
