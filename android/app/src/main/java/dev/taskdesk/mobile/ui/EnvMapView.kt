package dev.taskdesk.mobile.ui

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectTransformGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.wrapContentSize
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Button
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.TransformOrigin
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import dev.taskdesk.mobile.EnvMap
import dev.taskdesk.mobile.api.Place
import dev.taskdesk.mobile.tr

/**
 * Settings › Environments as a map (the web's EnvironmentsMap.tsx and the iPhone's EnvMapView; rules in EnvMap.kt, cases
 * web/envmap.cases.json): the device you use on top, this server under it, the other environments below. Each line says how it
 * connects (green: in use, grey: standby, dashed: offline). Drag to move, pinch to zoom, the button to fit; tap a machine for
 * its details and actions.
 */
@Composable
fun EnvMapView(places: List<Place>?, admin: Boolean, route: String, onDefault: (Place) -> Unit, onRemove: (Place) -> Unit) {
    val p = LocalPalette.current
    val density = LocalDensity.current.density
    var v by remember { mutableStateOf(EnvMap.View(1.0, 0.0, 0.0)) }
    var moved by remember { mutableStateOf(false) }
    var boxSize by remember { mutableStateOf(androidx.compose.ui.unit.IntSize.Zero) }
    var q by remember { mutableStateOf("") }
    var sel by remember { mutableStateOf<String?>(null) }
    var confirmRemove by remember { mutableStateOf<String?>(null) }

    val thisDevice = tr("This device")
    val thisServer = tr("This server")
    val routeText = tr(route)
    val graph = remember(places, thisDevice, thisServer, routeText) { EnvMap.buildGraph(places ?: emptyList(), thisDevice, "phone", routeText, thisServer) }
    val layout = remember(graph) { EnvMap.layout(graph) }
    val canvasH = minOf(560.0, layout.height + 16)
    val viewW = boxSize.width / density.toDouble()
    val found = remember(graph, q) { EnvMap.match(graph.nodes, q) }
    val searching = q.isNotBlank()
    fun fit() { moved = false; v = EnvMap.fit(viewW, canvasH, layout.width, layout.height) }
    LaunchedEffect(boxSize, layout.width, layout.height) { if (!moved) fit() }
    LaunchedEffect(sel) { confirmRemove = null }

    fun stateText(s: EnvMap.LinkState) = when (s) { EnvMap.LinkState.USE -> tr("In use"); EnvMap.LinkState.STANDBY -> tr("Standby"); EnvMap.LinkState.OFF -> tr("Offline") }
    fun lineColor(s: EnvMap.LinkState) = if (s == EnvMap.LinkState.USE) p.live else p.inkFaint
    fun glyph(i: String) = when (i) { "laptop" -> "💻"; "globe" -> "🌐"; "phone" -> "📱"; else -> "🖥" }
    fun sub(n: EnvMap.Node): String {
        var s = if (n.place?.status?.ok == false) tr("Offline") else if (n.tasks == 1) tr("1 task running") else if (n.tasks > 1) tr("{n} tasks running", "n" to n.tasks) else tr("Standby")
        if (n.kind == EnvMap.Kind.ENV && n.via != null) s = tr(n.via) + " · " + s
        if (n.isDefault) s += " · " + tr("New tasks")
        return s
    }

    Column(Modifier.padding(horizontal = 16.dp, vertical = 4.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        OutlinedTextField(q, { q = it }, modifier = Modifier.fillMaxWidth(), singleLine = true, placeholder = { Text(tr("Find an environment")) })
        Box(
            Modifier.fillMaxWidth().height(canvasH.dp).clip(RoundedCornerShape(14.dp)).background(p.surface).border(0.5.dp, p.line, RoundedCornerShape(14.dp))
                .semantics { contentDescription = tr("Map of the environments") }
                .onSizeChanged { boxSize = it }
                .pointerInput(Unit) {
                    detectTransformGestures { centroid, pan, zoom, _ ->
                        moved = true
                        val z = EnvMap.zoom(v, zoom.toDouble(), centroid.x / density.toDouble(), centroid.y / density.toDouble())
                        v = EnvMap.View(z.s, z.x + pan.x / density, z.y + pan.y / density)
                    }
                }
                .clipToBounds(),
        ) {
            if (places == null) CircularProgressIndicator(Modifier.align(Alignment.Center).size(24.dp), strokeWidth = 2.dp)
            else Box(
                Modifier.wrapContentSize(Alignment.TopStart, unbounded = true).size(layout.width.dp, layout.height.dp)
                    .graphicsLayer {
                        transformOrigin = TransformOrigin(0f, 0f)
                        scaleX = v.s.toFloat(); scaleY = v.s.toFloat()
                        translationX = (v.x * density).toFloat(); translationY = (v.y * density).toFloat()
                    },
            ) {
                Canvas(Modifier.size(layout.width.dp, layout.height.dp)) {
                    for (e in layout.edges) {
                        val dim = searching && !(e.edge.from in found && e.edge.to in found)
                        val path = Path().apply {
                            moveTo((e.from.x * density).toFloat(), (e.from.y * density).toFloat())
                            e.corner?.let { lineTo((it.x * density).toFloat(), (it.y * density).toFloat()) }
                            lineTo((e.to.x * density).toFloat(), (e.to.y * density).toFloat())
                        }
                        drawPath(
                            path, lineColor(e.edge.state).copy(alpha = if (dim) 0.25f else 1f),
                            style = Stroke(width = (if (e.edge.state == EnvMap.LinkState.USE) 2f else 1.5f) * density, cap = StrokeCap.Round, join = StrokeJoin.Round,
                                pathEffect = if (e.edge.state == EnvMap.LinkState.OFF) PathEffect.dashPathEffect(floatArrayOf(5f * density, 4f * density)) else null),
                        )
                    }
                }
                for (e in layout.edges) e.mid?.let { m ->
                    Box(Modifier.offset((m.x - 60).dp, (m.y - 10).dp).width(120.dp), contentAlignment = Alignment.Center) {
                        Text(tr(e.edge.label), style = MaterialTheme.typography.labelSmall, color = lineColor(e.edge.state), textAlign = TextAlign.Center,
                            modifier = Modifier.background(p.surface, RoundedCornerShape(50)).padding(horizontal = 6.dp, vertical = 2.dp))
                    }
                }
                for (n in graph.nodes) {
                    val b = layout.boxes[n.id] ?: continue
                    val on = sel == n.id
                    val dim = searching && n.id !in found
                    Row(
                        Modifier.offset(b.x.dp, b.y.dp).size(b.w.dp, b.h.dp).alpha(if (dim) 0.3f else 1f)
                            .clip(RoundedCornerShape(12.dp)).background(p.surface)
                            .border(if (on) 1.5.dp else 1.dp, if (on) p.ink else p.line, RoundedCornerShape(12.dp))
                            .semantics { contentDescription = n.name + ", " + stateText(n.state) }
                            .clickable { sel = if (on) null else n.id }
                            .padding(horizontal = 12.dp),
                        verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp),
                    ) {
                        Box {
                            Text(glyph(n.icon), style = MaterialTheme.typography.titleMedium)
                            if (n.kind != EnvMap.Kind.CLIENT) Box(Modifier.align(Alignment.TopEnd).offset(4.dp, (-2).dp).size(9.dp).background(
                                when (n.state) { EnvMap.LinkState.USE -> p.live; EnvMap.LinkState.OFF -> p.danger; else -> p.inkFaint }, CircleShape))
                        }
                        Column {
                            Text(n.name, style = MaterialTheme.typography.titleSmall, color = p.ink, maxLines = 1, overflow = TextOverflow.Ellipsis)
                            if (n.kind != EnvMap.Kind.CLIENT) Text(sub(n), style = MaterialTheme.typography.labelSmall, color = p.inkMuted, maxLines = 1, overflow = TextOverflow.Ellipsis)
                        }
                    }
                }
            }
        }
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            for (s in listOf(EnvMap.LinkState.USE, EnvMap.LinkState.STANDBY, EnvMap.LinkState.OFF)) {
                Canvas(Modifier.size(18.dp, 6.dp)) {
                    drawLine(lineColor(s), Offset(0f, size.height / 2), Offset(size.width, size.height / 2), strokeWidth = 2f * density,
                        pathEffect = if (s == EnvMap.LinkState.OFF) PathEffect.dashPathEffect(floatArrayOf(4f * density, 3f * density)) else null)
                }
                Text(stateText(s), style = MaterialTheme.typography.labelSmall, color = p.inkMuted)
            }
        }
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            OutlinedButton(onClick = { moved = true; v = EnvMap.zoom(v, 1 / 1.2, viewW / 2, canvasH / 2) }, modifier = Modifier.weight(1f).semantics { contentDescription = tr("Zoom out") }) { Text("−") }
            OutlinedButton(onClick = { moved = true; v = EnvMap.zoom(v, 1.2, viewW / 2, canvasH / 2) }, modifier = Modifier.weight(1f).semantics { contentDescription = tr("Zoom in") }) { Text("+") }
            OutlinedButton(onClick = { fit() }, modifier = Modifier.weight(2f)) { Text(tr("Fit the map"), maxLines = 1) }
        }
        val node = graph.nodes.find { it.id == sel }
        val machines = graph.nodes.filter { it.kind != EnvMap.Kind.CLIENT }
        val online = machines.count { it.state != EnvMap.LinkState.OFF }
        if (node != null && node.kind != EnvMap.Kind.CLIENT) {
            Text(node.name + " · " + stateText(node.state) + if (node.isDefault) " · " + tr("New tasks run here") else "", style = MaterialTheme.typography.titleSmall, color = p.ink)
            node.place?.let { pl ->
                val line = listOfNotNull(pl.subtitle.takeIf { it.isNotEmpty() }, pl.ssh?.let { "ssh $it" }).joinToString(" · ")
                if (line.isNotEmpty()) Text(line, style = MaterialTheme.typography.bodySmall, color = p.inkMuted)
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    if (admin && !node.isDefault && pl.mac != true) Button(onClick = { onDefault(pl) }) { Text(tr("Use for new tasks")) }
                    if (admin && pl.ssh != null && node.tasks == 0) OutlinedButton(onClick = {
                        if (confirmRemove == node.id) { confirmRemove = null; sel = null; onRemove(pl) } else confirmRemove = node.id
                    }) { Text(if (confirmRemove == node.id) tr("Tap again to remove") else tr("Remove"), color = p.danger) }
                }
            }
        } else {
            val head = if (machines.size == 1) tr("1 environment") else tr("{n} environments", "n" to machines.size)
            val online2 = if (machines.isNotEmpty()) " · " + tr("{n} online", "n" to online) else ""
            val you = if (node?.kind == EnvMap.Kind.CLIENT) " · " + tr("You use Taskdesk on this device; it reaches {hub} over {route}.", "hub" to (graph.nodes.getOrNull(1)?.name ?: ""), "route" to (graph.edges.firstOrNull()?.label ?: "")) else ""
            Text(head + online2 + you, style = MaterialTheme.typography.bodySmall, color = p.inkMuted)
        }
    }
}
