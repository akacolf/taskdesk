// Bookmarked messages section in the Details panel (web/bookmarks.ts, server/routes/tasks.ts):
// lists the messages bookmarked in this task in conversation order; clicking one jumps smoothly to it in the chat,
// the pencil adds or edits a short note, and × removes it (with Undo). Only renders when the task has bookmarks.
import { useMemo, useState } from 'react';
import { api, type Bookmark, type ChatEvent, type Task } from './api.ts';
import { sortBookmarks } from './bookmarks.ts';
import { useT } from './i18n.ts';
import { I } from './icons.tsx';
import { ago } from './md.tsx';
import { record } from './undo.ts';
import { Button, IconButton } from './ui.tsx';
import { Input } from './components/ui/input.tsx';
import './css/bookmarks.css';

export const BOOKMARK_JUMP_EVENT = 'taskdesk:bookmark-jump';
export const BOOKMARK_STEP_EVENT = 'taskdesk:bookmark-step';

const FIRST = 8;
const FOLD_KEY = 'panel:bookmarks-folded';
const flash = (m: string) => window.dispatchEvent(new CustomEvent('taskdesk:flash', { detail: m }));

const ROLE_LABEL: Record<Bookmark['role'], string> = {
  user: 'You',
  assistant: 'Agent',
  card: 'Card',
};

export function BookmarksPanel({ task, events }: { task: Task; events: ChatEvent[] | undefined }) {
  const tr = useT();
  const items = useMemo(() => sortBookmarks(task.bookmarks ?? [], events), [task.bookmarks, events]);
  const [all, setAll] = useState(false);
  const [folded, setFolded] = useState(() => localStorage.getItem(FOLD_KEY) === '1');
  const [editing, setEditing] = useState<string | null>(null);
  const [draft, setDraft] = useState('');

  if (!items.length) return null;

  const fold = () => {
    localStorage.setItem(FOLD_KEY, folded ? '0' : '1');
    setFolded(!folded);
  };

  const jump = (evId: string) => {
    window.dispatchEvent(new CustomEvent(BOOKMARK_JUMP_EVENT, { detail: evId }));
  };

  const startEdit = (b: Bookmark) => {
    setEditing(b.evId);
    setDraft(b.note ?? '');
  };

  const saveEdit = (b: Bookmark) => {
    const next = draft.trim();
    setEditing(null);
    if (next === (b.note ?? '')) return;
    const prev = b.note ?? '';
    record(tr('Updated bookmark note'), () => api.setBookmark(task.id, { evId: b.evId, note: prev }));
    void api.setBookmark(task.id, { evId: b.evId, note: next }).catch((e: Error) => flash(e.message));
  };

  const remove = (b: Bookmark) => {
    record(tr('Removed bookmark'), () =>
      api.setBookmark(task.id, { evId: b.evId, excerpt: b.excerpt, role: b.role, ...(b.note ? { note: b.note } : {}) }),
    );
    void api.setBookmark(task.id, { evId: b.evId, remove: true }).catch((e: Error) => flash(e.message));
  };

  const shown = all ? items : items.slice(0, FIRST);

  return (
    <div className={`psec${folded ? ' folded' : ''}`} data-sec="bookmarks">
      <section className="bm-panel">
        <h3
          tabIndex={0}
          role="button"
          aria-expanded={!folded}
          title={`${folded ? tr('Open') : tr('Fold')} (↵)`}
          onClick={fold}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              fold();
            }
          }}
        >
          {tr('Bookmarks')} <span className="pcount">{items.length}</span>
        </h3>
        <div className="bm-list">
          {shown.map((b) => (
            <div key={b.evId} className="bm-row" data-testid="bookmark-row">
              {editing === b.evId ? (
                <form
                  className="bm-edit"
                  onSubmit={(e) => {
                    e.preventDefault();
                    saveEdit(b);
                  }}
                >
                  <Input
                    value={draft}
                    onChange={(e) => setDraft(e.target.value)}
                    placeholder={tr('Add a short note…')}
                    autoFocus
                    onKeyDown={(e) => {
                      if (e.key === 'Escape') {
                        e.stopPropagation();
                        setEditing(null);
                      }
                    }}
                    onBlur={() => saveEdit(b)}
                  />
                </form>
              ) : (
                <>
                  <Button
                    variant="ghost"
                    size="sm"
                    className="bm-go"
                    onClick={() => jump(b.evId)}
                    tip={tr('Jump to this message (⌥[ / ⌥])')}
                  >
                    <span className="bm-meta">
                      <span className={`bm-role r-${b.role}`}>{tr(ROLE_LABEL[b.role])}</span>
                      <span className="bm-time">{ago(b.at) === tr('now') ? tr('just now') : tr('{t} ago', { t: ago(b.at) })}</span>
                    </span>
                    {b.note ? (
                      <>
                        <span className="bm-note">{b.note}</span>
                        <span className="bm-excerpt sub">{b.excerpt}</span>
                      </>
                    ) : (
                      <span className="bm-excerpt">{b.excerpt}</span>
                    )}
                  </Button>
                  <span className="bm-acts">
                    <IconButton size="xs" className="bm-btn" label={tr('Edit note')} tip={tr('Add or edit note')} onClick={() => startEdit(b)}>
                      <I.pencil />
                    </IconButton>
                    <IconButton size="xs" className="bm-btn" label={tr('Remove bookmark')} tip={tr('Remove bookmark')} onClick={() => remove(b)}>
                      <I.close />
                    </IconButton>
                  </span>
                </>
              )}
            </div>
          ))}
        </div>
        {items.length > FIRST && (
          <Button variant="ghost" size="sm" className="pmore" onClick={() => setAll((v) => !v)}>
            {all ? tr('Show fewer') : tr('Show all {n}', { n: items.length })}
          </Button>
        )}
      </section>
    </div>
  );
}
