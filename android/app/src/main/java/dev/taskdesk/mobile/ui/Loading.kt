package dev.taskdesk.mobile.ui

import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.composed
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.BlendMode
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.CompositingStrategy
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import dev.taskdesk.mobile.tr

// The one loading look of the Android app (docs/ui.md, "Loading and motion"; the web's Skeleton, Shimmer and
// <Button busy> in web/css/motion.css, the iPhone's Loading.swift). Whenever something still loads, a light moves over
// grey shapes or over the waiting text: never a blank area, never a turning CircularProgressIndicator, never a plain
// "Loading…".
//
//   Skeleton            a grey block with the shimmer, the shape of what comes (a line, a chip, a picture)
//   SkeletonRows        rows of lines, for a list or a section that still loads
//   ShimmerMark         a small shimmering square: a row's or a button's own wait (instead of a small spinner)
//   ShimmerText         a text that waits ("Connecting…", "Checking the code…"): its letters shimmer
//   Modifier.shimmer()  the light itself, over any composable (a row in the shape of what comes, a step that runs)
//   Modifier.busy(on)   a button's label that waits for the answer of its own tap (pair it with enabled = !busy)
//
// Determinate progress (a download at 40 %) stays a Progress bar. design-lint's `spinner` rule fails on a new
// indeterminate CircularProgressIndicator or LinearProgressIndicator.

/** Whether the system asks for less motion (animations off in the developer or accessibility settings). */
@Composable
private fun reducedMotion(): Boolean {
    val ctx = LocalContext.current
    return remember(ctx) {
        android.provider.Settings.Global.getFloat(ctx.contentResolver, android.provider.Settings.Global.ANIMATOR_DURATION_SCALE, 1f) == 0f
    }
}

/** The loading light over this composable: a soft band that runs across it, drawn only where it has pixels. */
fun Modifier.shimmer(on: Boolean = true): Modifier = if (!on) this else composed {
    if (reducedMotion()) return@composed this.graphicsLayer { alpha = 0.6f }
    val p = LocalPalette.current
    val x by rememberInfiniteTransition(label = "shimmer").animateFloat(
        -1f, 1.5f, infiniteRepeatable(tween(1300, easing = LinearEasing), RepeatMode.Restart), label = "x",
    )
    this
        .graphicsLayer { compositingStrategy = CompositingStrategy.Offscreen }
        .drawWithContent {
            drawContent()
            val w = size.width
            val band = maxOf(w * 0.5f, 40f)
            val start = x * w
            drawRect(
                Brush.linearGradient(
                    listOf(p.bg.copy(alpha = 0f), p.bg.copy(alpha = 0.75f), p.bg.copy(alpha = 0f)),
                    start = Offset(start, 0f), end = Offset(start + band, 0f),
                ),
                blendMode = BlendMode.SrcAtop,
            )
        }
}

/** A label that waits for the answer of its own tap: it shimmers (the control itself takes `enabled = !busy`). */
fun Modifier.busy(on: Boolean): Modifier = shimmer(on)

/** A grey block with the shimmer: the shape of what comes. `width = null` fills the row. */
@Composable
fun Skeleton(modifier: Modifier = Modifier, width: Dp? = null, height: Dp = 13.dp, radius: Dp = 5.dp) {
    val p = LocalPalette.current
    val w = if (width == null) Modifier.fillMaxWidth() else Modifier.width(width)
    Box(modifier.then(w).height(height).background(p.surfaceStrong, RoundedCornerShape(radius)).shimmer())
}

private val ROW_WIDTHS = listOf(0.72f, 0.55f, 0.84f, 0.62f, 0.78f, 0.5f)

/** Rows of lines for a list or a section that still loads: each row a title line and a shorter second line. */
@Composable
fun SkeletonRows(count: Int = 3, label: String? = null, modifier: Modifier = Modifier) {
    val desc = label ?: tr("Loading…")
    Column(
        modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 10.dp).semantics { contentDescription = desc },
        verticalArrangement = Arrangement.spacedBy(18.dp),
    ) {
        repeat(count) { i ->
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Skeleton(Modifier.fillMaxWidth(ROW_WIDTHS[i % ROW_WIDTHS.size]), width = null, height = 14.dp)
                Skeleton(Modifier.fillMaxWidth(ROW_WIDTHS[(i + 3) % ROW_WIDTHS.size] * 0.6f), width = null, height = 11.dp)
            }
        }
    }
}

/** A small shimmering square: a row's or a button's own wait (where a small spinner stood before). */
@Composable
fun ShimmerMark(modifier: Modifier = Modifier, size: Dp = 14.dp) {
    val p = LocalPalette.current
    val desc = tr("Loading…")
    Box(
        modifier.size(size).background(p.inkFaint.copy(alpha = 0.35f), RoundedCornerShape(size / 4)).shimmer()
            .semantics { contentDescription = desc },
    )
}

/** A text that waits ("Connecting…", "Checking the code…"): its letters shimmer. */
@Composable
fun ShimmerText(text: String, modifier: Modifier = Modifier, style: TextStyle = MaterialTheme.typography.bodyMedium) {
    val p = LocalPalette.current
    Text(text, modifier.shimmer(), color = p.inkMuted, style = style)
}
