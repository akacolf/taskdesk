package dev.taskdesk.mobile

import dev.taskdesk.mobile.api.ProviderUsage
import dev.taskdesk.mobile.api.json
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** One provider per agent (server/providers.ts baseIdOf, foldAccounts): a task on one of an agent's accounts shows as
 *  the agent, the accounts decode under it, and Use first builds the order the server takes. The iPhone's
 *  ProviderAccountsTests has the same cases. */
class ProviderAccountsTest {
    private fun provider(id: String, kind: String, email: String? = null) = ProviderUsage(id = id, kind = kind, name = id, email = email, ready = true, status = "ok")

    private val codex = provider("codex", "codex").copy(
        accounts = listOf(provider("codex", "codex", "a@example.com"), provider("codex-3", "codex", "b@example.com")),
        accountIds = listOf("codex", "codex-3"),
    )

    @Test fun agentOfAnAccount() {
        val list = listOf(provider("claude", "claude"), codex, provider("openrouter", "openrouter"))
        assertEquals("codex", ProviderUsage.agentOf("codex-3", list)?.id)
        assertEquals("codex", ProviderUsage.agentId("codex-3", list))
        assertEquals("codex", ProviderUsage.agentId("codex", list))
        assertEquals("openrouter", ProviderUsage.agentId("openrouter", list))
        // Not here (yet): the id itself, no agent.
        assertNull(ProviderUsage.agentOf("antigravity-2", list))
        assertEquals("antigravity-2", ProviderUsage.agentId("antigravity-2", list))
    }

    @Test fun pickerShowsTheAgent() {
        val list = listOf(codex)
        assertEquals(ModelRows.Pick("codex", "gpt-5"), dev.taskdesk.mobile.ui.agentPick(ModelRows.Pick("codex-3", "gpt-5"), list))
        assertEquals(ModelRows.Pick("auto", "auto"), dev.taskdesk.mobile.ui.agentPick(ModelRows.Pick("auto", "auto"), list))
        assertEquals(ModelRows.Pick("", ""), dev.taskdesk.mobile.ui.agentPick(ModelRows.Pick("", ""), list))
    }

    @Test fun decodesAccountsUnderTheAgent() {
        val p = json.decodeFromString(ProviderUsage.serializer(), """
            {"id":"codex","kind":"codex","name":"OpenAI Codex","ready":true,"status":"Ready","accountIds":["codex","codex-2"],
             "accountOrder":["codex-2"],
             "accounts":[{"id":"codex-2","kind":"codex","name":"OpenAI Codex 2","ready":true,"status":"Ready","email":"b@example.com",
                          "usage":[{"group":"Codex","window":"5h","pct":12}]},
                         {"id":"codex","kind":"codex","name":"OpenAI Codex","ready":false,"status":"Signed out","limitedUntil":5}]}
        """.trimIndent())
        assertEquals(listOf("codex", "codex-2"), p.accountIds)
        assertEquals(listOf("codex-2", "codex"), p.accountList.map { it.id })
        assertEquals(12.0, p.accountList[0].usage?.first()?.pct ?: 0.0, 0.0)
        assertEquals(5.0, p.accountList[1].limitedUntil ?: 0.0, 0.0)
        val one = json.decodeFromString(ProviderUsage.serializer(), """{"id":"x","kind":"codex","name":"X","ready":true,"status":""}""")
        assertTrue(one.accountList.isEmpty())
    }

    @Test fun useFirstOrderAndMenus() {
        val agent = codex.copy(accountOrder = listOf("codex", "gone"))
        assertEquals(listOf("codex-3", "codex"), ProviderMenu.useFirstOrder(agent, "codex-3", null))
        val v = AccountMenu.Viewer(false, null, false)
        assertEquals(listOf(ProviderMenu.Item.AddAccount, ProviderMenu.Item.Edit), ProviderMenu.agentItems(agent, emptyList(), v, adds = true))
        val second = ProviderMenu.accountItems(agent.accountList[1], 1, agent, v) { it }
        assertEquals(ProviderMenu.Item.UseFirst, second.first())
        assertTrue(ProviderMenu.Item.Remove in second)
        assertFalse(ProviderMenu.Item.Edit in second)
        assertFalse(ProviderMenu.Item.UseFirst in ProviderMenu.accountItems(agent.accountList[0], 0, agent, v) { it })
    }
}
