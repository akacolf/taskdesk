---
paths:
  - "web/tasktemplates.ts"
  - "web/tasktemplates.test.ts"
  - "web/TaskTemplates.tsx"
  - "server/tasktemplates.ts"
  - "server/tasktemplates.test.ts"
  - "server/routes/tasktemplates.ts"
---

Reusable task templates (New task › Templates chip, `⇧⌘L`, and ⌘K → "Task templates"): per-person saved prompts with optional `{{variable}}` placeholders, description, tags, and default folder.

- **Pure rules (`web/tasktemplates.ts`, tested in `web/tasktemplates.test.ts`)**: `extractPlaceholders`, `renderTemplatePrompt`, `cleanTaskTemplate`, `filterTaskTemplates`, `sortTaskTemplates` (ranked by usage count, last used time, updated time, then name).
- **Storage (`server/tasktemplates.ts`, tested in `server/tasktemplates.test.ts`)**: `<DATA_DIR>/task-templates.json` (single-user) or `<DATA_DIR>/people/<id>/task-templates.json` (multiplayer), atomic `0600` temp+rename writes, `setAside` on corrupt JSON, at most 100 templates per person, case-insensitive duplicate name guard (409).
- **API (`server/routes/tasktemplates.ts`)**: `GET /api/task-templates`, `POST /api/task-templates`, `DELETE /api/task-templates/:id`, `POST /api/task-templates/:id/use`.
- **UI (`web/TaskTemplates.tsx`, wired in `web/NewSession.tsx`, `web/App.tsx`, `web/dialogs.tsx`)**: browse/search popover, inline `{{variable}}` fill form when a template contains placeholders, "Save draft as template" from the current composer draft, and full create/edit/delete management.
