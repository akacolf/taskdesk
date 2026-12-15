import XCTest
@testable import Taskdesk

final class SideHideTests: XCTestCase {
    func testReadEmptyOrBrokenHidesNothing() {
        XCTAssertEqual(SideHide.read(nil), [])
        XCTAssertEqual(SideHide.read(""), [])
        XCTAssertEqual(SideHide.read("not json"), [])
        XCTAssertEqual(SideHide.read("{}"), [])
        XCTAssertEqual(SideHide.read("[\"unknown\",\"inbox\"]"), [])
    }

    func testReadKnownRowsAndDeduplicates() {
        XCTAssertEqual(SideHide.read("[\"bots\",\"later\",\"bots\",\"inbox\"]"), [.later, .bots])
    }

    func testSetAndEncodeRoundTrip() {
        let a = SideHide.set([], .bots, hide: true)
        XCTAssertFalse(SideHide.isShown(a, .bots))
        XCTAssertTrue(SideHide.isShown(a, .todos))

        let b = SideHide.set(a, .later, hide: true)
        XCTAssertEqual(SideHide.encode(b), "[\"later\",\"bots\"]")
        XCTAssertEqual(SideHide.read(SideHide.encode(b)), [.later, .bots])

        let c = SideHide.set(b, .bots, hide: false)
        XCTAssertEqual(SideHide.encode(c), "[\"later\"]")
        XCTAssertTrue(SideHide.isShown(c, .bots))
    }
}
