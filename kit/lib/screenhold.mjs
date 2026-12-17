// "Drive my screen" (#4552): the person lets ONE chat's agent use the real pointer, keys and window order of their
// computer while they watch. Everything else stays background-only (cuabackground.mjs). Pure; tested in
// kit/test/screenhold.test.mjs. Used by Taskdesk's cua_mac / cua_pc proxy (server/screenhold.ts, server/mcpproxy.ts)
// and the kit hook `cua-background` for sessions on the Mac itself (it reads the file `holdFile` names).
//
// The guardrails, all here so both guards keep the same:
// - A hold is the person's own click for one chat; at most one per person (server/screenhold.ts).
// - Foreground calls pass only while the hold is live: not paused, not past its end, and the desktop app on the
//   computer reported in the last WATCH_MS (it shows the on-screen sign and watches for the person's own input; without
//   it nobody could take over, so nothing passes).
// - Calls that name a password, sign-in, payment or system-settings app or window stay refused in a hold too.
// - Input of the person's own (outside the agent's calls) pauses the hold at once; the person resumes it.
// - The desktop app draws an agent pointer where each desktop-scoped call lands (`agentPoint`), so the person sees
//   what the agent is about to do, and tells the agent's own pointer moves from theirs.

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

/** A hold ends by itself this long after it started. */
export const HOLD_MAX_MS = 20 * 60_000
/** A hold ends by itself after this long without a foreground call (or since it started). */
export const HOLD_IDLE_MS = 5 * 60_000
/** Foreground calls pass only while the desktop app on the computer reported this recently (sign shown, input watched). */
export const WATCH_MS = 4_000
/** Input this close after the agent's last call may be that call's own (a click resets the idle clock): not counted. */
export const INPUT_GRACE_MS = 2_000
/** Sessions on the Mac itself: the hook knows only when a call started, so it gives each call this long. */
export const HOOK_CALL_MS = 4_000

/** Apps and windows an agent never drives, also in a hold: bundle ids, process names, app names (lower case). */
const SENSITIVE_IDS = [
  // macOS: System Settings, password and Touch ID prompts, Keychain, Passwords, Wallet / Apple Pay
  'com.apple.systempreferences', 'com.apple.settings', 'com.apple.securityagent', 'com.apple.localauthentication',
  'com.apple.coreautha', 'com.apple.keychainaccess', 'com.apple.passwords', 'com.apple.passkit', 'com.apple.passbookuiservice',
  'com.apple.wallet',
  // password managers
  'com.1password', 'com.agilebits', 'com.bitwarden', 'com.lastpass', 'com.dashlane', 'org.keepassxc', 'com.keepersecurity',
  // Windows: the UAC and credential prompts, Settings, Control Panel
  'consent.exe', 'credentialuibroker', 'logonui', 'systemsettings', 'ms-settings', 'control.exe', 'windows.immersivecontrolpanel',
  // Linux: polkit, keyring and pin prompts, the desktops' settings
  'polkit', 'gcr-prompter', 'pinentry', 'gnome-control-center', 'systemsettings5', 'kcmshell', 'org.gnome.settings',
]
/** Whole app or window names (lower case) that are such a place. */
const SENSITIVE_NAMES = new Set([
  'system settings', 'system preferences', 'settings', 'control panel', 'keychain access', 'passwords', 'wallet',
  '1password', 'bitwarden', 'lastpass', 'dashlane', 'keepassxc', 'keeper', 'securityagent', 'user account control',
  'windows security', 'authentication required',
])
/** Words in a window title that mark a password, sign-in or payment step. */
const SENSITIVE_WORDS = /\b(password|passwort|passcode|passkey|touch id|face id|apple pay|google pay|payment|checkout|credit card|card number|cvc|cvv|authenticate|authentication required|user account control)\b/i
/** The argument keys that name an app or a window (not text the agent types, which may well say "password"). */
const TARGET_KEYS = new Set(['bundle_id', 'bundleid', 'app', 'app_name', 'application', 'name', 'process', 'process_name', 'title', 'window_title', 'window', 'owner', 'owner_name'])

/** What makes a target name sensitive, or null. */
function sensitiveName(value) {
  const v = String(value).trim().toLowerCase()
  if (!v) return null
  if (SENSITIVE_IDS.some((id) => v === id || v.startsWith(id + '.') || v.includes(id))) return value
  if (SENSITIVE_NAMES.has(v)) return value
  if (SENSITIVE_WORDS.test(v)) return value
  return null
}

/** The app or window this call names that an agent must not drive, or null. Looks into targets, run_steps and run_script. */
export function sensitiveTarget(tool, args, depth = 0) {
  if (!args || typeof args !== 'object' || depth > 6) return null
  if (tool === 'run_script') {
    const src = JSON.stringify(args)
    // Also names inside the script's own text, where JSON.stringify escaped their quotes.
    for (const m of src.matchAll(/\\?"(?:bundle_id|app_name|app|title|window_title|process_name)\\?"\s*:\s*\\?"([^"\\]{1,200})/g)) {
      const hit = sensitiveName(m[1])
      if (hit) return hit
    }
  }
  if (tool === 'run_steps' && Array.isArray(args.steps)) {
    for (const s of args.steps) {
      const hit = typeof s?.tool === 'string' ? sensitiveTarget(s.tool, s.args, depth + 1) : null
      if (hit) return hit
    }
  }
  for (const [k, v] of Object.entries(args)) {
    if (k === 'steps') continue
    if (typeof v === 'string' && TARGET_KEYS.has(k.toLowerCase())) {
      const hit = sensitiveName(v)
      if (hit) return hit
    } else if (v && typeof v === 'object' && !Array.isArray(v) && (k === 'target' || k === 'window' || k === 'app')) {
      const hit = sensitiveTarget(tool, v, depth + 1)
      if (hit) return hit
    }
  }
  return null
}

/**
 * Why a hold does not let foreground calls through right now, or null when it does.
 * `hold`: { since, until, lastCallAt?, paused?, watchAt? } (null: no hold for this chat).
 */
export function holdBlocked(hold, now = Date.now()) {
  if (!hold) return 'none'
  if (hold.paused) return 'paused'
  if (now >= hold.until) return 'time'
  if (now - Math.max(hold.since, hold.lastCallAt ?? 0) > HOLD_IDLE_MS) return 'idle'
  if (!hold.watchAt || now - hold.watchAt > WATCH_MS) return 'unwatched'
  return null
}

/**
 * Was input at `at` the person's own? Not while one of the agent's calls runs (`busy`), nor within INPUT_GRACE_MS of
 * the end of its last call (`lastEnd`) or of the hold's start: those may be the agent's own clicks.
 */
export function personInput({ at, busy = 0, lastEnd = 0, since = 0, away = false }) {
  if (!Number.isFinite(at)) return false
  if (busy > 0) return false
  // `away`: the pointer left the spot the agent's own call put it on (electron/screensign.cjs), so it was the person;
  // the grace after the agent's call does not apply (the one after the start does: the person's own click on Drive my screen).
  if (away) return at > since + INPUT_GRACE_MS
  return at > Math.max(lastEnd, since) + INPUT_GRACE_MS
}

/** Pointer actions whose point the agent pointer shows (the same as the background rule's, cuabackground.mjs). */
const POINTER_ACTS = { click: 'click', double_click: 'click', right_click: 'click', drag: 'drag', move_cursor: 'move', scroll: 'scroll' }
const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v)) ? Number(v) : null)

/**
 * Where on the screen this call puts the real pointer, for the agent pointer the desktop app draws (screensign.cjs):
 * `{ x, y, act }` (screen coordinates as Cua Driver takes them; `act` click, drag, move or scroll), or null. Only
 * desktop-scoped pointer actions: a window-scoped point is inside its window, and the screen spot is not known here.
 * A drag ends at its end point; `run_steps` at the last step with a point.
 */
export function agentPoint(tool, args, depth = 0) {
  if (!args || typeof args !== 'object' || depth > 6) return null
  if (tool === 'run_steps' && Array.isArray(args.steps)) {
    let last = null
    for (const s of args.steps) last = (typeof s?.tool === 'string' && agentPoint(s.tool, s.args, depth + 1)) || last
    return last
  }
  const act = POINTER_ACTS[tool]
  if (!act) return null
  if (!(args.scope === 'desktop' || args.target?.kind === 'desktop')) return null
  const ends = act === 'drag' ? [['to_x', 'to_y'], ['end_x', 'end_y'], ['x2', 'y2']] : []
  for (const [kx, ky] of [...ends, ['x', 'y']]) {
    const x = num(args[kx])
    const y = num(args[ky])
    if (x !== null && y !== null) return { x: Math.round(x), y: Math.round(y), act }
  }
  return null
}

/** The file the server writes for the kit hook: the live holds of chats on this computer. */
export function holdFile(env = process.env) {
  return path.join(env.TASKDESK_DATA || path.join(os.homedir(), '.taskdesk'), 'screen-hold.json')
}

/** The hold of this chat as the file says, or null. */
export function readHold(task, file = holdFile()) {
  if (!task) return null
  try {
    const raw = JSON.parse(fs.readFileSync(file, 'utf8'))
    const h = raw?.holds?.[task]
    return h && typeof h === 'object' && Number.isFinite(h.since) && Number.isFinite(h.until) ? h : null
  } catch {
    return null
  }
}

/** The text an agent reads when a hold refuses a call (who: the person's name). */
export function holdRefusal(why, who = 'the person') {
  if (why === 'sensitive') return `Refused: in Drive my screen too, an agent never drives password, sign-in, payment or system settings windows. Ask ${who} to do that step themselves (ask_user), then go on.`
  if (why === 'paused') return `Refused: ${who} took over their screen (they moved the mouse or typed), so Drive my screen is paused. Stop driving: wait for them to resume it, or go on in the background and ask with ask_user.`
  if (why === 'unwatched') return `Refused: Drive my screen needs the Taskdesk desktop app open on ${who}'s computer (it shows the sign and hands control back when they move the mouse). Ask them to open it, or go on in the background.`
  return `Refused: Drive my screen ended for this chat (${why === 'time' ? 'its time ran out' : why === 'idle' ? 'no foreground step for a while' : 'it is off'}). Go on in the background; ${who} can turn it on again.`
}

/** The note an agent reads once when a hold starts letting its calls through. */
export function holdNote(who, untilText) {
  return (
    `Taskdesk: ${who} lets this chat drive their screen (Drive my screen, until ${untilText}): foreground calls are allowed now ` +
    '(delivery_mode "foreground", desktop-scoped pointer and keys, bring_to_front, set_window_frame). They are watching: go step by step and say what you do. ' +
    'Never act in password, sign-in, payment or system settings windows (ask them for that step). If they move the mouse or type, control is theirs and your foreground calls are refused until they resume.'
  )
}
