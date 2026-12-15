import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { pathTo, RealInput, toScreen } from './realinput.ts';
import { chromeBin, withChrome } from './testchrome.ts';

test('page points map to the screen through the window frame', () => {
  assert.deepEqual(toScreen([10, 10, 0, 87, 1, 1], 400, 240), { x: 410, y: 337 });
  assert.deepEqual(toScreen([20, 20, 8, 87, 1, 1], 100, 50), { x: 124, y: 157 });
});

test('no 1:1 mapping (phone Fit, zoom, pixel ratio): DevTools instead', () => {
  assert.equal(toScreen([0, 0, 900, 87, 1, 1], 10, 10), null); // emulated narrow viewport
  assert.equal(toScreen([0, 0, 0, 87, 2, 1], 10, 10), null);
  assert.equal(toScreen([0, 0, 0, 87, 1, 1.5], 10, 10), null);
  assert.equal(toScreen([0, 0, 0, 87, 1, 1], Number.NaN, 10), null);
});

test('the pointer travels to the target and ends on it', () => {
  const p = pathTo({ x: 500, y: 300 }, { x: 100, y: 100 });
  assert.deepEqual(p.at(-1), { x: 500, y: 300 });
  assert.ok(p.length >= 3);
  assert.ok(p[0].x > 100 && p[0].x < 500);
});

const have = (b: string) => (process.env.PATH ?? '').split(':').some((d) => d && fs.existsSync(path.join(d, b)));

test('two agents click two tabs at once: each click is a real one on its own tab', { skip: !(have('Xvfb') && have('xdotool') && chromeBin) && 'needs Xvfb, xdotool and Chrome' }, async () => {
  // Xvfb picks a free display itself (-displayfd): never one another test or service uses.
  const xvfb = spawn('Xvfb', ['-displayfd', '3', '-screen', '0', '2560x1600x24', '-nolisten', 'tcp'], { stdio: ['ignore', 'ignore', 'ignore', 'pipe'] });
  const display = await new Promise<string>((resolve, reject) => {
    let buf = '';
    (xvfb.stdio[3] as NodeJS.ReadableStream).on('data', (d: Buffer) => {
      buf += d.toString();
      const n = /(\d+)\s*$/.exec(buf.trim());
      if (buf.includes('\n') && n) resolve(`:${n[1]}`);
    });
    setTimeout(() => reject(new Error('Xvfb did not start')), 10_000);
  });
  try {
    await withChrome(['--window-size=1280,800', '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding'], async ({ mux }) => {
      const real = new RealInput(display, () => mux);
      mux.realInput = real.handle;
      // Agents open only http(s) pages and about:blank (cdpmux.ts webUrl): the test page is written into a blank tab.
      const page = (n: number) => `<title>T${n}</title><script>window.log=[];document.addEventListener('click',e=>log.push([e.isTrusted,e.clientX,e.clientY,e.screenX,e.screenY]))</script>`;
      const agent = async (n: number) => {
        const { cdp } = await mux.caller('agent');
        const { targetId } = await cdp.call<{ targetId: string }>('Target.createTarget', { url: 'about:blank' });
        const { sessionId } = await cdp.call<{ sessionId: string }>('Target.attachToTarget', { targetId, flatten: true });
        await cdp.call('Runtime.evaluate', { expression: `document.open();document.write(${JSON.stringify(page(n))});document.close()` }, sessionId);
        await new Promise((r) => setTimeout(r, 800));
        for (let k = 0; k < 2; k++) {
          const x = 200 + n * 50 + k * 10;
          const t0 = Date.now();
          await cdp.call('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y: 150, button: 'none' }, sessionId);
          await cdp.call('Input.dispatchMouseEvent', { type: 'mousePressed', x, y: 150, button: 'left', clickCount: 1 }, sessionId);
          await cdp.call('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y: 150, button: 'left', clickCount: 1 }, sessionId);
          // Never a DevTools wait for a frame of a tab in the background (it never comes), never an xdotool hang.
          // Generous: the other agent's click may hold the pointer meanwhile, and a busy CI machine takes seconds.
          assert.ok(Date.now() - t0 < 10_000, `tab ${n}: click took ${Date.now() - t0} ms`);
        }
        await new Promise((r) => setTimeout(r, 300));
        const r = await cdp.call<{ result: { value: string } }>('Runtime.evaluate', { expression: 'JSON.stringify(log)', returnByValue: true }, sessionId);
        return JSON.parse(r.result.value) as [boolean, number, number, number, number][];
      };
      const [a, b] = await Promise.all([agent(1), agent(2)]);
      // Every press went as real X11 input (a DevTools fallback would not count).
      assert.equal(real.realPresses, 4);
      for (const [n, log] of [[1, a], [2, b]] as const) {
        assert.equal(log.length, 2, `tab ${n}: two clicks, got ${JSON.stringify(log)}`);
        for (const [trusted, cx, cy, sx, sy] of log) {
          assert.equal(trusted, true);
          assert.equal(cy, 150);
          assert.ok(cx >= 200 + n * 50 && cx <= 210 + n * 50, `tab ${n}: x ${cx}`);
          // A real click: the screen point includes the window's toolbar, unlike a DevTools click (screen = page).
          assert.ok(sy > cy, `tab ${n}: screenY ${sy} > clientY ${cy}`);
          assert.ok(sx >= cx);
        }
      }
    }, { headless: false, env: { ...process.env, DISPLAY: display } });
  } finally {
    xvfb.kill('SIGKILL');
  }
});
