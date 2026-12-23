package dev.taskdesk.mobile

import java.nio.ByteBuffer
import java.nio.charset.CharacterCodingException
import java.nio.charset.Charset
import java.nio.charset.CodingErrorAction

/**
 * The text of a CSV file picked for the to-do import (ui/TodoSettings.kt), the rule of web/csvtext.ts with the cases of
 * web/csvtext.cases.json (CsvTextTest; the iPhone's CsvText.swift runs them too). A byte order mark decides first
 * (UTF-8, or UTF-16 as Excel's "Unicode Text" writes it). Without one, valid UTF-8 is UTF-8 and anything else is
 * Windows-1252: Excel on Windows saves "CSV (Comma delimited)" in the system's code page.
 */
object CsvText {
    private val WINDOWS_1252: Charset = Charset.forName("windows-1252")

    fun decode(b: ByteArray): String {
        val u = { i: Int -> b[i].toInt() and 0xFF }
        if (b.size >= 2 && u(0) == 0xFF && u(1) == 0xFE) return String(b, 2, b.size - 2, Charsets.UTF_16LE)
        if (b.size >= 2 && u(0) == 0xFE && u(1) == 0xFF) return String(b, 2, b.size - 2, Charsets.UTF_16BE)
        val skip = if (b.size >= 3 && u(0) == 0xEF && u(1) == 0xBB && u(2) == 0xBF) 3 else 0
        return try {
            Charsets.UTF_8.newDecoder()
                .onMalformedInput(CodingErrorAction.REPORT)
                .onUnmappableCharacter(CodingErrorAction.REPORT)
                .decode(ByteBuffer.wrap(b, skip, b.size - skip))
                .toString()
        } catch (_: CharacterCodingException) {
            String(b, WINDOWS_1252)
        }
    }
}
