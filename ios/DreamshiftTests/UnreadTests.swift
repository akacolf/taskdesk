import XCTest
@testable import Dreamshift

/// Unread rules, as web/unread.test.ts.
final class UnreadTests: XCTestCase {
    private func task(seen: [String: Double]? = nil, viewAt: Double? = Unread.from + 1000, updatedAt: Double = 0, status: String = "input") throws -> TaskItem {
        var o: [String: Any] = ["id": "a", "title": "a", "cwd": "/", "status": status, "busy": false, "updatedAt": updatedAt]
        if let viewAt { o["viewAt"] = viewAt }
        if let seen { o["seen"] = seen }
        return try JSONDecoder().decode(TaskItem.self, from: JSONSerialization.data(withJSONObject: o))
    }

    func testRules() throws {
        XCTAssertTrue(Unread.isUnread(try task(), ""))
        XCTAssertFalse(Unread.isUnread(try task(viewAt: Unread.from - 1), ""))
        XCTAssertFalse(Unread.isUnread(try task(seen: ["": Unread.from + 2000]), ""))
        XCTAssertTrue(Unread.isUnread(try task(seen: ["": -1], viewAt: 0), ""))
        XCTAssertFalse(Unread.isUnread(try task(status: "archived"), ""))
    }

    func testOptimisticMarkReadStaysUntilServerReflectsIt() throws {
        let news = Unread.from + 5000
        let neverSeen = try task(seen: nil, viewAt: news)
        let staleRead = try task(seen: ["": news - 1000], viewAt: news)
        let manualUnread = try task(seen: ["": -1], viewAt: news)

        // Marking a naturally unread task read stays pending while the server still sends the old state.
        let readPatch = TaskPatch.seen(for: neverSeen, who: "", unread: false, now: news + 1000)
        XCTAssertFalse(readPatch.shown(in: neverSeen))
        XCTAssertFalse(readPatch.shown(in: staleRead))
        XCTAssertFalse(readPatch.shown(in: manualUnread))

        // Applying the patch marks it read even if the local clock lags behind server news or updatedAt advances,
        // while keeping other users' seen entries intact.
        var applied = try task(seen: ["other": news - 500], viewAt: nil, updatedAt: news + 2000)
        readPatch.apply(&applied)
        XCTAssertFalse(Unread.isUnread(applied, ""))
        XCTAssertEqual(applied.seen?["other"], news - 500)

        // Once the server records a seen timestamp covering the news, the patch settles.
        let serverRead = try task(seen: ["": news + 500], viewAt: news)
        XCTAssertTrue(readPatch.shown(in: serverRead))

        // If newer news arrives after the server already recorded the read, the old patch still settles
        // so it cannot hide the newer unread message.
        let newerNewsAfterRead = try task(seen: ["": news + 500], viewAt: news + 3000)
        XCTAssertTrue(readPatch.shown(in: newerNewsAfterRead))

        // Marking unread waits until the server records -1.
        let unreadPatch = TaskPatch.seen(for: serverRead, who: "", unread: true, now: news + 1000)
        XCTAssertFalse(unreadPatch.shown(in: serverRead))
        XCTAssertTrue(unreadPatch.shown(in: manualUnread))

        // Composing with another patch keeps seenNews intact in both directions.
        let pinPatch = TaskPatch(setPins: true, pins: ["": news + 1500], pinWho: "")
        let newerWithPin = try JSONDecoder().decode(
            TaskItem.self,
            from: JSONSerialization.data(withJSONObject: [
                "id": "a", "title": "a", "cwd": "/", "status": "input", "busy": false,
                "updatedAt": 0, "viewAt": news + 3000, "seen": ["": news + 500], "pins": ["": news + 1500],
            ])
        )
        for combined in [readPatch.then(pinPatch), pinPatch.then(readPatch)] {
            XCTAssertFalse(combined.shown(in: neverSeen))
            XCTAssertTrue(combined.shown(in: newerWithPin))
        }
    }
}
