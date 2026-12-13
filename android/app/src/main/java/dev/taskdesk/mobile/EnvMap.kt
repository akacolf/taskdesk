package dev.taskdesk.mobile

import dev.taskdesk.mobile.api.Place

/**
 * The map on Settings › Environments: the pure rules, the same as the web's `envmap.ts` and the iPhone's `EnvMap.swift`; cases:
 * web/envmap.cases.json (EnvMapTest). The device you use Taskdesk on connects to this server; the server runs agents itself and
 * reaches the other environments (machines over SSH, your linked computer). Each line says how it connects and whether it is in use.
 * The phone lays out the narrow form only: the device on top, the server under it, the other environments as a tree below it.
 */
object EnvMap {
    enum class LinkState(val key: String) { USE("use"), STANDBY("standby"), OFF("off") }
    enum class Kind { CLIENT, HUB, ENV }

    data class Node(val id: String, val kind: Kind, val name: String, val icon: String, val state: LinkState, val tasks: Int, val isDefault: Boolean, val via: String?, val place: Place?)
    data class Edge(val from: String, val to: String, val label: String, val state: LinkState)
    data class Graph(val nodes: List<Node>, val edges: List<Edge>)
    data class Box(val x: Double, val y: Double, val w: Double, val h: Double)
    data class Pt(val x: Double, val y: Double)
    /** A line from `from` to `to`, through `corner` when it has one; `mid` is where its label sits. */
    data class PlacedEdge(val edge: Edge, val from: Pt, val to: Pt, val corner: Pt?, val mid: Pt?)
    data class Layout(val boxes: Map<String, Box>, val edges: List<PlacedEdge>, val width: Double, val height: Double)
    data class View(val s: Double, val x: Double, val y: Double)

    const val CLIENT = "client"
    private const val HUB = "mac"

    /** How the phone reaches the server: a tailnet address, or an address on the internet ("local" for the same device). */
    fun routeOf(host: String): String {
        val h = host.lowercase().trim('[', ']')
        if (h == "localhost" || h == "::1" || h.startsWith("127.")) return "local"
        if (h.endsWith(".ts.net")) return "tailscale"
        val parts = h.split(".")
        if (parts.size == 4 && parts[0] == "100" && (parts[1].toIntOrNull() ?: -1) in 64..127) return "tailscale"
        return "web"
    }

    /** The line between the device and the server, as an English key for `tr`. */
    fun routeLabel(overMesh: Boolean, host: String): String = if (overMesh) "Taskdesk network" else if (routeOf(host) == "tailscale") "Tailscale" else "Internet"

    fun placeState(p: Place): LinkState = if (p.status?.ok == false) LinkState.OFF else if ((p.tasks ?: 0) > 0) LinkState.USE else LinkState.STANDBY

    /** The device, the server and every other environment; Auto is a choice for new tasks, not a machine, so it is no node. */
    fun buildGraph(places: List<Place>, clientName: String, clientIcon: String, route: String, hubFallback: String): Graph {
        val hubPlace = places.find { it.id == HUB }
        val hub = Node(HUB, Kind.HUB, hubPlace?.name ?: hubFallback, "server", hubPlace?.let(::placeState) ?: LinkState.STANDBY, hubPlace?.tasks ?: 0, hubPlace?.default ?: false, route, hubPlace)
        val envs = places.filter { it.id != HUB && it.id != "auto" }.map { p ->
            Node(p.id, Kind.ENV, p.name, if (p.mac == true) "laptop" else "server", placeState(p), p.tasks ?: 0, p.default, if (p.mac == true) "Linked" else "SSH", p)
        }
        val me = Node(CLIENT, Kind.CLIENT, clientName, clientIcon, LinkState.USE, 0, false, null, null)
        return Graph(listOf(me, hub) + envs, listOf(Edge(CLIENT, HUB, route, LinkState.USE)) + envs.map { Edge(HUB, it.id, it.via ?: "", it.state) })
    }

    private const val PAD = 28.0
    private const val H = 64.0
    private const val GAP = 18.0
    private const val W = 212.0

    /** One column under the other: the device on top, the server under it, the other environments as a tree below the server. */
    fun layout(g: Graph): Layout {
        val hub = g.nodes.find { it.kind == Kind.HUB }
        val me = g.nodes.find { it.kind == Kind.CLIENT }
        if (hub == null || me == null) return Layout(emptyMap(), emptyList(), 0.0, 0.0)
        val envs = g.nodes.filter { it.kind == Kind.ENV }
        val boxes = mutableMapOf<String, Box>()
        boxes[me.id] = Box(PAD, PAD, W, H)
        val hubBox = Box(PAD, PAD + H + 56, W, H)
        boxes[hub.id] = hubBox
        val start = hubBox.y + H + 26
        envs.forEachIndexed { i, n -> boxes[n.id] = Box(PAD + 32, start + i * (H + GAP), W - 32, H) }
        val height = (if (envs.isEmpty()) hubBox.y + H else start + envs.size * (H + GAP) - GAP) + PAD
        val edges = g.edges.mapNotNull { e ->
            val a = boxes[e.from] ?: return@mapNotNull null
            val z = boxes[e.to] ?: return@mapNotNull null
            if (e.from == CLIENT) {
                val x = a.x + a.w / 2
                PlacedEdge(e, Pt(x, a.y + a.h), Pt(x, z.y), null, Pt(x, (a.y + a.h + z.y) / 2))
            } else {
                val x = a.x + 16
                PlacedEdge(e, Pt(x, a.y + a.h), Pt(z.x, z.y + z.h / 2), Pt(x, z.y + z.h / 2), null)
            }
        }
        return Layout(boxes, edges, PAD * 2 + W, height)
    }

    /** Scale and offset so the whole map fits the view, never larger than 1:1, centred. */
    fun fit(viewW: Double, viewH: Double, contentW: Double, contentH: Double, margin: Double = 12.0): View {
        if (contentW == 0.0 || contentH == 0.0 || viewW == 0.0 || viewH == 0.0) return View(1.0, 0.0, 0.0)
        val s = minOf(1.0, (viewW - margin * 2) / contentW, (viewH - margin * 2) / contentH)
        val k = maxOf(0.3, s)
        return View(k, (viewW - contentW * k) / 2, (viewH - contentH * k) / 2)
    }

    /** Zoom by a factor around a point of the view, kept between 0.3 and 2. */
    fun zoom(v: View, factor: Double, atX: Double, atY: Double): View {
        val s = minOf(2.0, maxOf(0.3, v.s * factor))
        val k = s / v.s
        return View(s, atX - (atX - v.x) * k, atY - (atY - v.y) * k)
    }

    /** The nodes a search finds: its words in the name or the connection, any case. Empty: all. */
    fun match(nodes: List<Node>, q: String): Set<String> {
        val words = q.lowercase().split(Regex("\\s+")).filter { it.isNotEmpty() }
        if (words.isEmpty()) return nodes.map { it.id }.toSet()
        return nodes.filter { n ->
            val hay = "${n.name} ${n.via ?: ""} ${n.place?.ssh ?: ""}".lowercase()
            words.all { hay.contains(it) }
        }.map { it.id }.toSet()
    }
}
