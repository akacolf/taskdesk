package dev.taskdesk.mobile

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue

/**
 * Which box a voice recording is for (a task id, or [NEW_TASK]) and which boxes a screen shows now. One for the app
 * (ui/Composer.kt `Recordings`): a card that opens, a turn that ends, the chat beside a preview, another task or the
 * list never end a recording; only the person does (Cancel, Text, Send). Pure, tested (RecordOwnerTest).
 */
class RecordOwner {
    /** The box that records now (null: none). */
    var box by mutableStateOf<String?>(null)
        private set
    private val shown = mutableStateMapOf<String, Int>()

    /** The mic is one: a box may start when no other box records. */
    fun mayStart(b: String): Boolean = box == null || box == b

    fun started(b: String) { box = b }

    /** The person ended it (Cancel, Text, Send). */
    fun ended() { box = null }

    fun records(b: String): Boolean = box == b

    /** A screen shows the box's composer, or no longer does. Never ends a recording. */
    fun show(b: String) { shown[b] = (shown[b] ?: 0) + 1 }
    fun hide(b: String) {
        val n = (shown[b] ?: 0) - 1
        if (n > 0) shown[b] = n else shown.remove(b)
    }

    fun shownCount(b: String): Int = shown[b] ?: 0

    /** The recording no screen shows: the RecordingPill shows it. */
    val away: String? get() = box?.takeIf { (shown[it] ?: 0) <= 0 }

    companion object {
        /** New task's box (the iPhone's DictationJobs.newTask). */
        const val NEW_TASK = "new"
    }
}
