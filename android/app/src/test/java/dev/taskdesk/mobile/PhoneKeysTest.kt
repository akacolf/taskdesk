package dev.taskdesk.mobile

import android.view.KeyEvent
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.doubleOrNull
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Test

/** PhoneKeys.kt against web/phonekeys.cases.json (the test resources include web/): the same keys as the web's keymap
 *  and the iPhone's PhoneKeys.swift, the rule for a key press while typing, J/K and the shortcut hints. */
class PhoneKeysTest {
    private val cases = Json.parseToJsonElement(javaClass.classLoader!!.getResource("phonekeys.cases.json")!!.readText()).jsonObject
    private fun list(k: String) = cases[k]!!.jsonArray.map { it.jsonObject }
    private fun str(o: JsonObject, k: String) = o[k]?.takeIf { it !is JsonNull }?.jsonPrimitive?.contentOrNull

    @Test
    fun keys() {
        val want = list("keys").map { "${str(it, "id")}|${str(it, "label")}|${it["keys"]!!.jsonArray.joinToString(" ") { k -> k.jsonPrimitive.content }}" }
        assertEquals(want, PhoneKeys.all.map { "${it.id}|${it.label}|${it.keys.joinToString(" ")}" })
    }

    @Test
    fun press() {
        for (c in list("press")) {
            val typing = c["typing"]!!.jsonPrimitive.booleanOrNull!!
            assertEquals("${str(c, "press")} typing=$typing", str(c, "expect"), PhoneKeys.match(str(c, "press")!!, typing))
        }
    }

    @Test
    fun step() {
        for (c in list("step")) {
            val l = c["list"]!!.jsonArray.map { it.jsonPrimitive.content }
            assertEquals(c.toString(), str(c, "expect"), PhoneKeys.step(l, str(c, "open"), c["by"]!!.jsonPrimitive.int))
        }
    }

    @Test
    fun keyEvents() {
        assertEquals("J", PhoneKeys.pressOf(KeyEvent.KEYCODE_J, ctrl = false, shift = false))
        assertEquals("⌘N", PhoneKeys.pressOf(KeyEvent.KEYCODE_N, ctrl = true, shift = false))
        assertEquals("⌘↵", PhoneKeys.pressOf(KeyEvent.KEYCODE_ENTER, ctrl = true, shift = false))
        assertEquals("⌘,", PhoneKeys.pressOf(KeyEvent.KEYCODE_COMMA, ctrl = true, shift = false))
        assertEquals("7", PhoneKeys.pressOf(KeyEvent.KEYCODE_7, ctrl = false, shift = false))
        assertNull(PhoneKeys.pressOf(KeyEvent.KEYCODE_E, ctrl = false, shift = true))
        assertNull(PhoneKeys.pressOf(KeyEvent.KEYCODE_E, ctrl = false, shift = false, alt = true))
        assertNull(PhoneKeys.pressOf(KeyEvent.KEYCODE_TAB, ctrl = false, shift = false))
        // Every key of the table is in the helper's list (Meta+/).
        for (k in PhoneKeys.all) for (p in k.keys) assertNotNull(p, PhoneKeys.helperKey(p))
        assertEquals(KeyEvent.KEYCODE_N to KeyEvent.META_CTRL_ON, PhoneKeys.helperKey("⌘N"))
    }

    @Test
    fun hints() {
        for (c in list("hints")) {
            var st = KeyHints.State()
            val off = c["off"]?.jsonPrimitive?.booleanOrNull == true
            for (s in c["steps"]!!.jsonArray.map { it.jsonObject }) {
                val key = str(s, "key")
                if (key != null) st = KeyHints.key(st, key) else {
                    val id = str(s, "tap")!!
                    assertNotNull(id, KeyHints.hints[id])
                    // Off: the switch stops them before the rule (KeyHints.tapped).
                    val next = if (off) null else KeyHints.tap(st, id, s["at"]!!.jsonPrimitive.doubleOrNull!!)
                    if (next != null) st = next
                    assertEquals("${str(c, "name")}: $id at ${s["at"]}", s["shows"]!!.jsonPrimitive.booleanOrNull, next != null)
                }
            }
        }
    }
}
