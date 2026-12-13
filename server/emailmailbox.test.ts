// Regression test for setMailbox() (server/email.ts): socket errors on ImapFlow after connect() (e.g. during
// logout()) must not emit an unhandled 'error' event and crash the process.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-email-mailbox-'));
process.env.TASKDESK_DATA = dir;
process.env.TASKDESK_EMAIL_PLAIN = '1';
process.env.TASKDESK_MOBILE = '0';

const { setMailbox, emailUnlink } = await import('./email.ts');

const servers: net.Server[] = [];
after(() => {
  emailUnlink(null);
  for (const s of servers) s.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

const listen = (s: net.Server) =>
  new Promise<number>((resolve) => {
    servers.push(s);
    s.listen(0, '127.0.0.1', () => resolve((s.address() as net.AddressInfo).port));
  });

function startFakeImap(onLogout: (sock: net.Socket) => void) {
  return listen(
    net.createServer((sock) => {
      sock.on('error', () => {});
      sock.write('* OK [CAPABILITY IMAP4rev1 AUTH=PLAIN] Mock IMAP ready\r\n');
      let buf = '';
      sock.on('data', (chunk) => {
        buf += chunk.toString('utf8');
        let idx: number;
        while ((idx = buf.indexOf('\r\n')) >= 0) {
          const line = buf.slice(0, idx);
          buf = buf.slice(idx + 2);
          const space = line.indexOf(' ');
          if (space < 0) continue;
          const tag = line.slice(0, space);
          const cmd = line.slice(space + 1).toUpperCase();
          if (cmd.startsWith('CAPABILITY')) {
            sock.write(`* CAPABILITY IMAP4rev1 AUTH=PLAIN\r\n${tag} OK CAPABILITY completed\r\n`);
          } else if (cmd.startsWith('LOGIN ') || cmd.startsWith('AUTHENTICATE ')) {
            sock.write(`${tag} OK [CAPABILITY IMAP4rev1] Logged in\r\n`);
          } else if (cmd.startsWith('ID ')) {
            sock.write(`* ID NIL\r\n${tag} OK ID completed\r\n`);
          } else if (cmd.startsWith('LOGOUT')) {
            onLogout(sock);
            return;
          } else {
            sock.write(`${tag} OK ${cmd.split(' ')[0]} completed\r\n`);
          }
        }
      });
    }),
  );
}

test('setMailbox handles ImapFlow socket reset during logout without crashing', async () => {
  const imapPort = await startFakeImap((sock) => {
    // Abruptly reset the TCP socket after connect() succeeded, triggering ImapFlow's post-connect emitError().
    sock.resetAndDestroy();
  });

  // Closed port for SMTP: we only want to exercise the IMAP check + finally logout() cleanly without starting IDLE.
  const dead = net.createServer();
  const smtpPort = await listen(dead);
  dead.close();

  await assert.rejects(
    () =>
      setMailbox(null, {
        address: 'agent@example.com',
        password: 'abcd-efgh-ijkl-mnop',
        imapHost: '127.0.0.1',
        imapPort,
        smtpHost: '127.0.0.1',
        smtpPort,
      }),
    /SMTP server/,
  );
});
