import { spawnSync } from 'node:child_process';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('./install-codex.sh', import.meta.url));

for (const [platform, arch, npmTarget, triple, group] of [
  ['Linux', 'x86_64', 'linux-x64', 'x86_64-unknown-linux-musl', 'root'],
  ['Linux', 'aarch64', 'linux-arm64', 'aarch64-unknown-linux-musl', 'root'],
  ['Darwin', 'x86_64', 'darwin-x64', 'x86_64-apple-darwin', 'wheel'],
  ['Darwin', 'arm64', 'darwin-arm64', 'aarch64-apple-darwin', 'wheel'],
]) {
  test(`Codex uses the SDK's ${npmTarget} dependency and keeps its companion files`, {
    skip: process.platform !== (platform === 'Darwin' ? 'darwin' : 'linux'),
  }, () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-install-codex-'));
    const write = (relative, contents, mode) => {
      const target = path.join(dir, relative);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, contents, { mode });
      return target;
    };
    try {
      const sdk = 'node_modules/@openai/codex-sdk';
      const codex = `${sdk}/node_modules/@openai/codex`;
      const native = `${codex}/node_modules/@openai/codex-${npmTarget}`;
      write(`${sdk}/package.json`, JSON.stringify({ exports: { '.': { import: './index.js' } } }));
      write(`${sdk}/index.js`, '');
      write(`${codex}/package.json`, '{}');
      write(`${native}/package.json`, '{}');
      write(`${native}/vendor/${triple}/bin/codex`, '#!/bin/sh\necho "codex 1.0.0"\n', 0o755);
      write(`${native}/vendor/${triple}/codex-resources/fixture`, 'companion\n');

      write('bin/uname', `#!/bin/sh\ncase "$1" in -s) echo ${platform} ;; -m) echo ${arch} ;; *) exit 1 ;; esac\n`, 0o755);
      write('bin/install', `#!/bin/sh\n[ "$6" = -g ] && [ "$7" = ${group} ] && mkdir -p "$8"\n`, 0o755);
      write('bin/chown', `#!/bin/sh\n[ "$1" = -R ] && [ "$2" = root:${group} ]\n`, 0o755);
      write('bin/stat', '#!/bin/sh\necho 0\n', 0o755);

      const destination = path.join(dir, 'codex');
      const env = {
        ...process.env,
        PATH: `${path.join(dir, 'bin')}:${process.env.PATH}`,
        CODEX_DEST: destination,
        CODEX_LIB: path.join(dir, 'installed'),
      };
      const run = () => spawnSync('/bin/bash', [script, dir], { env, encoding: 'utf8' });
      const first = run();
      assert.equal(first.status, 0, first.stderr);
      assert.equal(first.stdout.trim(), 'Codex CLI codex 1.0.0 installed');
      const binary = fs.readlinkSync(destination);
      const installed = path.dirname(path.dirname(binary));
      assert.equal(fs.readFileSync(path.join(installed, 'codex-resources/fixture'), 'utf8'), 'companion\n');
      const same = run();
      assert.equal(same.status, 0, same.stderr);
      assert.equal(same.stdout.trim(), 'Codex CLI codex 1.0.0');
      assert.equal(fs.readlinkSync(destination), binary);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
}
