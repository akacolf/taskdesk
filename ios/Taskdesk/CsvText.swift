import Foundation

/// The text of a CSV file picked for the to-do import (TodoSettings), the rule of web/csvtext.ts with the cases of
/// web/csvtext.cases.json (CsvTextTests; Android's CsvText.kt runs them too). A byte order mark decides first (UTF-8,
/// or UTF-16 as Excel's "Unicode Text" writes it). Without one, valid UTF-8 is UTF-8 and anything else is
/// Windows-1252: Excel on Windows saves "CSV (Comma delimited)" in the system's code page.
enum CsvText {
    static func decode(_ data: Data) -> String {
        let b = [UInt8](data)
        if b.starts(with: [0xFF, 0xFE]) { return String(data: data.dropFirst(2), encoding: .utf16LittleEndian) ?? "" }
        if b.starts(with: [0xFE, 0xFF]) { return String(data: data.dropFirst(2), encoding: .utf16BigEndian) ?? "" }
        let body = b.starts(with: [0xEF, 0xBB, 0xBF]) ? data.dropFirst(3) : data
        if let s = String(data: body, encoding: .utf8) { return s }
        // Latin-1 only if Foundation refuses one of Windows-1252's five unused bytes.
        return String(data: data, encoding: .windowsCP1252) ?? String(data: data, encoding: .isoLatin1) ?? ""
    }
}
