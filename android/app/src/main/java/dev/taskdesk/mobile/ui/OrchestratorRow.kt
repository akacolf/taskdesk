package dev.taskdesk.mobile.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.KeyboardArrowDown
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import dev.taskdesk.mobile.api.ChatEvent
import dev.taskdesk.mobile.tr

/** An orchestrator note's short label: one muted step line (web Chat.tsx OrchestratorNote, iPhone OrchestratorRow). */
object OrchestratorNote {
    fun label(action: String?): String = when (action) {
        "continue" -> tr("Orchestrator: went on")
        "answer" -> tr("Orchestrator answered for you")
        else -> tr("Orchestrator: needs you")
    }
}

/** An orchestrator note in the chat: one short muted line at the body size; its reason and text only when opened. */
@Composable
fun OrchestratorRow(e: ChatEvent) {
    val p = LocalPalette.current
    val reason = e.reason?.trim().orEmpty()
    val text = e.text?.trim().orEmpty()
    val more = reason.isNotEmpty() || text.isNotEmpty()
    var open by rememberSaveable(e.id) { mutableStateOf(false) }
    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
        Row(
            Modifier.then(if (more) Modifier.clickable(onClickLabel = tr("Shows why")) { open = !open } else Modifier).padding(vertical = 2.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(6.dp),
        ) {
            Icon(Glyphs.Repeat, contentDescription = null, tint = p.inkFaint, modifier = Modifier.size(16.dp))
            Text(OrchestratorNote.label(e.action), style = MaterialTheme.typography.bodyLarge, color = p.inkFaint, maxLines = 1, overflow = TextOverflow.Ellipsis)
            if (more) Icon(
                Icons.Filled.KeyboardArrowDown,
                contentDescription = null, tint = p.inkFaint, modifier = Modifier.size(16.dp).rotate(if (open) 0f else -90f),
            )
        }
        if (open && more) Column(
            Modifier.padding(start = 22.dp).fillMaxWidth().background(p.bubble, RoundedCornerShape(8.dp)).padding(horizontal = 12.dp, vertical = 8.dp),
            verticalArrangement = Arrangement.spacedBy(6.dp),
        ) {
            if (reason.isNotEmpty()) Text(reason, style = MaterialTheme.typography.bodyLarge, color = p.inkMuted)
            if (text.isNotEmpty()) Markdown(text)
        }
    }
}
