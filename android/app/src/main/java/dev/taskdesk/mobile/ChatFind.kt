package dev.taskdesk.mobile

import dev.taskdesk.mobile.api.ChatEvent

/** Find text in an open chat (port of web/find.ts and ios/Dreamshift/ChatFind.swift). */
object ChatFind {
    /** The one search rule (SearchMatch.fold, docs/search.md): case and accents do not count, ß is ss. Line breaks stay, so
     *  two lines never join, and plain ASCII is folded right here: find reads every loaded message on each key. */
    fun fold(s: String): String {
        val out = StringBuilder(s.length)
        var i = 0
        while (i < s.length) {
            val c = s[i]
            if (c.code < 0x80) {
                out.append(if (c in 'A'..'Z') c + 32 else c)
                i++
                continue
            }
            var j = i
            while (j < s.length && s[j].code >= 0x80) j++
            out.append(SearchMatch.fold(s.substring(i, j)))
            i = j
        }
        return out.toString()
    }

    private val LINK_OR_CODE = Regex("(`[^`\\n]*`)|!?\\[((?:[^\\[\\]`\\n]|`[^`\\n]*`)*)]\\((?:[^()\\n]|\\([^()\\n]*\\))*\\)")
    private val CODE = Regex("`([^`\\n]*)`")
    private val UNDERSCORES = Regex("(^|[^\\p{L}\\p{N}_])(__?)(?=\\S)(.+?)(?<=\\S)\\2(?![\\p{L}\\p{N}_])")

    /** A message as the chat shows it, without its Markdown marks (web/headline.ts `noMarks`): "Run `pnpm test` before" is
     *  "Run pnpm test before", a link is its text. Inline code keeps every sign it holds. */
    fun noMarks(text: String): String {
        val linked = if ("](" !in text) text else LINK_OR_CODE.replace(text) { it.groupValues[1] + it.groupValues[2] }
        fun plain(part: String): String {
            val bare = if ('_' in part) UNDERSCORES.replace(part) { it.groupValues[1] + it.groupValues[3] } else part
            return bare.replace("*", "").replace("`", "")
        }
        val out = StringBuilder()
        var at = 0
        for (m in CODE.findAll(linked)) {
            out.append(plain(linked.substring(at, m.range.first))).append(m.groupValues[1])
            at = m.range.last + 1
        }
        return out.append(plain(linked.substring(at))).toString()
    }

    /** Whether an event has `q` (folded): as written, or as the chat shows it. */
    private fun hits(e: ChatEvent, q: String): Boolean {
        val text = searchableText(e)
        return fold(text).contains(q) || (MARKS.any { it in text } && fold(noMarks(text)).contains(q))
    }
    private const val MARKS = "*_`["

    fun searchableText(e: ChatEvent): String = buildList {
        e.text?.takeIf { it.isNotEmpty() }?.let(::add)
        e.question?.takeIf { it.isNotEmpty() }?.let(::add)
        e.context?.takeIf { it.isNotEmpty() }?.let(::add)
        e.summary?.takeIf { it.isNotEmpty() }?.let(::add)
        e.label?.takeIf { it.isNotEmpty() }?.let(::add)
        e.reason?.takeIf { it.isNotEmpty() }?.let(::add)
        e.options?.forEach { o ->
            add(o.label)
            o.description?.takeIf { it.isNotEmpty() }?.let(::add)
        }
    }.joinToString("\n")

    /** Indices in `rows` whose event (or grouped tools) matches `query`. */
    fun matchingIndices(rows: List<ChatEvent>, toolRuns: Map<String, List<ChatEvent>>, query: String): List<Int> {
        val q = fold(query).trim()
        if (q.isEmpty()) return emptyList()
        return buildList {
            rows.forEachIndexed { idx, e ->
                val list = toolRuns[e.id] ?: listOf(e)
                if (list.any { hits(it, q) }) add(idx)
            }
        }
    }

    /** Indices in `shown` (including folded turns) matching `query`. */
    fun matchingShownIndices(shown: List<TurnFold.Shown>, toolRuns: Map<String, List<ChatEvent>>, query: String): List<Int> {
        val q = fold(query).trim()
        if (q.isEmpty()) return emptyList()
        return buildList {
            shown.forEachIndexed { idx, item ->
                val hit = when (item) {
                    is TurnFold.Shown.One -> (toolRuns[item.e.id] ?: listOf(item.e)).any { hits(it, q) }
                    is TurnFold.Shown.Turn -> item.events.any { e ->
                        (toolRuns[e.id] ?: listOf(e)).any { hits(it, q) }
                    }
                    is TurnFold.Shown.FileOverlaps -> item.alerts.any { hits(it, q) }
                }
                if (hit) add(idx)
            }
        }
    }

    fun step(current: Int, count: Int, delta: Int): Int {
        if (count <= 0) return -1
        if (current < 0) return if (delta >= 0) 0 else count - 1
        return ((current + delta) % count + count) % count
    }

    fun countLabel(current: Int, count: Int, query: String): String {
        if (query.trim().isEmpty()) return ""
        if (count == 0) return tr("No results")
        return tr("{n} of {count}", "n" to (current + 1), "count" to count)
    }
}
