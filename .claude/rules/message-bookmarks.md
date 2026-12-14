---
paths:
  - web/bookmarks.ts
  - web/bookmarks.test.ts
  - web/Bookmarks.tsx
  - server/bookmarks.test.ts
  - server/routes/tasks.ts
---

# Message bookmarks

People (and agents via `api`) can bookmark important messages in a task chat so they can jump back to them later without scrolling or searching.

- **Data model (`web/bookmarks.ts`, `Task.bookmarks` in `server/store.ts` & `web/api.ts`):** `{ evId, excerpt, role, note?, at, by? }`, up to `MAX_BOOKMARKS` (100) per task. Pure helpers `applyBookmark`, `bookmarkExcerpt`, `bookmarkRole`, `sortBookmarks`, `nextBookmarkId`, `isBookmarked` are shared by server and web (`web/bookmarks.test.ts`).
- **API (`server/routes/tasks.ts`, tested in `server/bookmarks.test.ts`):**
  - `GET /api/tasks/:id/bookmarks` (`read`): returns bookmarks ordered by conversation position.
  - `POST /api/tasks/:id/bookmarks` (`reply`): adds a bookmark, edits/clears its `note`, or removes it (`remove: true`). When `excerpt` or `role` is omitted, the server derives them from the task's event log. Persists via `updateTask(task.id, { bookmarks })` so live SSE updates reach all clients.
- **UI (`web/Chat.tsx`, `web/Bookmarks.tsx`, `web/Panel.tsx`):**
  - Each user and assistant message has a bookmark toggle button in its action bar and a subtle accent indicator when bookmarked.
  - When a task has bookmarks, `BookmarksPanel` renders a foldable **Bookmarks** section in the Details panel with click-to-jump (expanding older messages if needed), inline note editing, and undoable removal.
- **Keyboard (`web/keymap.data.ts`, `web/App.tsx`):** `⌥[` (`task.bookmark-prev`) and `⌥]` (`task.bookmark-next`) cycle through bookmarked messages in conversation order; both are also listed in ⌘K and `?` help.
