// The service's end of codexlaunch.ts: one socket per Codex turn or call on another place. The launcher the SDK started
// sends `{token, argv}` first; the broker checks the token and starts the real CLI there through `start` (SSH or the
// computer channel), then passes stdin in and stdout, stderr and the exit code out. Closing either side ends the other.
// The socket is 0600 in a 0700 folder of the service (like mcpforward.ts); only this turn's token is accepted.
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import type { Readable, Writable } from 'node:stream';

/** What `start` returns: a process (a ChildProcess, a MacProc). */
export type BrokerChild = { stdin: Writable | null; stdout: Readable | null; stderr: Readable | null; kill: (s?: NodeJS.Signals) => unknown; once(ev: 'close', f: (code: number | null, signal: NodeJS.Signals | null) => void): unknown; once(ev: 'error', f: (e: Error) => void): unknown };

export type CodexBroker = { path: string; token: string; close: () => void };

const eq = (a: string, b: unknown) => typeof b === 'string' && a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

export async function openCodexBroker(dir: string, start: (argv: string[]) => BrokerChild): Promise<CodexBroker> {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  fs.chmodSync(dir, 0o700);
  const token = randomBytes(32).toString('base64url');
  const file = path.join(dir, `codex-${randomBytes(8).toString('hex')}.sock`);
  const children = new Set<BrokerChild>();
  const server = net.createServer((conn) => {
    conn.setEncoding('utf8');
    let buf = '';
    let child: BrokerChild | null = null;
    const out = (m: unknown) => {
      if (!conn.destroyed) conn.write(`${JSON.stringify(m)}\n`);
    };
    conn.on('data', (d: string) => {
      buf += d;
      let n: number;
      while ((n = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, n);
        buf = buf.slice(n + 1);
        let m: { token?: string; argv?: unknown; i?: string; end?: boolean };
        try {
          m = JSON.parse(line);
        } catch {
          return conn.destroy();
        }
        if (!child) {
          if (!eq(token, m.token) || !Array.isArray(m.argv) || !m.argv.every((a) => typeof a === 'string')) return conn.destroy();
          try {
            child = start(m.argv as string[]);
          } catch (e) {
            out({ e: Buffer.from(`${(e as Error).message}\n`).toString('base64') });
            out({ x: 1 });
            return conn.end();
          }
          const c = child;
          children.add(c);
          c.stdin?.on('error', () => {});
          c.stdout?.on('data', (b: Buffer | string) => out({ o: Buffer.from(b).toString('base64') }));
          c.stderr?.on('data', (b: Buffer | string) => out({ e: Buffer.from(b).toString('base64') }));
          c.once('error', (e) => out({ e: Buffer.from(`${e.message}\n`).toString('base64') }));
          // 'close': after its stdout and stderr ended, so no output comes after the exit code.
          c.once('close', (code, signal) => {
            children.delete(c);
            out({ x: code ?? (signal ? 143 : 1) });
            conn.end();
          });
        } else if (m.i) child.stdin?.write(Buffer.from(m.i, 'base64'));
        else if (m.end) child.stdin?.end();
      }
    });
    const stop = () => {
      if (child && children.has(child)) child.kill('SIGTERM');
    };
    conn.on('close', stop);
    conn.on('error', stop);
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(file, () => resolve());
  });
  fs.chmodSync(file, 0o600);
  return {
    path: file,
    token,
    close: () => {
      for (const c of children) c.kill('SIGTERM');
      server.close();
      fs.rmSync(file, { force: true });
    },
  };
}
