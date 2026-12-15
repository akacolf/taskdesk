import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { PAIR_ALPHABET, displayAddress, formatCode, makeCode, normalizeCode, pairUrl, parseAddress } from "./paircode.ts";

const cases = JSON.parse(fs.readFileSync(new URL("./paircode.cases.json", import.meta.url), "utf8"));

for (const c of cases.codes) test(`normalizeCode ${JSON.stringify(c.in)}`, () => assert.equal(normalizeCode(c.in), c.out));
for (const c of cases.format) test(`formatCode ${c.in}`, () => assert.equal(formatCode(c.in), c.out));
for (const c of cases.display) test(`displayAddress ${c.host}:${c.port}`, () => assert.equal(displayAddress(c.host, c.port), c.out));
for (const c of cases.address) test(`parseAddress ${JSON.stringify(c.in)}`, () => assert.deepEqual(parseAddress(c.in), c.out));

test("makeCode: 12 signs of the alphabet, a shown code reads back to itself", () => {
  const code = makeCode((n) => Uint8Array.from({ length: n }, (_, i) => i * 37));
  assert.equal(code.length, 12);
  assert.ok([...code].every((c) => PAIR_ALPHABET.includes(c)));
  assert.equal(normalizeCode(formatCode(code)), code);
});

test("displayAddress and parseAddress go together", () => {
  for (const [host, port] of [["192.0.2.10.sslip.io", 8444], ["mesh.example.com", 9444]] as const)
    assert.deepEqual(parseAddress(displayAddress(host, port)), { host, port });
});

test("pairUrl", () => {
  assert.equal(pairUrl({ host: "192.0.2.10.sslip.io", port: 8444 }, "ABCDEFGHJKMN"), "https://192.0.2.10.sslip.io:8444/pair/ABCDEFGHJKMN");
  assert.equal(pairUrl({ host: "mesh.example.com", port: 443 }, "ABCDEFGHJKMN"), "https://mesh.example.com/pair/ABCDEFGHJKMN");
});
