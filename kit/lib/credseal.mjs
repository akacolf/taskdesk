// Sealed connector credentials (docs/security-model.md, kit/docs/connectors.md "Levels"). A connector at "Asks you"
// keeps its credential on the server only sealed to the person's devices: Taskdesk (server/connseal.ts) seals what
// this file exports into the person's vault "Connector sign-ins" (level "Never": the same ECIES as a Passwords vault),
// and this file then deletes the clear copies. An approval of a task makes one of the person's devices open it,
// refresh it at the provider and hand over only the access token (electron/connmint.cjs); the gateway runs the
// connector with that token alone (gateway.mjs sealedCall).
//
// What a connector's credential is (the bundle, `v: 1`):
//   logins  its entry in gateway-logins.json: the OAuth sign-in of a remote connector (access and refresh token)
//   files   its token files: a Google account's (workspace-mcp, <credentials dir>/<email>.json) and Microsoft 365's
//           (token cache, selected account), each with the env name that points to it
//   mint    what the approving device needs to refresh the sign-in itself (`withMint`, docs/security-model.md
//           "Connector sign-ins: the device mints the access token"): the token endpoint, client id and secret, the
//           refresh token, scopes, resource, account; or, for a sign-in without a refresh token, its access token
//           (`kind: 'static'`). The device hands the server only the access token it gets (electron/connmint.cjs).
// Its API keys are not in here: they are secrets in the person's vaults, and Taskdesk moves them to "Asks you" with
// the connector (server/connseal.ts). The GitHub connector's sign-in is not sealed either: `gh` and git on the server
// use the same GitHub App sign-in.
import fs from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { CONFIG_DIR, HOME, fill, readJson, writeJson } from './util.mjs'
import { tokenFile } from './signin.mjs'

export const CRED_V = 1
/** The env names of a local connector that point to its sign-in: a folder (its account's file in it) or one file. */
export const CRED_ENV = { WORKSPACE_MCP_CREDENTIALS_DIR: 'dir', MS365_MCP_TOKEN_CACHE_PATH: 'file', MS365_MCP_SELECTED_ACCOUNT_PATH: 'file' }
const MAX_FILE = 256 * 1024

const expand = (v, dir) => String(v).replaceAll('${HOME}', HOME).replaceAll('${TASKDESK_KIT_HOME}', dir)
const loginsFile = dir => path.join(dir, 'gateway-logins.json')

/** Whether a connector's credential can be sealed at all (the GitHub App sign-in is shared with gh and git). */
export const sealable = c => Boolean(c && !c.protected && c.source !== 'github-app')

/** The files that hold a local connector's sign-in: [{ env, path, name? }] (`name`: the file inside a folder env). */
export function credFiles(c, dir = CONFIG_DIR) {
  if (!c || c.type !== 'stdio') return []
  const out = []
  for (const [env, kind] of Object.entries(CRED_ENV)) {
    const v = c.env?.[env]
    if (typeof v !== 'string' || !v) continue
    if (kind === 'file') out.push({ env, path: expand(v, dir) })
    else {
      const f = tokenFile(c, dir)
      if (f) out.push({ env, path: f, name: path.basename(f) })
    }
  }
  return out
}

/**
 * What the connector is, for its sealed credential (`def`): where its tokens go (a remote one's URL) or what runs with
 * them (a local one's command and arguments without version pins, so an update still fits). The gateway hands a
 * credential only to the connector it was sealed for: one changed since (another URL or program) needs a new sign-in.
 */
export function defOf(c) {
  const args = (c?.args ?? []).map(a => String(a).replace(/@v?\d[\w.+-]*$/, ''))
  return createHash('sha256').update(JSON.stringify(c?.type === 'stdio' ? ['stdio', c.command ?? '', args] : [c?.type ?? '', c?.url ?? ''])).digest('hex').slice(0, 32)
}

/** The connector's credential as it is in the clear here now, or null (nothing here: never signed in, or sealed). */
export function exportCred(name, c, { dir = CONFIG_DIR } = {}) {
  if (!sealable(c)) return null
  const bundle = { v: CRED_V, def: defOf(c) }
  const login = readJson(loginsFile(dir), {})[name]
  if (login?.accessToken || login?.refreshToken) bundle.logins = login
  const files = []
  for (const f of credFiles(c, dir)) {
    let st
    try {
      st = fs.statSync(f.path)
    } catch {
      continue
    }
    if (!st.isFile() || st.size > MAX_FILE) continue
    files.push({ env: f.env, ...(f.name ? { name: f.name } : {}), content: fs.readFileSync(f.path, 'utf8') })
  }
  if (files.length) bundle.files = files
  return bundle.logins || bundle.files ? bundle : null
}

/** A short hash of a bundle (the same bundle, the same hash): `drop` deletes only what was sealed. */
export const credHash = bundle => createHash('sha256').update(JSON.stringify(bundle ?? null)).digest('hex').slice(0, 32)

/** Deletes the clear copies once Taskdesk sealed them; only while they are still what was sealed (`hash`), so a new
 *  sign-in in between is never lost. Returns whether it deleted them. */
export function dropCred(name, c, { dir = CONFIG_DIR, hash } = {}) {
  const now = exportCred(name, c, { dir })
  if (!now) return false
  if (hash && credHash(now) !== hash) return false
  for (const f of credFiles(c, dir)) fs.rmSync(f.path, { force: true })
  const all = readJson(loginsFile(dir), {})
  if (all[name]) {
    // The state of the sign-in stays (refreshedAt, errors); the tokens go.
    const { accessToken: _a, refreshToken: _r, ...rest } = all[name]
    all[name] = rest
    writeJson(loginsFile(dir), all)
  }
  return true
}

/** Writes a bundle back in the clear (the person took the connector to "Fills at once" again). Throws, writing nothing,
 *  when a file of it has no place in the connector any more (it changed since): Taskdesk then keeps it sealed. */
export function importCred(name, c, bundle, { dir = CONFIG_DIR } = {}) {
  if (!bundle || bundle.v !== CRED_V) throw new Error('Not a connector credential.')
  const files = credFiles(c, dir)
  const place = f => files.find(x => x.env === f.env && (x.name ?? null) === (f.name ?? null))
  const lost = (bundle.files ?? []).filter(f => !place(f) || typeof f.content !== 'string')
  if (lost.length) throw new Error(`${name} changed since its sign-in was sealed (${lost.map(f => f.env).join(', ')})`)
  for (const f of bundle.files ?? []) {
    const to = place(f)
    fs.mkdirSync(path.dirname(to.path), { recursive: true, mode: 0o700 })
    fs.writeFileSync(to.path, f.content, { mode: 0o600 })
  }
  if (bundle.logins) {
    const all = readJson(loginsFile(dir), {})
    all[name] = { ...all[name], ...bundle.logins }
    writeJson(loginsFile(dir), all)
  }
}

const GOOGLE_TOKEN_URL = 'https://oauth2.googleapis.com/token'

/**
 * The mint part of a bundle (see the top): from the OAuth entry of a remote connector, a Google token file or a
 * Microsoft token cache. `secret` reads a key of the person (an own OAuth app's secret, never kept in the entry).
 * null when the sign-in has nothing a device could refresh with or hand over.
 */
export function mintOf(c, bundle, { secret = () => null } = {}) {
  const l = bundle?.logins
  if (l && typeof l === 'object') {
    const own = c?.oauthClient?.id && c.oauthClient.secret ? fill(c.oauthClient.secret, n => secret(n) ?? '') || undefined : undefined
    if (l.refreshToken && l.clientId && l.tokenEndpoint) {
      return { kind: 'oauth', tokenUrl: l.tokenEndpoint, clientId: l.clientId, ...(own ?? l.clientSecret ? { clientSecret: own ?? l.clientSecret } : {}), refreshToken: l.refreshToken, ...(l.resource ? { resource: l.resource } : {}) }
    }
    // No refresh token (a provider whose tokens do not expire, Notion, Slack without rotation): the token itself.
    if (l.accessToken && !l.refreshToken) return { kind: 'static', accessToken: l.accessToken, ...(l.expiresAt ? { expiresAt: l.expiresAt } : {}) }
    return null
  }
  for (const f of bundle?.files ?? []) {
    let j
    try {
      j = JSON.parse(f.content)
    } catch {
      continue
    }
    if (f.env === 'WORKSPACE_MCP_CREDENTIALS_DIR' && j?.refresh_token && j.client_id) {
      const scope = Array.isArray(j.scopes) ? j.scopes.join(' ') : typeof j.scopes === 'string' ? j.scopes : undefined
      return { kind: 'oauth', tokenUrl: j.token_uri || GOOGLE_TOKEN_URL, clientId: j.client_id, ...(j.client_secret ? { clientSecret: j.client_secret } : {}), refreshToken: j.refresh_token, ...(scope ? { scope } : {}), ...(f.name ? { account: f.name.replace(/\.json$/, '') } : {}) }
    }
    if (f.env === 'MS365_MCP_TOKEN_CACHE_PATH' && j?.RefreshToken && typeof j.RefreshToken === 'object') {
      const rt = Object.values(j.RefreshToken).find(e => e?.secret && e.client_id)
      if (!rt) continue
      const tenant = String(c?.env?.MS365_MCP_TENANT_ID || 'common').replace(/[^A-Za-z0-9.-]/g, '') || 'common'
      const targets = Object.values(j.AccessToken ?? {}).map(e => e?.target).filter(t => typeof t === 'string')
      const scopes = [...new Set(targets.join(' ').split(/\s+/).filter(Boolean).filter(x => !/^(openid|profile|offline_access|email)$/i.test(x)))]
      const account = Object.values(j.Account ?? {}).find(a => a?.username)?.username
      return { kind: 'oauth', tokenUrl: `https://login.microsoftonline.com/${tenant}/oauth2/v2.0/token`, clientId: rt.client_id, refreshToken: rt.secret, scope: [...scopes, 'offline_access'].join(' '), ...(account ? { account } : {}) }
    }
  }
  return null
}

/** The bundle with its mint part (for Taskdesk's seal: `taskdesk cred export`). */
export const withMint = (c, bundle, opts) => {
  if (!bundle) return bundle
  const mint = mintOf(c, bundle, opts)
  return mint ? { ...bundle, mint } : bundle
}
