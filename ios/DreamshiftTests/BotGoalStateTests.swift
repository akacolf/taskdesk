import XCTest
@testable import Dreamshift

/// What a Bot's goal says to a teammate (BotSheet.swift BotGoalState; Android BotRules.goalState runs the same cases).
final class BotGoalStateTests: XCTestCase {
    func testFollowsItsCheckJob() {
        let job = TaskItem.Workflow.Job(cron: "0 9 * * *", id: "g1")
        var paused = job
        paused.paused = 1
        XCTAssertEqual(BotGoalState.words(tracking: true, job: job), tr("Tracking"))
        XCTAssertEqual(BotGoalState.words(tracking: true, job: paused), tr("Tracking paused"))
        XCTAssertEqual(BotGoalState.words(tracking: true, job: nil), tr("Tracking paused"))
        XCTAssertNil(BotGoalState.words(tracking: false, job: job))
    }
}
