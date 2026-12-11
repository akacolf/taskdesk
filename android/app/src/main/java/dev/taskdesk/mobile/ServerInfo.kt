package dev.taskdesk.mobile

import dev.taskdesk.mobile.api.ServerUpdate
import dev.taskdesk.mobile.api.VersionInfo

/**
 * The server's state in a few words: web/serverinfo.ts, the same cases (web/serverinfo.cases.json) run by
 * ServerInfoTest here and the iPhone's ServerInfoTests. Change them together.
 */
object ServerInfo {
    /** `tone`: ok | now | warn. */
    data class Label(val text: String, val tone: String)

    /** What the Server page shows after tapping "Update now", following the server's check to its end. */
    data class UpdateOutcome(val text: String, val ok: Boolean, val done: Boolean)

    /** The update state as a badge, in the app's language. */
    fun updateLabel(s: ServerUpdate?): Label? = updateLabelEn(s)?.let { it.copy(text = tr(it.text)) }

    /** The same in English (the words the rules compare; updateLabel translates). */
    private fun updateLabelEn(s: ServerUpdate?): Label? {
        if (s == null) return null
        if (!s.installed) return Label("Not set up", "warn") // i18n-ignore
        if (s.pending == true) return Label("Starting…", "now") // i18n-ignore
        return when (s.state) {
            "updating" -> Label("Updating…", "now") // i18n-ignore
            "waiting" -> Label("New version waits", "now") // i18n-ignore
            "failed" -> Label("Last update failed", "warn") // i18n-ignore
            "off" -> Label("Paused", "warn") // i18n-ignore
            else -> Label("Up to date", "ok") // i18n-ignore
        }
    }

    fun behindLabel(commits: Int?): String? {
        val n = commits ?: 0
        if (n <= 0) return null
        return if (n == 1) tr("{n} change behind", "n" to n) else tr("{n} changes behind", "n" to n)
    }

    fun summary(offline: Boolean, update: ServerUpdate?, behind: VersionInfo.Behind?): String {
        if (offline) return tr("Offline")
        val u = updateLabelEn(update)
        if (u != null && u.text !in setOf("Up to date", "Not set up", "Paused")) return tr(u.text)
        if (behind?.stale == true) return behindLabel(behind.commits) ?: tr("Connected")
        return tr("Connected")
    }

    fun connectionWord(mesh: Boolean): String = if (mesh) tr("Taskdesk network") else "Tailscale"

    /** An app's version as every app shows it (web/serverinfo.ts appVersionLabel): the Taskdesk version, the same on
     *  every platform, and the build that counts up: "0.3.3 (build 195)". */
    fun appVersion(version: String?, build: String?): String? {
        if (version.isNullOrEmpty()) return null
        if (build.isNullOrEmpty()) return version
        return tr("{version} (build {build})", "version" to version, "build" to build)
    }

    /** The server's version (web/serverinfo.ts serverVersionLabel): the Taskdesk version and the commit it runs. */
    fun serverVersion(version: String?, commit: String?): String? {
        val c = commit?.take(7) ?: ""
        if (version.isNullOrEmpty()) return c.ifEmpty { null }
        return if (c.isEmpty()) version else "$version · $c"
    }

    /** The channel's name, as the web's channelName (web/care.ts); `trunk` is edge's old name. */
    fun channelName(c: String?): String = when (c) {
        "beta" -> "Beta"
        "edge", "trunk" -> "Edge"
        else -> "Stable"
    }

    /** The channels with their help, as the web's CHANNEL_CHOICES (web/care.ts); the names stay, the help in the app's
     *  language (a getter: it follows a change). */
    val channels get() = listOf(
        Triple("stable", "Stable", tr("Releases only, the safest choice")),
        Triple("beta", "Beta", tr("Tested builds a few days before stable")),
        Triple("edge", "Edge", tr("Every change as it is merged, for the people who build Taskdesk")),
    )

    /**
     * The note on the Server page after tapping "Update now" (web/serverinfo.ts `updateOutcome`): follows
     * `GET /api/server-update` against `before` (the pre-request snapshot returned by `POST /api/server-update`)
     * so an already-current server says "Already up to date" instead of "Update started".
     */
    fun updateOutcome(current: ServerUpdate?, before: ServerUpdate?): UpdateOutcome {
        if (current == null) return UpdateOutcome(tr("Update started. Working tasks resume after the restart."), ok = true, done = false)
        val waitingBefore = before?.state == "waiting"
        if (current.pending == true) {
            return UpdateOutcome(
                if (waitingBefore) tr("Update started. Working tasks resume after the restart.") else tr("Checking for updates…"),
                ok = true, done = false,
            )
        }
        fun fresh(t: Double?, was: Double?): Boolean = t != null && t > (was ?: 0.0)
        if (!before?.running.isNullOrEmpty() && !current.running.isNullOrEmpty() && current.running != before?.running && (current.state == "updated" || current.state == "current")) {
            return UpdateOutcome(tr("The new version is installed"), ok = true, done = true)
        }
        if (current.state == "updating" || current.state == "waiting") {
            return UpdateOutcome(tr("Update started. Working tasks resume after the restart."), ok = true, done = false)
        }
        if (current.state == "failed" && fresh(current.checkedAt, before?.checkedAt)) {
            return UpdateOutcome(current.message?.takeIf { it.isNotEmpty() } ?: tr("Last update failed"), ok = false, done = true)
        }
        if (current.state == "updated" && fresh(current.updatedAt, before?.updatedAt)) {
            return UpdateOutcome(tr("The new version is installed"), ok = true, done = true)
        }
        if ((current.state == "current" || current.state == "updated") && fresh(current.checkedAt, before?.checkedAt)) {
            return UpdateOutcome(tr("Already up to date"), ok = true, done = true)
        }
        return UpdateOutcome(
            if (waitingBefore) tr("Update started. Working tasks resume after the restart.") else tr("Checking for updates…"),
            ok = true, done = false,
        )
    }
}
