#!/usr/bin/env -S node --no-warnings
// Codex on another place (an SSH machine, the person's computer). @openai/codex-sdk starts its CLI itself (no spawn
// hook), so runner.ts gives it this file as `codexPathOverride`: it hands the SDK's argv, stdin, stdout, stderr and the
// exit code to the service over the turn's own socket (codexbroker.ts, TASKDESK_CODEX_LAUNCH with its token), and the
// service runs the real CLI on that place (places.ts remoteAgent, macchannel.ts spawnOnMac). A stop of this process
// closes the socket, which ends the CLI there. Frames are JSON lines: {i}/{end} in, {o}/{e}/{x} out (base64 bytes).
import net from 'node:net';

const sock = process.env.TASKDESK_CODEX_LAUNCH ?? '';
const token = process.env.TASKDESK_CODEX_LAUNCH_TOKEN ?? '';
if (!sock || !token) {
  process.stderr.write('codexlaunch: no broker socket (runner.ts starts this file for Codex on another place only)\n');
  process.exit(2);
}
const c = net.connect(sock);
const send = (m: unknown) => c.write(`${JSON.stringify(m)}\n`);
send({ token, argv: process.argv.slice(2) });
process.stdin.on('data', (d: Buffer) => send({ i: d.toString('base64') }));
process.stdin.on('end', () => send({ end: true }));
let code = 1;
let buf = '';
c.setEncoding('utf8');
c.on('data', (d: string) => {
  buf += d;
  let n: number;
  while ((n = buf.indexOf('\n')) >= 0) {
    const line = buf.slice(0, n);
    buf = buf.slice(n + 1);
    let m: { o?: string; e?: string; x?: number };
    try {
      m = JSON.parse(line);
    } catch {
      continue;
    }
    if (m.o) process.stdout.write(Buffer.from(m.o, 'base64'));
    else if (m.e) process.stderr.write(Buffer.from(m.e, 'base64'));
    else if (typeof m.x === 'number') code = m.x;
  }
});
c.on('close', () => process.stdout.write('', () => process.exit(code)));
c.on('error', (e) => {
  process.stderr.write(`codexlaunch: ${e.message}\n`);
  process.exit(1);
});
for (const s of ['SIGTERM', 'SIGINT'] as const)
  process.on(s, () => {
    c.destroy();
    process.exit(143);
  });
