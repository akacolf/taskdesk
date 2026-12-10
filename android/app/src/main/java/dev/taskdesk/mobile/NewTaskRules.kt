package dev.taskdesk.mobile

/** A new task shown before Taskdesk has it (ios NewTaskView `pendingTask`, web NewSession.tsx). Pure, tested. */
object NewTaskRules {
    private val random = java.security.SecureRandom()

    /** The task's id, picked by the app: 8 hex digits like the server's own (store.ts isTaskId). */
    fun newId(): String = "%08x".format(random.nextInt())

    /** The list's title until Taskdesk names it: the first line, at most 80 characters. */
    fun title(text: String): String {
        val first = text.trim().lineSequence().firstOrNull().orEmpty()
        return when {
            first.isEmpty() -> tr("New task")
            first.length > 80 -> first.take(77) + "…"
            else -> first
        }
    }

    /** Whether a poll should fetch `/events` for `openId`. A task that is still starting locally must wait until
     *  `POST /api/tasks` finishes (or the server's own task list `serverIds` already includes it), otherwise
     *  `GET /api/tasks/<id>/events` answers 404 "No such task". */
    fun shouldLoadEvents(openId: String?, startingIds: Set<String>, serverIds: Set<String>?): Boolean {
        if (openId == null) return false
        return openId !in startingIds || (serverIds != null && openId in serverIds)
    }

    /** Whether opening or viewing `id` may post `/seen`: skipped while the task is still starting locally. */
    fun shouldMarkSeen(id: String, startingIds: Set<String>): Boolean = id !in startingIds
}
