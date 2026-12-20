import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('./install-acp-agent.sh', import.meta.url));

test('the ACP installer uses the host pin and preserves the current version on a bad checksum', {
  skip: !['darwin', 'linux'].includes(process.platform),
}, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-install-acp-'));
  try {
    const scripts = path.join(dir, 'scripts');
    const deploy = path.join(dir, 'deploy');
    const destination = path.join(dir, 'installed');
    fs.mkdirSync(scripts);
    fs.mkdirSync(deploy);
    const installer = path.join(scripts, 'install-acp-agent.sh');
    fs.copyFileSync(script, installer);

    const command = path.join(dir, 'fixture-agent');
    fs.writeFileSync(command, '#!/bin/sh\necho ready\n', { mode: 0o755 });
    const archive = path.join(dir, 'agent.tar.gz');
    const tar = spawnSync('tar', ['-czf', archive, '-C', dir, 'fixture-agent'], { encoding: 'utf8' });
    assert.equal(tar.status, 0, tar.stderr);
    const checksum = createHash('sha256').update(fs.readFileSync(archive)).digest('hex');
    const target = `${process.platform}-aarch64`;
    const url = `https://example.com/${target}.tar.gz`;
    const pin = {
      checked: '2026-12-12',
      agents: {
        fixture: {
          version: '1.0.0',
          published: '2026-12-01',
          cmd: 'fixture-agent',
          binary: { [target]: { archive: url, sha256: checksum } },
          settings: { 'system-defaults.json': { autoupdate: false } },
        },
      },
    };
    const pinFile = path.join(deploy, 'acp-agents.json');
    fs.writeFileSync(pinFile, JSON.stringify(pin));
    fs.writeFileSync(path.join(dir, 'uname'), '#!/bin/sh\ncase "$1" in -m) echo arm64 ;; *) exec /usr/bin/uname "$@" ;; esac\n', { mode: 0o755 });
    fs.writeFileSync(path.join(dir, 'curl'), [
      '#!/bin/sh',
      'while [ "$1" != "$FIXTURE_URL" ]; do [ "$#" -gt 0 ] || exit 1; shift; done',
      'shift',
      '[ "$1" = -o ] || exit 1',
      'cp "$FIXTURE_ARCHIVE" "$2"',
    ].join('\n'), { mode: 0o755 });
    const env = {
      ...process.env,
      PATH: `${dir}:${process.env.PATH}`,
      ACP_AGENTS_DEST: destination,
      ACP_AGENTS_NOW: '2026-12-20',
      FIXTURE_URL: url,
      FIXTURE_ARCHIVE: archive,
    };
    const run = () => spawnSync('/bin/bash', [installer, 'fixture'], { env, encoding: 'utf8' });
    const first = run();
    assert.equal(first.status, 0, first.stderr);
    const current = path.join(destination, 'fixture');
    const link = fs.readlinkSync(current);
    assert.equal(fs.readFileSync(path.join(current, 'system-defaults.json'), 'utf8'), '{"autoupdate":false}\n');
    const same = run();
    assert.equal(same.status, 0, same.stderr);
    assert.equal(fs.readlinkSync(current), link);

    pin.agents.fixture.version = '1.0.1';
    pin.agents.fixture.binary[target].sha256 = '0'.repeat(64);
    fs.writeFileSync(pinFile, JSON.stringify(pin));
    const bad = run();
    assert.notEqual(bad.status, 0);
    assert.match(bad.stderr, /checksum|match/i);
    assert.equal(fs.readlinkSync(current), link);

    pin.agents.fixture.binary[target].sha256 = checksum;
    fs.writeFileSync(pinFile, JSON.stringify(pin));
    const updated = run();
    assert.equal(updated.status, 0, updated.stderr);
    assert.notEqual(fs.readlinkSync(current), link);
    assert.equal(fs.readFileSync(path.join(current, '.version'), 'utf8'), '1.0.1\n');
    assert.ok(fs.existsSync(path.join(destination, link, 'fixture-agent')));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
