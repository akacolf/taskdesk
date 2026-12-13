import Foundation

/// The map on Settings › Environments: the pure rules, the same as the web's `envmap.ts` and Android's `EnvMap.kt`; cases:
/// web/envmap.cases.json (EnvMapTests). The device you use Taskdesk on connects to this server; the server runs agents itself and
/// reaches the other environments (machines over SSH, your linked computer). Each line says how it connects and whether it is in use.
/// The phone lays out the narrow form only: the device on top, the server under it, the other environments as a tree below it.
enum EnvMap {
    enum LinkState: String { case use, standby, off }
    enum Kind: String { case client, hub, env }

    struct Node: Equatable, Identifiable {
        let id: String
        let kind: Kind
        let name: String
        let icon: String
        let state: LinkState
        let tasks: Int
        let isDefault: Bool
        let via: String?
        let place: PlaceItem?
    }
    struct Edge: Equatable { let from: String; let to: String; let label: String; let state: LinkState }
    struct Graph { let nodes: [Node]; let edges: [Edge] }
    struct Box: Equatable { let x: Double; let y: Double; let w: Double; let h: Double }
    struct PlacedEdge { let edge: Edge; let from: (x: Double, y: Double); let to: (x: Double, y: Double); let corner: (x: Double, y: Double)?; let mid: (x: Double, y: Double)? }
    struct Layout { let boxes: [String: Box]; let edges: [PlacedEdge]; let width: Double; let height: Double }
    struct View: Equatable { var s: Double; var x: Double; var y: Double }

    static let client = "client"
    private static let hubId = "mac"

    /// How the phone reaches the server: the Taskdesk network, a tailnet address, or an address on the internet.
    static func routeOf(_ host: String) -> String {
        let h = host.lowercased().trimmingCharacters(in: CharacterSet(charactersIn: "[]"))
        if h == "localhost" || h == "::1" || h.hasPrefix("127.") { return "local" }
        if h.hasSuffix(".ts.net") { return "tailscale" }
        let parts = h.split(separator: ".")
        if parts.count == 4, parts[0] == "100", let b = Int(parts[1]), (64...127).contains(b) { return "tailscale" }
        return "web"
    }

    static func placeState(_ p: PlaceItem) -> LinkState { p.status?.ok == false ? .off : ((p.tasks ?? 0) > 0 ? .use : .standby) }

    /// The device, the server and every other environment; Auto is a choice for new tasks, not a machine, so it is no node.
    static func buildGraph(places: [PlaceItem], clientName: String, clientIcon: String, route: String, hubFallback: String) -> Graph {
        let hubPlace = places.first { $0.id == hubId }
        let hub = Node(id: hubId, kind: .hub, name: hubPlace?.name ?? hubFallback, icon: "server", state: hubPlace.map(placeState) ?? .standby, tasks: hubPlace?.tasks ?? 0, isDefault: hubPlace?.default ?? false, via: route, place: hubPlace)
        let envs = places.filter { $0.id != hubId && $0.id != "auto" }.map { p in
            Node(id: p.id, kind: .env, name: p.name, icon: p.mac == true ? "laptop" : "server", state: placeState(p), tasks: p.tasks ?? 0, isDefault: p.default, via: p.mac == true ? "Linked" : "SSH", place: p)
        }
        let me = Node(id: client, kind: .client, name: clientName, icon: clientIcon, state: .use, tasks: 0, isDefault: false, via: nil, place: nil)
        return Graph(nodes: [me, hub] + envs, edges: [Edge(from: client, to: hubId, label: route, state: .use)] + envs.map { Edge(from: hubId, to: $0.id, label: $0.via ?? "", state: $0.state) })
    }

    private static let pad = 28.0, boxH = 64.0, gap = 18.0, boxW = 212.0

    /// One column under the other: the device on top, the server under it, the other environments as a tree below the server.
    static func layout(_ g: Graph) -> Layout {
        guard let hub = g.nodes.first(where: { $0.kind == .hub }), let me = g.nodes.first(where: { $0.kind == .client }) else { return Layout(boxes: [:], edges: [], width: 0, height: 0) }
        let envs = g.nodes.filter { $0.kind == .env }
        var boxes: [String: Box] = [:]
        boxes[me.id] = Box(x: pad, y: pad, w: boxW, h: boxH)
        boxes[hub.id] = Box(x: pad, y: pad + boxH + 56, w: boxW, h: boxH)
        let hubBox = boxes[hub.id]!
        let start = hubBox.y + boxH + 26
        for (i, n) in envs.enumerated() { boxes[n.id] = Box(x: pad + 32, y: start + Double(i) * (boxH + gap), w: boxW - 32, h: boxH) }
        let height = (envs.isEmpty ? hubBox.y + boxH : start + Double(envs.count) * (boxH + gap) - gap) + pad
        let edges: [PlacedEdge] = g.edges.compactMap { e in
            guard let a = boxes[e.from], let z = boxes[e.to] else { return nil }
            if e.from == client {
                let x = a.x + a.w / 2
                return PlacedEdge(edge: e, from: (x, a.y + a.h), to: (x, z.y), corner: nil, mid: (x, (a.y + a.h + z.y) / 2))
            }
            let x = a.x + 16
            return PlacedEdge(edge: e, from: (x, a.y + a.h), to: (z.x, z.y + z.h / 2), corner: (x, z.y + z.h / 2), mid: nil)
        }
        return Layout(boxes: boxes, edges: edges, width: pad * 2 + boxW, height: height)
    }

    /// Scale and offset so the whole map fits the view, never larger than 1:1, centred.
    static func fit(view: (w: Double, h: Double), content: (w: Double, h: Double), margin: Double = 12) -> View {
        if content.w == 0 || content.h == 0 || view.w == 0 || view.h == 0 { return View(s: 1, x: 0, y: 0) }
        let s = min(1, (view.w - margin * 2) / content.w, (view.h - margin * 2) / content.h)
        let k = max(0.3, s)
        return View(s: k, x: (view.w - content.w * k) / 2, y: (view.h - content.h * k) / 2)
    }

    /// Zoom by a factor around a point of the view, kept between 0.3 and 2.
    static func zoom(_ v: View, factor: Double, at p: (x: Double, y: Double)) -> View {
        let s = min(2, max(0.3, v.s * factor))
        let k = s / v.s
        return View(s: s, x: p.x - (p.x - v.x) * k, y: p.y - (p.y - v.y) * k)
    }

    /// The nodes a search finds: its words in the name or the connection, any case. Empty: all.
    static func match(_ nodes: [Node], _ q: String) -> Set<String> {
        let words = q.lowercased().split(whereSeparator: { $0.isWhitespace }).map(String.init)
        if words.isEmpty { return Set(nodes.map(\.id)) }
        return Set(nodes.filter { n in
            let hay = "\(n.name) \(n.via ?? "") \(n.place?.ssh ?? "")".lowercased()
            return words.allSatisfy { hay.contains($0) }
        }.map(\.id))
    }
}
