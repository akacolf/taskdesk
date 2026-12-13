package dev.taskdesk.mobile

import dev.taskdesk.mobile.api.Place
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.boolean
import kotlinx.serialization.json.double
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** Every case of web/envmap.cases.json (the web's envmap.test.ts and the iPhone's EnvMapTests run them too). The phone lays out the narrow form only. */
class EnvMapTest {
    private val file: JsonObject = Json.parseToJsonElement(javaClass.classLoader!!.getResource("envmap.cases.json")!!.readText()).jsonObject
    private fun JsonObject.str(k: String) = this[k]!!.jsonPrimitive.content
    private fun JsonObject.num(k: String) = this[k]!!.jsonPrimitive.double
    private fun JsonObject.opt(k: String) = this[k]?.takeIf { it.toString() != "null" }?.jsonPrimitive?.content

    private fun places(g: JsonObject) = g["places"]!!.jsonArray.map { it.jsonObject }.map {
        Place(id = it.str("id"), name = it.str("name"), default = it["default"]!!.jsonPrimitive.boolean, tasks = it["tasks"]!!.jsonPrimitive.int, status = Place.Status(ok = it["ok"]!!.jsonPrimitive.boolean), ssh = it.opt("ssh"), mac = if (it["mac"]!!.jsonPrimitive.boolean) true else null)
    }
    private fun graph(g: JsonObject): EnvMap.Graph {
        val c = g["client"]!!.jsonObject
        return EnvMap.buildGraph(places(g), c.str("name"), c.str("icon"), c.str("route"), g.str("hubFallback"))
    }
    private fun numbers(d: String) = Regex("-?[0-9]+(?:\\.[0-9]+)?").findAll(d).map { it.value.toDouble() }.toList()

    @Test
    fun routesAndStates() {
        for (r in file["routes"]!!.jsonArray.map { it.jsonObject }) assertEquals(r.str("host"), r.str("route"), EnvMap.routeOf(r.str("host")))
        for (s in file["states"]!!.jsonArray.map { it.jsonObject }) {
            val p = Place(id = "x", name = "x", tasks = s["tasks"]!!.jsonPrimitive.int, status = Place.Status(ok = s["ok"]!!.jsonPrimitive.boolean))
            assertEquals(s.str("state"), EnvMap.placeState(p).key)
        }
    }

    @Test
    fun graphAndLayout() {
        val graphs = file["graphs"]!!.jsonArray.map { it.jsonObject }
        assertTrue(graphs.size >= 4)
        for (g in graphs) {
            val name = g.str("name")
            val got = graph(g)
            val nodes = g["nodes"]!!.jsonArray.map { it.jsonObject }
            assertEquals(name, nodes.map { it.str("id") }, got.nodes.map { it.id })
            assertEquals(name, nodes.map { it.str("kind") }, got.nodes.map { it.kind.name.lowercase() })
            assertEquals(name, nodes.map { it.str("name") }, got.nodes.map { it.name })
            assertEquals(name, nodes.map { it.str("icon") }, got.nodes.map { it.icon })
            assertEquals(name, nodes.map { it.str("state") }, got.nodes.map { it.state.key })
            assertEquals(name, nodes.map { it["tasks"]!!.jsonPrimitive.int }, got.nodes.map { it.tasks })
            assertEquals(name, nodes.map { it["isDefault"]!!.jsonPrimitive.boolean }, got.nodes.map { it.isDefault })
            assertEquals(name, nodes.map { it.opt("via") ?: "" }, got.nodes.map { it.via ?: "" })
            val edges = g["edges"]!!.jsonArray.map { it.jsonObject }
            assertEquals(name, edges.map { listOf(it.str("from"), it.str("to"), it.str("label"), it.str("state")) }, got.edges.map { listOf(it.from, it.to, it.label, it.state.key) })

            val col = g["col"]!!.jsonObject
            val l = EnvMap.layout(got)
            assertEquals(name, col.num("width"), l.width, 1e-9)
            assertEquals(name, col.num("height"), l.height, 1e-9)
            val boxes = col["boxes"]!!.jsonObject
            assertEquals(name, boxes.keys, l.boxes.keys)
            for ((id, b) in boxes) {
                val w = b.jsonObject
                val box = l.boxes[id]!!
                assertEquals("$name $id", listOf(w.num("x"), w.num("y"), w.num("w"), w.num("h")), listOf(box.x, box.y, box.w, box.h))
            }
            val ce = col["edges"]!!.jsonArray.map { it.jsonObject }
            assertEquals(name, ce.size, l.edges.size)
            for ((e, want) in l.edges.zip(ce)) {
                val n = numbers(want.str("d"))
                // "M x y V y2" from the device; "M x y V y2 H x2" from the server to an environment.
                val mine = if (e.corner != null) listOf(e.from.x, e.from.y, e.corner.y, e.to.x) else listOf(e.from.x, e.from.y, e.to.y)
                assertEquals("$name ${want.str("to")}", n, mine)
            }
        }
    }

    @Test
    fun fitAndZoom() {
        for (f in file["fit"]!!.jsonArray.map { it.jsonObject }) {
            val v = f["view"]!!.jsonObject
            val c = f["content"]!!.jsonObject
            val want = f["want"]!!.jsonObject
            val got = EnvMap.fit(v.num("w"), v.num("h"), c.num("w"), c.num("h"))
            assertEquals(want.num("s"), got.s, 1e-9)
            assertEquals(want.num("x"), got.x, 1e-9)
            assertEquals(want.num("y"), got.y, 1e-9)
        }
        for (z in file["zoom"]!!.jsonArray.map { it.jsonObject }) {
            val v = z["v"]!!.jsonObject
            val at = z["at"]!!.jsonObject
            val want = z["want"]!!.jsonObject
            val got = EnvMap.zoom(EnvMap.View(v.num("s"), v.num("x"), v.num("y")), z.num("factor"), at.num("x"), at.num("y"))
            assertEquals(want.num("s"), got.s, 1e-9)
            assertEquals(want.num("x"), got.x, 1e-9)
            assertEquals(want.num("y"), got.y, 1e-9)
        }
    }

    @Test
    fun search() {
        val g = file["graphs"]!!.jsonArray.map { it.jsonObject }.first { it.str("name") == "full" }
        val nodes = graph(g).nodes
        for (s in file["search"]!!.jsonArray.map { it.jsonObject }) assertEquals(s.str("q"), s["want"]!!.jsonArray.map { it.jsonPrimitive.content }.toSet(), EnvMap.match(nodes, s.str("q")))
    }
}
