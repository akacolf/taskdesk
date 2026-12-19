import XCTest
@testable import Dreamshift

/// A video or sound in the preview's web view asks in parts; those answers go on to it as they arrive (WebStream).
final class WebStreamTests: XCTestCase {
    private let page = URL(string: "taskdesk-preview://task/local-browser/abc/clip.mp4")!

    private func answer(_ code: Int, _ fields: [String: String]) -> HTTPURLResponse {
        HTTPURLResponse(url: URL(string: "https://example.com/clip.mp4")!, statusCode: code, httpVersion: "HTTP/1.1", headerFields: fields)!
    }

    func testPartOfAFileGoesOnWithItsHeaders() {
        let r = answer(206, ["Content-Type": "video/mp4", "Content-Length": "100", "Content-Range": "bytes 0-99/5000", "Accept-Ranges": "bytes"])
        let out = WebStream.response(r, url: page)
        XCTAssertEqual(out?.statusCode, 206)
        XCTAssertEqual(out?.value(forHTTPHeaderField: "Content-Range"), "bytes 0-99/5000")
        XCTAssertEqual(out?.value(forHTTPHeaderField: "Content-Length"), "100")
        XCTAssertEqual(out?.url, page)
    }

    func testRangeIsFoundInAnyCase() {
        XCTAssertTrue(WebStream.asksForPart(["Range": "bytes=0-"]))
        XCTAssertTrue(WebStream.asksForPart(["range": "bytes=0-1"]))
        XCTAssertFalse(WebStream.asksForPart(["Accept": "*/*"]))
    }

    func testWholeFileWithLengthGoesOn() {
        XCTAssertNotNil(WebStream.response(answer(200, ["Content-Type": "video/mp4", "Content-Length": "5000"]), url: page))
    }

    func testWhatCannotBeStreamedIsReadWhole() {
        // Compressed (the length would be the packed one), without a length, redirects and errors.
        XCTAssertNil(WebStream.response(answer(200, ["Content-Encoding": "gzip", "Content-Length": "10"]), url: page))
        XCTAssertNil(WebStream.response(answer(200, ["Content-Type": "video/mp4"]), url: page))
        XCTAssertNil(WebStream.response(answer(302, ["Location": "/x/", "Content-Length": "0"]), url: page))
        XCTAssertNil(WebStream.response(answer(404, ["Content-Length": "9"]), url: page))
    }

    func testCookiesAndChunkingAreNotPassedOn() {
        let r = answer(200, ["Content-Length": "5", "Set-Cookie": "a=b", "Transfer-Encoding": "chunked"])
        let out = WebStream.response(r, url: page)
        XCTAssertNil(out?.value(forHTTPHeaderField: "Set-Cookie"))
        XCTAssertNil(out?.value(forHTTPHeaderField: "Transfer-Encoding"))
    }
}
