// Who called the API over 127.0.0.1 on this machine: the person's own app, or an agent? (docs/local-callers.md)
//
// On a Mac and on a single-user server the API's TCP port is open to every process of this user, agents included.
// The `x-taskdesk` header and the Host check stop web pages, not local processes: before this, an agent's `curl` was
// the person and passed every "only the person" rule that the `api` tool keeps. Here the kernel says which process
// owns the other end of the connection (Linux: /proc/net/tcp and /proc/<pid>/fd; macOS: lsof), and that process and
// its ancestors decide:
//
// - started by this service (its own process is an ancestor): an agent session, a tool, a connector, an agent's
//   terminal. Except a terminal the person opened in the app (`personTerminals`): that is the person's own shell.
// - carries TASKDESK_TASK=<a task of this service> (runner.ts gives it to every session; children inherit it, also
//   across setsid and daemons): that task's agent.
// - a Chrome that Taskdesk runs for agents (its --user-data-dir is one of `agentDirs`: the server browser, the Mac's
//   Taskdesk Chrome, the re-login Chrome): an agent, even when it shows the app's own page.
// - Linux, the service started by systemd: a process in the service's own cgroup (or the browser host's) was started
//   by Taskdesk even when it left the tree (double fork) and dropped the variable.
// - none of these: the person (the desktop app, a browser, their own terminal, a launchd job of theirs).
// - no process found (another Unix user, it went away, the lookup failed): an agent. Fails closed.
//
// The pure parts (parsers, `classify`) are tested in localcaller.test.ts, the lookups with real processes on Linux.
import { execFile } from 'node:child_process';
import fsp from 'node:fs/promises';
import type net from 'node:net';

export type ProcInfo = {
  pid: number;
  ppid: number;
  /** TASKDESK_TASK of its environment (null: none, or not readable). */
  task: string | null;
  /** Its command line (macOS: with the environment after it, as `ps -E` prints it). */
  cmd: string;
  /** Linux: its cgroup (v2 path). */
  cgroup?: string | null;
};

export type Caller =
  | { kind: 'person'; pid: number }
  | { kind: 'self' }
  | { kind: 'agent'; task: string | null; why: string; pid: number | null };

export type Rules = {
  /** This service's own pid. */
  self: number;
  /** Shell pids of terminals the person opened in the app (terminal.ts). */
  personTerminals: ReadonlySet<number>;
  /** Is this a task of this service? A TASKDESK_TASK of another instance (an agent trying a test instance) does not count. */
  knownTask: (id: string) => boolean;
  /** --user-data-dir folders of the browsers Taskdesk runs for agents (and everything below them). */
  agentDirs: readonly string[];
  /** Linux: cgroups whose processes Taskdesk started (the service's own unit, the browser host's). */
  agentCgroups?: readonly string[];
};

const MAX_DEPTH = 256;

/** Does this command line run a browser with its profile in one of `dirs`? */
export function agentBrowser(cmd: string, dirs: readonly string[]): boolean {
  for (const d of dirs) {
    const dir = d.replace(/\/+$/, '');
    if (!dir) continue;
    const flag = `--user-data-dir=${dir}`;
    for (let i = cmd.indexOf(flag); i >= 0; i = cmd.indexOf(flag, i + 1)) {
      const next = cmd[i + flag.length];
      if (next === undefined || next === '/' || /\s/.test(next) || next === '"' || next === "'") return true;
    }
  }
  return false;
}

export const inCgroup = (cg: string, base: string) => !!base && (cg === base || cg.startsWith(`${base}/`));

/** One process: who it is by the rules above. */
export function classifyOne(pid: number, procs: ReadonlyMap<number, ProcInfo>, r: Rules): Caller {
  if (pid === r.self) return { kind: 'self' };
  const start = procs.get(pid);
  if (!start) return { kind: 'agent', task: null, why: 'its process could not be read', pid };
  let task: string | null = null;
  const seen = new Set<number>();
  for (let p: ProcInfo | undefined = start, depth = 0; p && depth < MAX_DEPTH; p = procs.get(p.ppid), depth++) {
    if (p.pid === r.self) return { kind: 'agent', task, why: 'started by Taskdesk', pid };
    if (r.personTerminals.has(p.pid)) return { kind: 'person', pid };
    if (!task && p.task && r.knownTask(p.task)) task = p.task;
    if (agentBrowser(p.cmd, r.agentDirs)) return { kind: 'agent', task, why: 'a browser Taskdesk runs for agents', pid };
    seen.add(p.pid);
    if (p.ppid <= 1 || seen.has(p.ppid)) break;
  }
  if (task) return { kind: 'agent', task, why: 'it carries the TASKDESK_TASK of a task', pid };
  if (start.cgroup && r.agentCgroups?.some((c) => inCgroup(start.cgroup as string, c))) return { kind: 'agent', task: null, why: "it runs in Taskdesk's own cgroup", pid };
  return { kind: 'person', pid };
}

/** Every process that holds the connection's socket (usually one; a forked child shares it): the least trusted wins. */
export function classify(peers: readonly number[], procs: ReadonlyMap<number, ProcInfo>, r: Rules): Caller {
  if (!peers.length) return { kind: 'agent', task: null, why: 'no process of this user holds the connection', pid: null };
  const all = peers.map((p) => classifyOne(p, procs, r));
  return all.find((c) => c.kind === 'agent') ?? all.find((c) => c.kind === 'person') ?? all[0];
}

// --- Linux ---------------------------------------------------------------------------------------------------------

/** An IPv4 address and port as /proc/net/tcp writes them (address in host byte order, little endian here). */
export function tcpHex(ip: string, port: number): string | null {
  const m = /^(?:::ffff:)?(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(ip);
  if (!m) return null;
  const bytes = [m[4], m[3], m[2], m[1]].map((b) => Number(b).toString(16).padStart(2, '0'));
  return `${bytes.join('')}:${port.toString(16).padStart(4, '0')}`.toUpperCase();
}

/** The socket of the connection from `local` to `remote` (both in tcpHex form) in /proc/net/tcp: its owner uid and inode. */
export function findTcp(table: string, local: string, remote: string): { uid: number; inode: number } | null {
  for (const line of table.split('\n').slice(1)) {
    const f = line.trim().split(/\s+/);
    if (f.length < 10 || f[1] !== local || f[2] !== remote) continue;
    const inode = Number(f[9]);
    if (!inode) continue; // TIME_WAIT and the like: no process holds it
    return { uid: Number(f[7]), inode };
  }
  return null;
}

/** /proc/<pid>/stat: the parent pid (the command name in parentheses may hold spaces and parentheses itself). */
export function ppidOfStat(stat: string): number | null {
  const rest = stat.slice(stat.lastIndexOf(')') + 2).split(' ');
  const ppid = Number(rest[1]);
  return Number.isFinite(ppid) ? ppid : null;
}

/** TASKDESK_TASK out of a NUL-separated environment (/proc/<pid>/environ). */
export function taskOfEnviron(environ: string): string | null {
  for (const kv of environ.split('\0')) if (kv.startsWith('TASKDESK_TASK=')) return kv.slice(14) || null;
  return null;
}

/** The cgroup v2 path out of /proc/<pid>/cgroup (the `0::` line). */
export function cgroupOf(text: string): string | null {
  const line = text.split('\n').find((l) => l.startsWith('0::'));
  return line ? line.slice(3).trim() || null : null;
}

async function readProcLinux(pid: number): Promise<ProcInfo | null> {
  const dir = `/proc/${pid}`;
  const stat = await fsp.readFile(`${dir}/stat`, 'utf8').catch(() => null);
  const ppid = stat === null ? null : ppidOfStat(stat);
  if (ppid === null) return null;
  // Another user's environ is not readable (EACCES): no task then, the rest still counts.
  const [environ, cmdline, cgroup] = await Promise.all([
    fsp.readFile(`${dir}/environ`, 'latin1').catch(() => ''),
    fsp.readFile(`${dir}/cmdline`, 'utf8').catch(() => ''),
    fsp.readFile(`${dir}/cgroup`, 'utf8').catch(() => ''),
  ]);
  return { pid, ppid, task: taskOfEnviron(environ), cmd: cmdline.split('\0').join(' ').trim(), cgroup: cgroupOf(cgroup) };
}

/** The pids that hold socket `inode` open. Only processes of `uid` (the socket's owner) can, and only theirs are readable. */
async function pidsOfInode(inode: number, uid: number): Promise<number[]> {
  const want = `socket:[${inode}]`;
  const out: number[] = [];
  const pids = (await fsp.readdir('/proc').catch(() => [] as string[])).filter((n) => /^\d+$/.test(n));
  await Promise.all(
    pids.map(async (p) => {
      const st = await fsp.stat(`/proc/${p}`).catch(() => null);
      if (!st || st.uid !== uid) return;
      const fds = await fsp.readdir(`/proc/${p}/fd`).catch(() => [] as string[]);
      for (const fd of fds) {
        if ((await fsp.readlink(`/proc/${p}/fd/${fd}`).catch(() => '')) === want) {
          out.push(Number(p));
          return;
        }
      }
    }),
  );
  return out.sort((a, b) => a - b);
}

/** The processes (with their ancestors) that hold the client end of a connection to this service. */
export async function lookupLinux(remoteIp: string, remotePort: number, localIp: string, localPort: number): Promise<{ peers: number[]; procs: Map<number, ProcInfo> }> {
  const procs = new Map<number, ProcInfo>();
  const local = tcpHex(remoteIp, remotePort); // the client's own end
  const remote = tcpHex(localIp, localPort);
  if (!local || !remote) return { peers: [], procs };
  const table = await fsp.readFile('/proc/net/tcp', 'utf8').catch(() => '');
  const sock = findTcp(table, local, remote);
  if (!sock) return { peers: [], procs };
  const peers = await pidsOfInode(sock.inode, sock.uid);
  for (const peer of peers) {
    for (let pid = peer, depth = 0; pid > 1 && !procs.has(pid) && depth < MAX_DEPTH; depth++) {
      const p = await readProcLinux(pid);
      if (!p) break;
      procs.set(pid, p);
      pid = p.ppid;
    }
  }
  return { peers, procs };
}

// --- macOS ---------------------------------------------------------------------------------------------------------

/**
 * `lsof -nP -iTCP:<port> -sTCP:ESTABLISHED -Fpn`: every connection to the service's port, both ends. Returns the
 * client port → the pids holding that client end (`127.0.0.1:52345->127.0.0.1:5270`; the service's own lines, with
 * its port first, are skipped).
 */
export function parseLsof(out: string, servicePort: number): Map<number, number[]> {
  const map = new Map<number, number[]>();
  let pid = 0;
  for (const line of out.split('\n')) {
    if (line.startsWith('p')) pid = Number(line.slice(1)) || 0;
    else if (line.startsWith('n') && pid) {
      const m = /^n(.*):(\d+)->(.*):(\d+)$/.exec(line.trim());
      if (!m || Number(m[4]) !== servicePort) continue;
      const port = Number(m[2]);
      const list = map.get(port) ?? [];
      if (!list.includes(pid)) list.push(pid);
      map.set(port, list);
    }
  }
  return map;
}

/** `ps -axwwwE -o pid=,ppid=,command=`: every process of this user with its environment after the command. */
export function parsePsAll(out: string): Map<number, ProcInfo> {
  const map = new Map<number, ProcInfo>();
  for (const line of out.split('\n')) {
    const m = /^\s*(\d+)\s+(\d+)\s(.*)$/.exec(line);
    if (!m) continue;
    const cmd = m[3].trim();
    const task = /(?:^|\s)TASKDESK_TASK=(\S+)/.exec(cmd)?.[1] ?? null;
    map.set(Number(m[1]), { pid: Number(m[1]), ppid: Number(m[2]), task, cmd });
  }
  return map;
}

const run = (file: string, args: string[], timeout = 5000) =>
  new Promise<string>((resolve, reject) => {
    execFile(file, args, { timeout, maxBuffer: 64 * 1024 * 1024, env: { PATH: '/usr/sbin:/usr/bin:/sbin:/bin', LANG: 'C' } }, (err, stdout) => {
      // lsof exits 1 when it finds nothing: that is an answer, not an error.
      if (err && !stdout) reject(err);
      else resolve(stdout);
    });
  });

type MacSnap = { at: number; ports: Map<number, number[]>; procs: Map<number, ProcInfo> };
let macSnap: Promise<MacSnap> | null = null;

/** One lsof and one ps for every connection that waits now: the app opens several connections at once. */
function macSnapshot(servicePort: number, notBefore: number): Promise<MacSnap> {
  const cur = macSnap;
  if (cur) {
    return cur.then((s) => (s.at >= notBefore ? s : freshMac(servicePort))).catch(() => freshMac(servicePort));
  }
  return freshMac(servicePort);
}
function freshMac(servicePort: number): Promise<MacSnap> {
  const at = Date.now();
  const p = (async () => {
    const [lsof, ps] = await Promise.all([run('/usr/sbin/lsof', ['-nP', '-w', '-b', `-iTCP:${servicePort}`, '-sTCP:ESTABLISHED', '-Fpn']), run('/bin/ps', ['-axwwwE', '-o', 'pid=,ppid=,command='])]);
    return { at, ports: parseLsof(lsof, servicePort), procs: parsePsAll(ps) };
  })();
  macSnap = p;
  // Kept only for a burst: an old one must not answer for a new connection (a reused port, another process).
  setTimeout(() => {
    if (macSnap === p) macSnap = null;
  }, 500).unref();
  return p;
}

async function lookupMac(remotePort: number, localPort: number, since: number) {
  let snap = await macSnapshot(localPort, since);
  if (!snap.ports.has(remotePort)) snap = await freshMac(localPort);
  return { peers: snap.ports.get(remotePort) ?? [], procs: snap.procs };
}

// --- per connection --------------------------------------------------------------------------------------------------

const known = new WeakMap<net.Socket, Promise<Caller>>();
const born = new WeakMap<net.Socket, number>();
/** Call on each new TCP connection of the API's listener: a lookup must not use a snapshot older than the connection. */
export const noteConnection = (sock: net.Socket) => void born.set(sock, Date.now());

/**
 * Who holds the other end of this connection. One lookup per connection (keep-alive reuses it); a failed lookup is
 * not kept, so the next request tries again. `platform`: tests only.
 */
export function callerOf(sock: net.Socket, rules: () => Rules, platform: NodeJS.Platform = process.platform): Promise<Caller> {
  const had = known.get(sock);
  if (had) return had;
  const p = (async (): Promise<Caller> => {
    const { remoteAddress, remotePort, localAddress, localPort } = sock;
    if (!remoteAddress || !remotePort || !localAddress || !localPort) return { kind: 'agent', task: null, why: 'the connection has no address', pid: null };
    const found =
      platform === 'linux'
        ? await lookupLinux(remoteAddress, remotePort, localAddress, localPort)
        : platform === 'darwin'
          ? await lookupMac(remotePort, localPort, born.get(sock) ?? 0)
          : null;
    // The service runs on macOS and Linux only; anywhere else the old rule (no lookup there).
    if (!found) return { kind: 'person', pid: 0 };
    return classify(found.peers, found.procs, rules());
  })();
  const safe = p.catch((e): Caller => {
    known.delete(sock);
    return { kind: 'agent', task: null, why: `the lookup failed (${(e as Error).message})`, pid: null };
  });
  known.set(sock, safe);
  return safe;
}

/** Linux: the cgroup of this process (to find what it started even after a double fork), when systemd started it. */
export async function ownCgroup(): Promise<string | null> {
  if (process.platform !== 'linux' || process.ppid !== 1) return null; // a test instance shares its starter's cgroup
  const cg = cgroupOf(await fsp.readFile('/proc/self/cgroup', 'utf8').catch(() => ''));
  return cg && cg.endsWith('.service') ? cg : null;
}
