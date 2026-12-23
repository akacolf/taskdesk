import XCTest
@testable import Dreamshift

/// Find in chat finds what the chat shows, with the one search rule (Android ChatFindTest runs the same cases).
final class ChatFindTests: XCTestCase {
    private func finds(_ text: String, _ query: String) -> Bool {
        !ChatFind.matchingRowIds(in: [.event(ChatEvent(id: "a", at: 1, kind: "assistant", text: text))], query: query).isEmpty
    }

    func testCaseAndAccentsDoNotCount() {
        XCTAssertTrue(finds("Die Straße nach Köln", "strasse"))
        XCTAssertTrue(finds("Die Straße nach Köln", "koln"))
        XCTAssertTrue(finds("Meet at the Café", "CAFE"))
        XCTAssertTrue(finds("Meet at the Cafe\u{301}", "café"))
        XCTAssertTrue(finds("cafe", "Café"))
        XCTAssertFalse(finds("Die Straße nach Köln", "berlin"))
        // Two lines never join.
        XCTAssertFalse(finds("first\nsecond", "first second"))
    }

    func testAPhraseAcrossMarkdownMarks() {
        XCTAssertTrue(finds("Run `pnpm test` before you push.", "run pnpm test before"))
        XCTAssertTrue(finds("**Fixed:** the login page.", "fixed: the login"))
        XCTAssertTrue(finds("See [the docs](https://example.com/a_(b)) first.", "the docs first"))
        XCTAssertTrue(finds("It is __really__ done", "is really done"))
        // As written still counts: names with underscores, the marks themselves, a link's address.
        XCTAssertTrue(finds("call parse_date now", "parse_date now"))
        XCTAssertTrue(finds("pass `**kwargs` on", "pass **kwargs on"))
        XCTAssertTrue(finds("**Fixed:** it", "**fixed"))
        XCTAssertTrue(finds("See [the docs](https://example.com/x)", "example.com"))
        XCTAssertFalse(finds("Run `pnpm test` before you push.", "test after"))
    }
}
