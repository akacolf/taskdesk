import XCTest
@testable import Taskdesk

/// The map on Settings › Environments: every case of web/envmap.cases.json, the same cases web/envmap.test.ts and the Android
/// app's EnvMapTest run. The phone lays out the narrow (col) form only.
final class EnvMapTests: XCTestCase {
    struct Cases: Decodable {
        var routes: [Route]
        var states: [State]
        var graphs: [G]
        var fit: [Fit]
        var zoom: [Zoom]
        var search: [Search]
        struct Route: Decodable { var host: String; var route: String }
        struct State: Decodable { var ok: Bool; var tasks: Int; var state: String }
        struct P: Decodable { var id: String; var name: String; var `default`: Bool; var tasks: Int; var ok: Bool; var ssh: String?; var mac: Bool }
        struct Client: Decodable { var name: String; var icon: String; var route: String }
        struct N: Decodable { var id: String; var kind: String; var name: String; var icon: String; var state: String; var tasks: Int; var isDefault: Bool; var via: String? }
        struct E: Decodable { var from: String; var to: String; var label: String; var state: String }
        struct Box: Decodable { var x: Double; var y: Double; var w: Double; var h: Double }
        struct CE: Decodable { var from: String; var to: String; var d: String }
        struct Col: Decodable { var width: Double; var height: Double; var boxes: [String: Box]; var edges: [CE] }
        struct G: Decodable { var name: String; var places: [P]; var client: Client; var hubFallback: String; var nodes: [N]; var edges: [E]; var col: Col }
        struct V: Decodable { var w: Double; var h: Double }
        struct Want: Decodable { var s: Double; var x: Double; var y: Double }
        struct Fit: Decodable { var view: V; var content: V; var want: Want }
        struct At: Decodable { var x: Double; var y: Double }
        struct Zoom: Decodable { var v: Want; var factor: Double; var at: At; var want: Want }
        struct Search: Decodable { var q: String; var want: [String] }
    }

    private func cases() throws -> Cases {
        let url = try XCTUnwrap(Bundle(for: EnvMapTests.self).url(forResource: "envmap.cases", withExtension: "json"))
        return try JSONDecoder().decode(Cases.self, from: Data(contentsOf: url))
    }
    private func places(_ l: [Cases.P]) -> [PlaceItem] {
        l.map { PlaceItem(id: $0.id, name: $0.name, default: $0.default, status: .init(ok: $0.ok), tasks: $0.tasks, ssh: $0.ssh, mac: $0.mac ? true : nil) }
    }
    private func numbers(_ d: String) -> [Double] {
        d.split(whereSeparator: { !"0123456789.-".contains($0) }).compactMap { Double($0) }
    }

    func testRoutesAndStates() throws {
        let c = try cases()
        for r in c.routes { XCTAssertEqual(EnvMap.routeOf(r.host), r.route, r.host) }
        for s in c.states {
            let p = PlaceItem(id: "x", name: "x", default: false, status: .init(ok: s.ok), tasks: s.tasks, ssh: nil, mac: nil)
            XCTAssertEqual(EnvMap.placeState(p).rawValue, s.state)
        }
    }

    func testGraphAndLayout() throws {
        let c = try cases()
        XCTAssertGreaterThanOrEqual(c.graphs.count, 4)
        for g in c.graphs {
            let graph = EnvMap.buildGraph(places: places(g.places), clientName: g.client.name, clientIcon: g.client.icon, route: g.client.route, hubFallback: g.hubFallback)
            XCTAssertEqual(graph.nodes.map(\.id), g.nodes.map(\.id), g.name)
            XCTAssertEqual(graph.nodes.map(\.kind.rawValue), g.nodes.map(\.kind), g.name)
            XCTAssertEqual(graph.nodes.map(\.name), g.nodes.map(\.name), g.name)
            XCTAssertEqual(graph.nodes.map(\.icon), g.nodes.map(\.icon), g.name)
            XCTAssertEqual(graph.nodes.map(\.state.rawValue), g.nodes.map(\.state), g.name)
            XCTAssertEqual(graph.nodes.map(\.tasks), g.nodes.map(\.tasks), g.name)
            XCTAssertEqual(graph.nodes.map(\.isDefault), g.nodes.map(\.isDefault), g.name)
            XCTAssertEqual(graph.nodes.map { $0.via ?? "" }, g.nodes.map { $0.via ?? "" }, g.name)
            XCTAssertEqual(graph.edges.map { [$0.from, $0.to, $0.label, $0.state.rawValue] }, g.edges.map { [$0.from, $0.to, $0.label, $0.state] }, g.name)

            let l = EnvMap.layout(graph)
            XCTAssertEqual(l.width, g.col.width, g.name)
            XCTAssertEqual(l.height, g.col.height, g.name)
            XCTAssertEqual(Set(l.boxes.keys), Set(g.col.boxes.keys), g.name)
            for (id, b) in g.col.boxes {
                let got = try XCTUnwrap(l.boxes[id], g.name)
                XCTAssertEqual([got.x, got.y, got.w, got.h], [b.x, b.y, b.w, b.h], "\(g.name) \(id)")
            }
            XCTAssertEqual(l.edges.count, g.col.edges.count, g.name)
            for (got, want) in zip(l.edges, g.col.edges) {
                let n = numbers(want.d)
                // "M x y V y2" from the device; "M x y V y2 H x2" from the server to an environment.
                if let c = got.corner { XCTAssertEqual([got.from.x, got.from.y, c.y, got.to.x], n, "\(g.name) \(want.to)") }
                else { XCTAssertEqual([got.from.x, got.from.y, got.to.y], n, "\(g.name) \(want.to)") }
            }
        }
    }

    func testFitAndZoom() throws {
        let c = try cases()
        for f in c.fit {
            let got = EnvMap.fit(view: (f.view.w, f.view.h), content: (f.content.w, f.content.h))
            XCTAssertEqual(got.s, f.want.s, accuracy: 1e-9)
            XCTAssertEqual(got.x, f.want.x, accuracy: 1e-9)
            XCTAssertEqual(got.y, f.want.y, accuracy: 1e-9)
        }
        for z in c.zoom {
            let got = EnvMap.zoom(EnvMap.View(s: z.v.s, x: z.v.x, y: z.v.y), factor: z.factor, at: (z.at.x, z.at.y))
            XCTAssertEqual(got.s, z.want.s, accuracy: 1e-9)
            XCTAssertEqual(got.x, z.want.x, accuracy: 1e-9)
            XCTAssertEqual(got.y, z.want.y, accuracy: 1e-9)
        }
    }

    func testSearch() throws {
        let c = try cases()
        let g = try XCTUnwrap(c.graphs.first { $0.name == "full" })
        let graph = EnvMap.buildGraph(places: places(g.places), clientName: g.client.name, clientIcon: g.client.icon, route: g.client.route, hubFallback: g.hubFallback)
        for s in c.search { XCTAssertEqual(EnvMap.match(graph.nodes, s.q), Set(s.want), s.q) }
    }
}
