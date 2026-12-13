#!/usr/bin/env node
// The Chrome extension's step of a promotion (docs/RELEASING.md, "The Chrome extension"), run by chrome-store.yml:
//   status                                 the store's state of the item: live version, submitted version and its review
//   send --channel beta|stable --version <X.Y.Z> [--sha <commit>] [--release <tag>] [--dry-run]
//                                          builds the package (build-chrome-extension.mjs), then does what
//                                          release-lib chromeStoreSteps says: beta submits it for review as staged,
//                                          stable publishes it. Puts the file on the release <tag>; stable also tags
//                                          the commit chrome-v<version> (the version the next promotion compares with).
//   attach --release <tag>                 only the file on the release (a promotion without a new store version):
//                                          every beta and stable release carries the extension.
// The package of a version the store has seen is kept: a release that carries chrome-extension-<version>.zip whose
// files are this checkout's (rebuilt with that zip's version_name, so the same bytes) gives its file again, so a
// running review is never restarted by a newer Taskdesk version name alone. Changed files make a new package.
// Needs CWS_TOKEN (an access token with the scope https://www.googleapis.com/auth/chromewebstore, from the service
// account the workflow signs in as, no key), CWS_PUBLISHER_ID, and gh (GH_TOKEN) for the release and the tag.
// The item id is CHROME_STORE_ID in server/chromebridge.ts (CWS_ITEM_ID overrides).
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { chromeStoreSteps } from './release-lib.mjs'

const root = resolve(import.meta.dirname, '..')
const argv = process.argv.slice(2)
const cmd = argv[0]
const opt = (name) => { const i = argv.indexOf(`--${name}`); return i > 0 ? argv[i + 1] : undefined }
const dryRun = argv.includes('--dry-run')
const REPO = process.env.GITHUB_REPOSITORY || 'taskdeskdev/taskdesk'
const summary = (text) => { if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${text}\n`) }
const say = (text) => { console.log(text); summary(text) }

const API = 'https://chromewebstore.googleapis.com'
const itemId = () => (process.env.CWS_ITEM_ID || /CHROME_STORE_ID = '([a-p]{32})'/.exec(readFileSync(join(root, 'server/chromebridge.ts'), 'utf8'))?.[1] || '').trim()
function item() {
  const publisher = (process.env.CWS_PUBLISHER_ID || '').trim()
  const id = itemId()
  if (!process.env.CWS_TOKEN || !publisher || !id) throw new Error('CWS_TOKEN, CWS_PUBLISHER_ID and the item id (CHROME_STORE_ID) are needed (docs/RELEASING.md, "The Chrome extension").')
  return `publishers/${publisher}/items/${id}`
}

async function call(method, path, { body, zip } = {}) {
  const res = await fetch(`${API}/${path}`, {
    method,
    headers: { authorization: `Bearer ${process.env.CWS_TOKEN}`, ...(zip ? { 'content-type': 'application/zip' } : body ? { 'content-type': 'application/json' } : {}) },
    body: zip ?? (body ? JSON.stringify(body) : undefined),
  })
  const text = await res.text()
  let json = null
  try { json = text ? JSON.parse(text) : {} } catch { /* not JSON */ }
  if (!res.ok) throw new Error(`Chrome Web Store ${method} ${path.replace(/publishers\/[^/]+/, 'publishers/…')}: HTTP ${res.status} ${json?.error?.message ?? text.slice(0, 300)}`)
  return json ?? {}
}

/** fetchStatus in the shape chromeStoreSteps reads: { published, submitted: { version, state }, uploadState }. */
export function storeState(s) {
  const version = (r) => r?.distributionChannels?.map((d) => d.crxVersion).find(Boolean) ?? null
  const pub = s.publishedItemRevisionStatus
  const sub = s.submittedItemRevisionStatus
  return {
    published: pub?.state === 'PUBLISHED' ? version(pub) : null,
    publishedState: pub?.state ?? null,
    submitted: sub ? { version: version(sub), state: sub.state } : null,
    uploadState: s.lastAsyncUploadState ?? null,
    takenDown: !!s.takenDown,
    warned: !!s.warned,
  }
}

const fetchState = async () => storeState(await call('GET', `v2/${item()}:fetchStatus`))

function stateText(s) {
  return [
    `Live: ${s.published ?? (s.publishedState ? `- (${s.publishedState})` : '-')}`,
    `Submitted: ${s.submitted ? `${s.submitted.version ?? '?'} (${s.submitted.state})` : '-'}`,
    ...(s.takenDown ? ['TAKEN DOWN for a policy violation: see the developer dashboard.'] : []),
    ...(s.warned ? ['Warned for a policy violation: see the developer dashboard.'] : []),
  ].join('. ')
}

const gh = (args, input) => execFileSync('gh', args, { encoding: 'utf8', input, stdio: [input ? 'pipe' : 'ignore', 'pipe', 'pipe'] }).trim()

/** Whether a release other than `except` carries this very file (same name, same sha256): it was submitted before. */
function submittedBefore(name, sha256, except) {
  let releases = []
  try { releases = JSON.parse(gh(['api', `repos/${REPO}/releases?per_page=100`, '--jq', '[.[] | {tag_name, assets: [.assets[] | {name, digest}]}]'])) } catch { return false }
  return releases.some((r) => r.tag_name !== except && r.assets?.some((a) => a.name === name && a.digest === `sha256:${sha256}`))
}

const sha256Of = (file) => createHash('sha256').update(readFileSync(file)).digest('hex')
const build = (out, versionName) => {
  mkdirSync(out, { recursive: true })
  execFileSync(process.execPath, [join(root, 'scripts/build-chrome-extension.mjs'), '--out', out, ...(versionName === undefined ? [] : ['--version-name', versionName])], { stdio: 'inherit' })
}

/**
 * The package of `version` for this checkout: the file an earlier release (newest first, not `except`) carries when its
 * files are this checkout's, else a new build with Taskdesk's version as version_name. { file, name, sha256, from }.
 */
export function pickPackage(version, except) {
  const name = `chrome-extension-${version}.zip`
  const out = mkdtempSync(join(process.env.RUNNER_TEMP || tmpdir(), 'chrome-'))
  let releases = []
  try { releases = JSON.parse(gh(['api', `repos/${REPO}/releases?per_page=100`, '--jq', '[.[] | {tag_name, assets: [.assets[] | {name, digest}]}]'])) } catch {}
  const earlier = releases.find((r) => r.tag_name !== except && r.assets?.some((a) => a.name === name))
  if (earlier) {
    try {
      const dir = join(out, 'earlier')
      gh(['release', 'download', earlier.tag_name, '--repo', REPO, '-p', name, '-D', dir])
      const manifest = JSON.parse(execFileSync('unzip', ['-p', join(dir, name), 'manifest.json'], { encoding: 'utf8' }))
      const again = join(out, 'again')
      build(again, manifest.version_name ?? '')
      if (sha256Of(join(again, name)) === sha256Of(join(dir, name))) {
        say(`${name}: the files are the ones on ${earlier.tag_name}, so its package stays (version name ${manifest.version_name ?? 'none'}).`)
        return { file: join(dir, name), name, sha256: sha256Of(join(dir, name)), from: earlier.tag_name }
      }
      say(`${name}: the files changed since ${earlier.tag_name}: a new package.`)
    } catch (e) {
      say(`${name}: the package on ${earlier.tag_name} could not be compared (${String(e.message).split('\n')[0]}): a new package.`)
    }
  }
  const fresh = join(out, 'new')
  build(fresh)
  return { file: join(fresh, name), name, sha256: sha256Of(join(fresh, name)), from: null }
}

async function attach() {
  const release = opt('release')
  if (!release) throw new Error('--release <tag>')
  const version = JSON.parse(readFileSync(join(root, 'chrome-extension/extension/manifest.json'), 'utf8')).version
  const pkg = pickPackage(version, release)
  if (dryRun) { say(`Dry run: ${pkg.name} would go on ${release}.`); return }
  gh(['release', 'upload', release, pkg.file, '--clobber', '--repo', REPO])
  say(`The file ${pkg.name} is on the release ${release}${pkg.from ? ` (the package of ${pkg.from})` : ''}.`)
}

async function send() {
  const channel = opt('channel')
  const version = opt('version')
  const release = opt('release')
  const sha = opt('sha')
  if (channel !== 'beta' && channel !== 'stable') throw new Error('--channel beta or --channel stable')
  if (!/^\d+\.\d+\.\d+$/.test(version ?? '')) throw new Error('--version X.Y.Z')
  const manifest = JSON.parse(readFileSync(join(root, 'chrome-extension/extension/manifest.json'), 'utf8'))
  if (manifest.version !== version) throw new Error(`This checkout's extension is ${manifest.version}, not ${version}: check out the promoted commit.`)
  const { file, name, sha256 } = pickPackage(version, release)
  const zip = readFileSync(file)

  const before = await fetchState()
  say(`Chrome Web Store before: ${stateText(before)}`)
  if (before.takenDown) throw new Error('The item is taken down in the Chrome Web Store: nothing is sent.')
  const plan = chromeStoreSteps({ channel, version, status: before, samePackage: submittedBefore(name, sha256, release) })
  say(`${plan.note}${plan.steps.length ? ` Steps: ${plan.steps.join(', ')}.` : ''}`)
  if (dryRun) { say('Dry run: nothing sent.'); return }

  for (const step of plan.steps) {
    if (step === 'cancel') await call('POST', `v2/${item()}:cancelSubmission`)
    if (step === 'upload') {
      let r = await call('POST', `upload/v2/${item()}:upload`, { zip })
      for (let i = 0; r.uploadState === 'IN_PROGRESS' && i < 60; i++) {
        await new Promise((ok) => setTimeout(ok, 5000))
        const s = await call('GET', `v2/${item()}:fetchStatus`)
        r = { ...r, uploadState: s.lastAsyncUploadState }
      }
      if (r.uploadState !== 'SUCCEEDED') throw new Error(`The upload of ${name} ended ${r.uploadState ?? 'without a state'}${r.itemError ? `: ${JSON.stringify(r.itemError)}` : ''}.`)
      say(`Uploaded ${name} (sha256 ${sha256.slice(0, 16)}).`)
    }
    if (step.startsWith('publish:')) {
      const publishType = step.slice('publish:'.length)
      const r = await call('POST', `v2/${item()}:publish`, { body: { publishType } })
      for (const w of r.warningInfo?.warnings ?? []) say(`Warning from the store: ${w.reason}: ${w.description}`)
      say(`Submitted ${version} (${publishType === 'STAGED_PUBLISH' ? 'staged: it waits for the stable once approved' : 'goes live once approved'}): ${r.state ?? 'no state'}.`)
    }
  }
  say(`Chrome Web Store now: ${stateText(await fetchState())}`)

  if (release) {
    gh(['release', 'upload', release, file, '--clobber', '--repo', REPO])
    say(`The file ${name} is on the release ${release}.`)
  }
  if (channel === 'stable' && sha) {
    const tag = `chrome-v${version}`
    try {
      gh(['api', '-X', 'POST', `repos/${REPO}/git/refs`, '-f', `ref=refs/tags/${tag}`, '-f', `sha=${sha}`])
      say(`Tagged ${tag} on ${sha.slice(0, 8)}: the next promotion takes the extension along only with a newer version.`)
    } catch (e) {
      if (!/Reference already exists/.test(String(e.stderr || e.message))) throw e
      say(`${tag} exists already.`)
    }
  }
}

async function status() {
  const s = await fetchState()
  console.log(stateText(s))
}

const steps = { send, status, attach }
if (import.meta.main ?? process.argv[1] === import.meta.filename) {
  if (!steps[cmd]) { console.error('Usage: chrome-store.mjs status | send --channel beta|stable --version X.Y.Z [--sha <commit>] [--release <tag>] [--dry-run] | attach --release <tag> [--dry-run]'); process.exit(2) }
  try { await steps[cmd]() } catch (e) {
    console.error(`::error::${e.message}`)
    summary(`**Failed:** ${e.message}`)
    process.exit(1)
  }
}
