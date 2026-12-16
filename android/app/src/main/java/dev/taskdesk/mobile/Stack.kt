package dev.taskdesk.mobile

import dev.taskdesk.mobile.api.ChatEvent
import dev.taskdesk.mobile.api.StackCard

/**
 * The decision stack (docs/cards.md "Decision stack"): which card shows, in which order, what it waits for, the counts.
 * The rules of web/stack.ts, one to one; StackRuleTest runs every case of web/stack.cases.json (change them together).
 */
object Stacks {
    /** The option of a pick without an option (server/stack.ts SKIP): Skip, or the person's instructions alone. */
    const val SKIP = -1

    data class Counts(val total: Int, val waiting: Int, val decided: Int, val running: Int, val done: Int, val failed: Int, val withdrawn: Int)

    /** A card that waits for the person: open, or brought back by the agent. */
    fun waiting(c: StackCard): Boolean = c.state == "open" || c.state == "back"
    fun shown(cards: List<StackCard>): List<StackCard> = cards.filter { it.state != "withdrawn" }

    /** The stack that waits: the newest one not closed and not rewound, with a card that waits. */
    fun openStack(events: List<ChatEvent>): ChatEvent? =
        events.lastOrNull { it.kind == "stack" && it.hidden == null && it.closed.isNullOrEmpty() && it.cards.orEmpty().any(::waiting) }

    /** Applies optimistic local closes so a closed stack leaves the dock at once, before the server confirms. */
    fun applyingClosed(events: List<ChatEvent>, closed: Map<String, String>): List<ChatEvent> =
        if (closed.isEmpty()) events
        else events.map { e ->
            val reason = if (e.kind == "stack" && e.closed.isNullOrEmpty()) closed[e.id] else null
            if (reason != null) e.copy(closed = reason) else e
        }

    /** A card with a question of the person the agent has not answered yet (server/cardqa.ts): it waits at the end of
     *  the queue and comes back with the answer. */
    fun asking(c: StackCard): Boolean = c.qa.orEmpty().any { it.a == null }

    /** The waiting cards in the order the person goes through them: the stack's order, the skipped ones after them (in
     *  skip order), and last the ones with an open question (in the stack's order). */
    fun queue(cards: List<StackCard>, skipped: List<String> = emptyList()): List<String> {
        val waitCards = cards.filter(::waiting)
        val askingIds = waitCards.filter(::asking).map { it.id }
        val wait = waitCards.map { it.id }.filter { it !in askingIds }
        val later = skipped.filter { it in wait }
        return wait.filter { it !in later } + later + askingIds
    }

    fun current(cards: List<StackCard>, skipped: List<String> = emptyList(), at: String? = null): StackCard? {
        val s = shown(cards)
        if (at != null) s.firstOrNull { it.id == at }?.let { return it }
        val first = queue(cards, skipped).firstOrNull() ?: return null
        return s.firstOrNull { it.id == first }
    }

    fun next(cards: List<StackCard>, skipped: List<String>, from: String?): String? {
        val q = queue(cards, skipped).filter { it != from }
        if (q.isEmpty()) return null
        val order = shown(cards).map { it.id }
        val at = if (from == null) -1 else order.indexOf(from)
        return q.firstOrNull { order.indexOf(it) > at && it !in skipped } ?: q[0]
    }

    fun previous(cards: List<StackCard>, from: String?): String? {
        val order = shown(cards).map { it.id }
        val i = if (from == null) order.size else order.indexOf(from).let { if (it < 0) order.size else it }
        return if (i > 0) order[i - 1] else null
    }

    /** Move back or forth along the shown cards (wrapping), without deciding or deferring anything. */
    fun navigate(cards: List<StackCard>, from: String?, direction: Int): String? {
        val order = shown(cards).map { it.id }
        if (order.size < 2) return from ?: order.firstOrNull()
        val i = from?.let { order.indexOf(it).takeIf { idx -> idx >= 0 } } ?: 0
        return order[(i + direction + order.size) % order.size]
    }

    fun waitsFor(cards: List<StackCard>, c: StackCard): List<String> =
        c.after.orEmpty().filter { id -> cards.firstOrNull { it.id == id }?.let(::waiting) ?: false }

    fun counts(cards: List<StackCard>): Counts {
        fun n(f: (StackCard) -> Boolean) = cards.count(f)
        return Counts(
            total = shown(cards).size, waiting = n(::waiting),
            decided = n { it.state in setOf("decided", "running", "done", "failed") },
            running = n { it.state == "running" }, done = n { it.state == "done" }, failed = n { it.state == "failed" },
            withdrawn = n { it.state == "withdrawn" },
        )
    }

    fun position(cards: List<StackCard>, id: String): Pair<Int, Int> {
        val s = shown(cards)
        return (s.indexOfFirst { it.id == id } + 1) to s.size
    }

    /** The word for a state (English, the key for tr()). */
    fun word(state: String): String = if (state == "back") "came back" else state

    private fun parts(cards: List<StackCard>, t: (String, Int) -> String): List<String> {
        val c = counts(cards)
        val decidedOnly = c.decided - c.running - c.done - c.failed
        return listOfNotNull(
            if (c.done > 0) t("{n} done", c.done) else null,
            if (c.running > 0) t("{n} running", c.running) else null,
            if (decidedOnly > 0) t("{n} decided", decidedOnly) else null,
            if (c.failed > 0) t("{n} failed", c.failed) else null,
            if (c.waiting > 0) t(if (c.waiting == 1) "{n} waits" else "{n} wait", c.waiting) else null,
            if (c.withdrawn > 0) t("{n} withdrawn", c.withdrawn) else null,
        )
    }

    /** "1 done · 1 running · 3 wait · 1 withdrawn" (English, like web/stack.ts stackLine; the cases check it). */
    fun line(cards: List<StackCard>): String = parts(cards) { k, n -> k.replace("{n}", n.toString()) }.joinToString(" · ").ifEmpty { "empty" }

    /** The same line in the app's language. */
    fun shownLine(cards: List<StackCard>): String = parts(cards) { k, n -> tr(if (k == "{n} waits") "{n} wait" else k, "n" to n) }.joinToString(" · ")

    /** "undo" while the agent has not started it, "ask" once it runs or is done, null without a decision. */
    fun undoKind(c: StackCard): String? = when {
        c.decision == null -> null
        c.state == "decided" -> "undo"
        c.state == "withdrawn" -> null
        else -> "ask"
    }
}
