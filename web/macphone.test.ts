import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const css = readFileSync(new URL("./css/mac-phone.css", import.meta.url), "utf8");

test("Mac app narrower than 700 px reserves --mac-buttons on every phone top bar", () => {
  assert.match(css, /@media\s*\(max-width:\s*700px\)/);
  const bars = [
    ".chat-head",
    ".phone-new-head",
    ".preview-head",
    ".page-top",
    ".is-top",
    ".ib-head",
    ".ib-thread-head",
    ".ib-nosession-head",
  ];
  for (const bar of bars) {
    assert.ok(
      css.includes(`.electron.mac-app .app.phone ${bar}`),
      `missing narrow Mac app inset for ${bar}`,
    );
  }
  assert.match(css, /padding-left:\s*var\(--mac-buttons\)/);
});

test("Mac app narrow list page keeps .side-top visible for the traffic lights and keeps controls clickable", () => {
  assert.match(css, /\.electron\.mac-app \.app\.phone \.side-top\s*\{[^}]*display:\s*flex/);
  assert.match(css, /\.electron\.mac-app \.app\.phone \.phone-new-head\s*>\s*\*/);
  assert.match(css, /\.electron\.mac-app \.app\.phone \.is-top\s*>\s*\*/);
  assert.match(css, /-webkit-app-region:\s*no-drag/);
});
