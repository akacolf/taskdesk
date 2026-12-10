package dev.taskdesk.mobile

import dev.taskdesk.mobile.api.BotStats
import dev.taskdesk.mobile.api.OwnTodo
import dev.taskdesk.mobile.api.TaskItem
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.time.ZoneOffset

/** The Bot sheet (BotRules), New task (NewTaskRules) and To-dos › Done (TodoRules.done). */
class BotsTodosTest {
    @Test fun money() {
        assertEquals("$12", BotRules.money(12.0))
        assertEquals("$12.50", BotRules.money(12.5))
        assertEquals("$150", BotRules.money(149.6))
        assertEquals("$12 / $150 a month", BotRules.spendText(12.0, 150.0))
        assertEquals("$3.20 this month", BotRules.spendText(3.2, 0.0))
        assertEquals("no budget", BotRules.spendText(0.0, 0.0))
    }

    @Test fun budgetField() {
        assertEquals(0.0, BotRules.budget(" ")!!, 0.0)
        assertEquals(12.5, BotRules.budget("12,5")!!, 0.0)
        assertNull(BotRules.budget("ten"))
        assertNull(BotRules.budget("-3"))
        assertEquals("", BotRules.budgetField(0.0))
        assertEquals("50", BotRules.budgetField(50.0))
    }

    @Test fun cronWords() {
        assertEquals("Every day 07:00", BotRules.cronWords("0 7 * * *"))
        assertEquals("Weekdays 09:00", BotRules.cronWords("0 9 * * 1-5"))
        assertEquals("Every 30 min", BotRules.cronWords("*/30 * * * *"))
        assertEquals("Every hour at :05", BotRules.cronWords("5 * * * *"))
        assertEquals("Every 2 h at :15", BotRules.cronWords("15 */2 * * *"))
        assertEquals("Fri 17:00", BotRules.cronWords("0 17 * * 5"))
        assertEquals("Mon, Wed 08:00, 18:00", BotRules.cronWords("0 8,18 * * 1,3"))
        assertEquals("0 0 1 * *", BotRules.cronWords("0 0 1 * *"))
        assertEquals("nonsense", BotRules.cronWords("nonsense"))
    }

    @Test fun whenText() {
        val now = 1_800_000_000_000L
        assertEquals("08:00", BotRules.whenText((now / 86_400_000 * 86_400_000 + 8 * 3_600_000L).toDouble(), now, ZoneOffset.UTC))
        assertTrue(BotRules.whenText((now + 2 * 86_400_000L).toDouble(), now, ZoneOffset.UTC).matches(Regex("[A-Z][a-z]{2} \\d\\d:\\d\\d")))
    }

    @Test fun botEdit() {
        val info = BotStats.Info(name = "Scout", face = "🔭", job = "Finds customers", budget = 50.0, level = 1)
        val same = BotRules.Edit("🔭", "Scout ", "Finds customers", "50", 1)
        assertTrue(same.valid)
        assertFalse(same.changed(info))
        val e = same.copy(name = "Finder", budget = "")
        assertTrue(e.changed(info))
        assertEquals(mapOf("face" to "🔭", "name" to "Finder", "job" to "Finds customers", "budget" to 0.0, "level" to 1), e.body())
        assertEquals("🔭 Finder", e.title("🔭 Scout", info))
        assertNull("a title the person changed stays", e.title("Lead finder", info))
        // A drawn glyph face has no text form: the title is just the name, and its color comes from the face.
        assertEquals("Finder", same.copy(face = "g:ghost:blue", name = "Finder").title("🔭 Scout", info))
        assertEquals("Scout", BotRules.botTitle("g:ghost:blue", "Scout"))
        assertEquals(0xFF5B8FD9, BotRules.glyphColor("g:ghost:blue"))
        assertNull(BotRules.glyphColor("🔭"))
        assertFalse(same.copy(budget = "x").valid)
        assertFalse(same.copy(job = " ").valid)
    }

    @Test fun newTask() {
        repeat(50) { assertTrue(NewTaskRules.newId().matches(Regex("^[0-9a-f]{8}$"))) }
        assertEquals("New task", NewTaskRules.title("  \n"))
        assertEquals("Fix the login", NewTaskRules.title("Fix the login\nand the tests"))
        assertEquals("x".repeat(77) + "…", NewTaskRules.title("x".repeat(100)))
        // Starting task: skip /events and /seen until POST /api/tasks finishes or the server's list includes it.
        assertFalse(NewTaskRules.shouldLoadEvents(null, emptySet(), null))
        assertFalse(NewTaskRules.shouldLoadEvents("abc12345", setOf("abc12345"), null))
        assertFalse(NewTaskRules.shouldLoadEvents("abc12345", setOf("abc12345"), setOf("other001")))
        assertTrue(NewTaskRules.shouldLoadEvents("abc12345", setOf("abc12345"), setOf("abc12345")))
        assertTrue(NewTaskRules.shouldLoadEvents("abc12345", emptySet(), null))
        assertFalse(NewTaskRules.shouldMarkSeen("abc12345", setOf("abc12345")))
        assertTrue(NewTaskRules.shouldMarkSeen("abc12345", emptySet()))
    }

    @Test fun doneTodos() {
        val own = listOf(
            OwnTodo(id = "a", text = "Open", at = 1.0),
            OwnTodo(id = "b", text = "Old tick", group = "g1", done = true, doneAt = 10.0),
            OwnTodo(id = "c", text = "New tick", done = true, doneAt = 20.0),
        )
        val tasks = listOf(
            TaskItem(id = "t1", owner = "me", doneTodos = listOf(TaskItem.DoneTodo(i = 2, text = "Card one", at = 15.0))),
            TaskItem(id = "t2", owner = "bob", doneTodos = listOf(TaskItem.DoneTodo(i = 0, text = "Not mine", at = 30.0))),
        )
        val all = TodoRules.done(own, tasks, "me", null)
        assertEquals(listOf("own:c", "own:b", "t1#2"), all.map { it.key })
        assertEquals("t1", all[2].taskId)
        assertEquals(2, all[2].index)
        assertNull(all[2].ownId)
        assertEquals("filtered: own ones of the group only", listOf("own:b"), TodoRules.done(own, tasks, "me", "g1").map { it.key })
        val many = (1..40).map { OwnTodo(id = "x$it", text = "$it", done = true, doneAt = it.toDouble()) }
        assertEquals(30, TodoRules.done(many, emptyList(), null, null).size)
    }
}
