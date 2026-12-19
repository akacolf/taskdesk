package dev.taskdesk.mobile

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** The to-do import's file text: every case of web/csvtext.cases.json (the test resources include web/), the cases
 *  web/csvtext.test.ts and ios/DreamshiftTests/CsvTextTests.swift run too. */
class CsvTextTest {
    private val cases = Json.parseToJsonElement(javaClass.classLoader!!.getResource("csvtext.cases.json")!!.readText()).jsonObject

    @Test
    fun decodeCases() {
        val list = cases["decode"]!!.jsonArray
        assertTrue(list.size >= 8)
        for (c in list) {
            val o = c.jsonObject
            val hex = o["hex"]!!.jsonPrimitive.content
            val bytes = ByteArray(hex.length / 2) { hex.substring(it * 2, it * 2 + 2).toInt(16).toByte() }
            assertEquals(o["name"]!!.jsonPrimitive.content, o["text"]!!.jsonPrimitive.content, CsvText.decode(bytes))
        }
    }
}
