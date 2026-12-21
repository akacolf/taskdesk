import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

test('a shared server reads UTF-8 launch output even when one character spans chunks', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-devlaunch-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  process.env.TASKDESK_DATA = path.join(dir, 'data');
  process.env.TASKDESK_PEOPLE_HOME = path.join(dir, 'home');
  process.env.TASKDESK_RUNAS_SUDO = path.join(dir, 'sudo');
  process.env.TASKDESK_RUNAS_WRAPPER = path.join(dir, 'taskdesk-as');
  fs.mkdirSync(process.env.TASKDESK_DATA);
  fs.mkdirSync(path.join(process.env.TASKDESK_PEOPLE_HOME, 'td-sam'), { recursive: true });
  fs.writeFileSync(path.join(process.env.TASKDESK_DATA, 'people.json'), JSON.stringify({ people: [
    { id: 'sam', name: 'Sam', logins: ['sam@example.com'], linuxUser: 'td-sam', admin: true, git: { name: 'Sam', email: 'sam@example.com' }, gateway: { port: 1 }, accountOrder: [], allowAgentWake: 'notify' },
  ] }));
  fs.writeFileSync(process.env.TASKDESK_RUNAS_SUDO, '#!/bin/bash\nshift\nexec "$@"\n', { mode: 0o755 });
  const output = Buffer.from('\n@@taskdesk-launch-root /projects/café\n{"configurations":[{"name":"café","runtimeExecutable":"node","cwd":"site-é"}]}\n');
  const split = output.indexOf(0xc3) + 1;
  const child = [
    'const bytes = Buffer.from(' + JSON.stringify([...output]) + ');',
    'process.stdout.write(bytes.subarray(0, ' + split + '));',
    'setTimeout(() => process.stdout.write(bytes.subarray(' + split + ')), 300);', // allow: the test child puts the second byte in a later pipe read
  ].join('\n');
  fs.writeFileSync(process.env.TASKDESK_RUNAS_WRAPPER, '#!' + process.execPath + '\n// valid_dev_unit\n' + child, { mode: 0o755 });

  const { readLaunch } = await import('./devservers.ts');
  const task = { id: 'launch', owner: 'sam', cwd: dir } as Parameters<typeof readLaunch>[0];
  const launch = await readLaunch(task);
  assert.equal(launch?.root, '/projects/café');
  assert.deepEqual(launch?.configs.map(({ name, cwd }) => ({ name, cwd })), [{ name: 'café', cwd: 'site-é' }]);
});
