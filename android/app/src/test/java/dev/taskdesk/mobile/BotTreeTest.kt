package dev.taskdesk.mobile

import dev.taskdesk.mobile.api.BotStats
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** The Bots tab's folder tree (Bots.tree, Bots.rows): projects A-Z, "No project" last, teams as subfolders. */
class BotTreeTest {
    private fun bot(id: String, company: String? = null, unit: String? = null) =
        BotStats(id = id, bot = BotStats.Info(name = id, company = company, unit = unit))

    private fun shape(rows: List<Bots.Row>): List<String> = rows.map { r ->
        when (r) {
            is Bots.Row.Head -> "  ".repeat(r.folder.depth) + "[" + r.folder.name + " " + r.folder.count + (if (r.folded) " folded" else "") + "]"
            is Bots.Row.Bot -> "  ".repeat(r.depth) + r.bot.id
        }
    }

    @Test fun `projects A-Z, their own Bots above the teams, No project last`() {
        val bots = listOf(
            bot("loose"),
            bot("api", " Zeta ", "Engineering / Platform"),
            bot("lead", "zeta", "Engineering"),
            bot("ceo", "Zeta"),
            bot("deep", "Acme", "A / B / C / D"),
        )
        val tree = Bots.tree(bots)
        assertEquals(listOf("Acme", "Zeta", ""), tree.map { it.name })
        assertEquals(Bots.NO_PROJECT_KEY, tree.last().key)
        assertFalse(Bots.flat(tree))
        assertEquals(
            listOf(
                "[Acme 1]", "  [A 1]", "    [B 1]", "      [C 1]", "        deep",
                "[Zeta 3]", "  ceo", "  [Engineering 2]", "    lead", "    [Platform 1]", "      api",
                "[ 1]", "  loose",
            ),
            shape(Bots.rows(tree, emptySet())),
        )
    }

    @Test fun `a folded folder hides what is in it and keeps its count`() {
        val tree = Bots.tree(listOf(bot("a", "Acme", "Ops"), bot("b", "Acme")))
        assertEquals(listOf("[Acme 2 folded]"), shape(Bots.rows(tree, setOf("p:acme"))))
        assertEquals(listOf("[Acme 2]", "  b", "  [Ops 1 folded]"), shape(Bots.rows(tree, setOf("p:acme/ops"))))
    }

    @Test fun `without any project the teams and Bots sit at the top`() {
        val tree = Bots.tree(listOf(bot("x", unit = "Sales"), bot("y")))
        assertTrue(Bots.flat(tree))
        assertEquals(listOf("y", "[Sales 1]", "  x"), shape(Bots.rows(tree, emptySet())))
        assertEquals(emptyList<Bots.Folder>(), Bots.tree(emptyList()))
    }
}
