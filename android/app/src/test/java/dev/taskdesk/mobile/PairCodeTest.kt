package dev.taskdesk.mobile

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** Every case of web/paircode.cases.json (web/paircode.test.ts runs them too), and the server's answer to a typed code. */
class PairCodeTest {
    private val file = Json.parseToJsonElement(javaClass.classLoader!!.getResource("paircode.cases.json")!!.readText()).jsonObject
    private fun cases(k: String) = file[k]!!.jsonArray.map { it.jsonObject }
    private fun strOrNull(e: kotlinx.serialization.json.JsonElement?) = if (e == null || e is JsonNull) null else e.jsonPrimitive.content

    @Test
    fun codes() {
        assertTrue(cases("codes").size > 5)
        for (c in cases("codes")) assertEquals(c["in"].toString(), strOrNull(c["out"]), PairCode.normalize(c["in"]!!.jsonPrimitive.content))
        for (c in cases("format")) assertEquals(c["out"]!!.jsonPrimitive.content, PairCode.format(c["in"]!!.jsonPrimitive.content))
    }

    @Test
    fun addresses() {
        for (c in cases("display")) assertEquals(c["out"]!!.jsonPrimitive.content, PairCode.displayAddress(c["host"]!!.jsonPrimitive.content, c["port"]!!.jsonPrimitive.int))
        for (c in cases("address")) {
            val o = c["out"]
            val want = if (o == null || o is JsonNull) null else PairCode.Address(o.jsonObject["host"]!!.jsonPrimitive.content, o.jsonObject["port"]!!.jsonPrimitive.int)
            assertEquals(c["in"].toString(), want, PairCode.parseAddress(c["in"]!!.jsonPrimitive.content))
        }
        assertEquals("https://192.0.2.10.sslip.io:8444/pair/ABCDEFGHJKMN", PairCode.url(PairCode.Address("192.0.2.10.sslip.io", 8444), "ABCDEFGHJKMN"))
    }

    @Test
    fun answers() {
        val a = PairCode.Address("192.0.2.10.sslip.io", 8444)
        val token = "a".repeat(40)
        val link = "taskdesk://join?control=https%3A%2F%2F192.0.2.10.sslip.io&target=taskdesk%3A5272&key=abc123&token=$token"
        assertEquals(PairCode.Result.Link(link), PairCode.answer(a, 200, """{"link":"$link"}"""))
        // A link for another server than the one typed is refused.
        val other = link.replace("192.0.2.10", "198.51.100.7")
        assertTrue(PairCode.answer(a, 200, """{"link":"$other"}""") is PairCode.Result.Problem)
        assertTrue(PairCode.answer(a, 200, """{"link":"not a link"}""") is PairCode.Result.Problem)
        // A wrong code (the server's JSON), a server without typed codes (its plain 404), too many tries.
        assertEquals(PairCode.Result.Problem("This code is wrong, used or expired. Make a new one on the computer."), PairCode.answer(a, 404, """{"error":"x"}"""))
        assertEquals(PairCode.Result.Problem("This server cannot take typed codes yet. Scan the QR code or paste the link."), PairCode.answer(a, 404, "Not found.\n"))
        assertEquals(PairCode.Result.Problem("Too many wrong codes. Wait 10 minutes, then try again."), PairCode.answer(a, 429, """{"error":"x"}"""))
        // A redirect is not followed (the client does not) and gives no link.
        assertTrue(PairCode.answer(a, 302, "") is PairCode.Result.Problem)
    }
}
