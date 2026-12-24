// web/qr.ts (drawn by web/QrCode.tsx): every QR code is an SVG, black on white, with the standard quiet zone and error correction L, so the
// codes the phone scans stay small (fewer, bigger modules) and sharp at any size.
import test from 'node:test';
import assert from 'node:assert/strict';
import QRCode from 'qrcode';
import { QR_ECC, QR_MARGIN, qrSvgUrl } from './qr.ts';

const PAIR = 'taskdesk://pair?host=100.64.0.1&port=7778&token=' + 'x'.repeat(43);
const JOIN = 'taskdesk://join?' + new URLSearchParams({ control: 'https://mesh.example.com', target: 'http://100.64.0.1:7778', key: '0'.repeat(48) });

test('qrSvgUrl: an SVG image, black on white, quiet zone of 4 modules', async () => {
  const url = await qrSvgUrl(PAIR);
  assert.match(url, /^data:image\/svg\+xml;charset=utf-8,/);
  const svg = decodeURIComponent(url.slice(url.indexOf(',') + 1));
  const size = QRCode.create(PAIR, { errorCorrectionLevel: QR_ECC }).modules.size;
  assert.equal(QR_MARGIN, 4);
  assert.match(svg, new RegExp(`viewBox="0 0 ${size + 8} ${size + 8}"`));
  assert.match(svg, /fill="#ffffff"/);
  assert.match(svg, /stroke="#000000"/);
  assert.match(svg, /shape-rendering="crispEdges"/);
});

test('error correction L: the pairing link and the network invite need fewer modules than with M', () => {
  const side = (t: string, e: 'L' | 'M') => QRCode.create(t, { errorCorrectionLevel: e }).modules.size;
  assert.equal(QR_ECC, 'L');
  assert.ok(side(PAIR, 'L') < side(PAIR, 'M'));
  assert.ok(side(JOIN, 'L') < side(JOIN, 'M'));
});
