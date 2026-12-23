package dev.taskdesk.mobile

import dev.taskdesk.mobile.api.ChatEvent
import org.junit.Assert.assertEquals
import org.junit.Test

/** Find in chat finds what the chat shows, with the one search rule (iOS ChatFindTests runs the same cases). */
class ChatFindTest {
    private fun finds(text: String, query: String): Boolean =
        ChatFind.matchingIndices(listOf(ChatEvent("a", kind = "assistant", text = text)), emptyMap(), query) == listOf(0)

    @Test fun caseAndAccentsDoNotCount() {
        assertEquals(true, finds("Die Straße nach Köln", "strasse"))
        assertEquals(true, finds("Die Straße nach Köln", "koln"))
        assertEquals(true, finds("Meet at the Café", "CAFE"))
        assertEquals(true, finds("Meet at the Cafe\u0301", "café"))
        assertEquals(true, finds("cafe", "Café"))
        assertEquals(false, finds("Die Straße nach Köln", "berlin"))
        // Two lines never join.
        assertEquals(false, finds("first\nsecond", "first second"))
    }

    @Test fun aPhraseAcrossMarkdownMarks() {
        assertEquals(true, finds("Run `pnpm test` before you push.", "run pnpm test before"))
        assertEquals(true, finds("**Fixed:** the login page.", "fixed: the login"))
        assertEquals(true, finds("See [the docs](https://example.com/a_(b)) first.", "the docs first"))
        assertEquals(true, finds("It is __really__ done", "is really done"))
        // As written still counts: names with underscores, the marks themselves, a link's address.
        assertEquals(true, finds("call parse_date now", "parse_date now"))
        assertEquals(true, finds("pass `**kwargs` on", "pass **kwargs on"))
        assertEquals(true, finds("**Fixed:** it", "**fixed"))
        assertEquals(true, finds("See [the docs](https://example.com/x)", "example.com"))
        assertEquals(false, finds("Run `pnpm test` before you push.", "test after"))
    }
}
