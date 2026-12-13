---
paths:
  - "web/ChatFind.tsx"
  - "web/ChatSearch.tsx"
  - "web/find.ts"
  - "server/chatsearch.ts"
---

⌘F in a task: `web/ChatFind.tsx` (the find bar over the chat; CSS Custom Highlight API, no DOM changes; starts at the newest match, ↵ older, ⇧↵ newer, opens folded `<details>`), pure parts in `web/find.ts` (tested); App sends `OPEN_FIND` on ⌘F/Ctrl+F while a task is open.

⇧⌘F across all tasks: `web/ChatSearch.tsx` calls `GET /api/tasks/search` (`server/chatsearch.ts`, tested in `server/chatsearch.test.ts`), searching human-readable chat events (`user`, `assistant`, `ask`, `done`, `error`; skipping hidden events and tool noise) across the person's authorized tasks (`listFor(ctx)`). Supports quoted phrases, optional `archived=1` (`⌥A` toggle), and highlights matched ranges in snippets. Also available in ⌘K ("Search all chats") and `?` help.

The sidebar's task search (`byTab` in `web/App.tsx`) folds text the same way (`fold`, `hasFolded` in `web/find.ts`): a Turkish İ or ı counts as i, so "istanbul" finds a task titled "İstanbul" (plain `toLowerCase` makes İ two characters, i + a dot).
