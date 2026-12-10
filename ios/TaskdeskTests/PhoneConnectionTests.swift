import Foundation
import Network
import UserNotifications
import XCTest
@testable import Taskdesk

/// Layer 4 phone connection tests (#1058): pairing, new task with idempotent retry across a dropped connection
/// (#891, #973, #1024), reopening while requests are in flight (#1003), and notification tap delegate (#1002).
final class PhoneConnectionTests: XCTestCase {
    override func setUp() {
        super.setUp()
        API.viewOnly = false
        SendKeys.resetForTests()
    }

    override func tearDown() {
        API.viewOnly = false
        SendKeys.resetForTests()
        super.tearDown()
    }

    /// Pairing links accept tailnet / Taskdesk-network hosts, reject arbitrary hosts, and API.tasks sends the bearer token.
    func testPairingLinksAndLiveTaskList() async throws {
        let token = String(repeating: "a", count: 32)
        XCTAssertNotNil(Pairing.from(url: URL(string: "taskdesk://pair?host=100.64.0.10&port=5272&token=\(token)")!))
        XCTAssertNotNil(Pairing.from(url: URL(string: "taskdesk://pair?host=box.tailXXXX.ts.net&token=\(token)")!))
        XCTAssertNil(Pairing.from(url: URL(string: "taskdesk://pair?host=example.com&token=\(token)")!))

        var seenAuth: String?
        let server = try LocalHTTPStub { req in
            seenAuth = req.headers["authorization"]
            let body = #"[{"id":"t1","title":"Check","cwd":"/tmp","status":"input","busy":false,"updatedAt":1700000000000}]"#
            return .reply(status: 200, headers: ["Content-Type": "application/json", "ETag": "\"v1\""], body: body)
        }
        defer { server.stop() }

        let api = API(pairing: Pairing(host: "127.0.0.1", port: server.port, token: token))
        let result = try await api.tasks()
        XCTAssertEqual(seenAuth, "Bearer \(token)")
        XCTAssertEqual(result.tasks?.map(\.id), ["t1"])
        XCTAssertEqual(result.etag, "\"v1\"")
    }

    /// #1024 / #891 / #973: a new task whose first attempt drops mid-flight (network switch) retries with the exact
    /// same Idempotency-Key (`new-task:<id>`) and succeeds without starting a second task.
    func testNewTaskRetriesWithSameIdempotencyKeyAfterDrop() async throws {
        let token = String(repeating: "b", count: 32)
        let lock = NSLock()
        var attempts = 0
        var keys: [String] = []

        let server = try LocalHTTPStub { req in
            lock.lock()
            attempts += 1
            let n = attempts
            if let k = req.headers["idempotency-key"] { keys.append(k) }
            lock.unlock()

            if n == 1 {
                // Drop the connection before answering (simulates a Wi-Fi <-> cellular switch mid-flight).
                return .drop
            }
            let body = #"{"id":"task-retry-1","title":"Retry check","cwd":"/tmp","status":"working","busy":true,"updatedAt":1700000000000}"#
            return .reply(
                status: 200,
                headers: ["Content-Type": "application/json", "X-Taskdesk-Idempotent": "1"],
                body: body
            )
        }
        defer { server.stop() }

        let api = API(pairing: Pairing(host: "127.0.0.1", port: server.port, token: token))
        let created = try await api.newTask(prompt: "Retry check", cwd: "/tmp", id: "task-retry-1")
        XCTAssertEqual(created.id, "task-retry-1")
        XCTAssertEqual(attempts, 2)
        XCTAssertEqual(keys, ["new-task:task-retry-1", "new-task:task-retry-1"])
    }

    /// #1003: calling API.resetConnections() (reopening the app) while requests are in flight cancels old tasks
    /// without invalidating the session out from under off-main callers, and subsequent requests succeed.
    func testResetConnectionsDuringInFlightRequestsDoesNotCrash() async throws {
        let token = String(repeating: "c", count: 32)
        let server = try LocalHTTPStub { _ in
            let body = #"[{"id":"t-open","title":"Open","cwd":"/tmp","status":"working","busy":true,"updatedAt":1700000000000}]"#
            return .delayedReply(delayMs: 150, status: 200, headers: ["Content-Type": "application/json"], body: body)
        }
        defer { server.stop() }

        let api = API(pairing: Pairing(host: "127.0.0.1", port: server.port, token: token))
        await withTaskGroup(of: Void.self) { group in
            for _ in 0..<6 {
                group.addTask {
                    _ = try? await api.tasks()
                }
            }
            group.addTask {
                for _ in 0..<3 {
                    try? await Task.sleep(nanoseconds: 35_000_000)
                    await API.resetConnections()
                }
            }
        }

        // After all resets settle, a fresh request succeeds on the new session.
        let after = try await api.tasks()
        XCTAssertEqual(after.tasks?.map(\.id), ["t-open"])
    }

    /// #1002: Push.shared must implement the completion-handler UNUserNotificationCenterDelegate method (not the
    /// nonisolated async overload whose completion ran on a background thread and crashed UIKit).
    func testNotificationTapUsesCompletionHandlerDelegate() {
        let selector = #selector(UNUserNotificationCenterDelegate.userNotificationCenter(_:didReceive:withCompletionHandler:))
        XCTAssertTrue(Push.shared.responds(to: selector))

        let opened = PushSeal.opened(["taskId": "task-notif-1", "kind": "done"])
        XCTAssertEqual(opened["taskId"] as? String, "task-notif-1")
    }
}

// MARK: - Minimal local HTTP server for tests (127.0.0.1:0, Network.framework)

private final class LocalHTTPStub: @unchecked Sendable {
    struct Request {
        var method: String
        var path: String
        var headers: [String: String]
        var body: Data
    }

    enum Action {
        case drop
        case reply(status: Int, headers: [String: String], body: String)
        case delayedReply(delayMs: Int, status: Int, headers: [String: String], body: String)
    }

    let port: Int
    private let listener: NWListener
    private let queue = DispatchQueue(label: "dev.taskdesk.tests.localhttp")

    init(handler: @escaping @Sendable (Request) -> Action) throws {
        let params = NWParameters.tcp
        params.requiredLocalEndpoint = NWEndpoint.hostPort(host: .ipv4(.loopback), port: .any)
        let l = try NWListener(using: params)
        self.listener = l

        let ready = DispatchSemaphore(value: 0)
        var boundPort = 0
        l.stateUpdateHandler = { state in
            if case .ready = state {
                boundPort = Int(l.port?.rawValue ?? 0)
                ready.signal()
            } else if case .failed = state {
                ready.signal()
            }
        }
        l.newConnectionHandler = { [queue] conn in
            conn.start(queue: queue)
            Self.readRequest(conn: conn, buffer: Data()) { req in
                guard let req else { conn.cancel(); return }
                let action = handler(req)
                switch action {
                case .drop:
                    conn.cancel()
                case let .reply(status, headers, body):
                    Self.send(conn: conn, status: status, headers: headers, body: body)
                case let .delayedReply(delayMs, status, headers, body):
                    queue.asyncAfter(deadline: .now() + .milliseconds(delayMs)) {
                        Self.send(conn: conn, status: status, headers: headers, body: body)
                    }
                }
            }
        }
        l.start(queue: queue)
        _ = ready.wait(timeout: .now() + 5)
        guard boundPort > 0 else {
            l.cancel()
            throw NSError(domain: "LocalHTTPStub", code: 1, userInfo: [NSLocalizedDescriptionKey: "failed to bind loopback port"])
        }
        self.port = boundPort
    }

    func stop() {
        listener.cancel()
    }

    private static func readRequest(conn: NWConnection, buffer: Data, done: @escaping (Request?) -> Void) {
        conn.receive(minimumIncompleteLength: 1, maximumLength: 65536) { data, _, isComplete, error in
            var acc = buffer
            if let data { acc.append(data) }
            if let sep = acc.range(of: Data("\r\n\r\n".utf8)) {
                let headData = acc[..<sep.lowerBound]
                let rest = Data(acc[sep.upperBound...])
                guard let head = String(data: headData, encoding: .utf8) else { done(nil); return }
                let lines = head.components(separatedBy: "\r\n")
                let parts = (lines.first ?? "").split(separator: " ")
                var headers: [String: String] = [:]
                for line in lines.dropFirst() {
                    if let idx = line.firstIndex(of: ":") {
                        let k = line[..<idx].trimmingCharacters(in: .whitespaces).lowercased()
                        let v = line[line.index(after: idx)...].trimmingCharacters(in: .whitespaces)
                        headers[k] = v
                    }
                }
                let contentLen = Int(headers["content-length"] ?? "0") ?? 0
                if rest.count >= contentLen || isComplete || error != nil {
                    let req = Request(
                        method: parts.first.map(String.init) ?? "GET",
                        path: parts.dropFirst().first.map(String.init) ?? "/",
                        headers: headers,
                        body: rest
                    )
                    done(req)
                    return
                }
            }
            if isComplete || error != nil {
                done(nil)
            } else {
                readRequest(conn: conn, buffer: acc, done: done)
            }
        }
    }

    private static func send(conn: NWConnection, status: Int, headers: [String: String], body: String) {
        let bodyData = Data(body.utf8)
        var head = "HTTP/1.1 \(status) OK\r\nContent-Length: \(bodyData.count)\r\nConnection: close\r\n"
        for (k, v) in headers { head += "\(k): \(v)\r\n" }
        head += "\r\n"
        var out = Data(head.utf8)
        out.append(bodyData)
        conn.send(content: out, completion: .contentProcessed { _ in conn.cancel() })
    }
}
