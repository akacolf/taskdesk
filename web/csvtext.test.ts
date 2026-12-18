import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { csvText } from "./csvtext.ts";

// The same cases the iPhone's CsvTextTests and Android's CsvTextTest run.
const cases = JSON.parse(fs.readFileSync(new URL("./csvtext.cases.json", import.meta.url), "utf8"));

for (const c of cases.decode)
  test(`csvText: ${c.name}`, () => {
    assert.equal(csvText(Uint8Array.from(Buffer.from(c.hex, "hex"))), c.text);
  });
