import { test } from "node:test";
import assert from "node:assert/strict";
import type { SpeechModelRow } from "./api.ts";
import { browserLanguages, downloadPercent, filterModels, formatSize, languageName, meanError, modelLanguages, shownRole, sortModels, waitOf } from "./speech.ts";

const row = (id: string, o: Partial<SpeechModelRow> = {}): SpeechModelRow =>
  ({
    id,
    name: id,
    description: "",
    size: 100e6,
    languages: ["en"],
    state: "downloadable",
    active: false,
    benchmark: { accuracy: { en: { grade: "A", errorPercent: 5 } }, secondsPer30s: { cpu: 2, accelerated: 0.5 } },
    ...o,
  }) as SpeechModelRow;

test("meanError: the mean over the languages, null when one is not measured", () => {
  const m = row("a", { benchmark: { accuracy: { en: { grade: "A", errorPercent: 4 }, de: { grade: "B", errorPercent: 8 } }, secondsPer30s: { accelerated: 1 } } });
  assert.equal(meanError(m, ["en", "de"]), 6);
  assert.equal(meanError(m, ["fr"]), null);
  assert.equal(meanError(m, []), null);
});

test("waitOf: the tier's seconds, cpu by default", () => {
  assert.equal(waitOf(row("a"), "accelerated"), 0.5);
  assert.equal(waitOf(row("a"), undefined), 2);
  assert.equal(waitOf(row("a", { benchmark: undefined }), "cpu"), null);
});

test("filterModels: languages, search words, downloaded only; the model in use always stays", () => {
  const models = [row("parakeet", { languages: ["en", "de"], state: "installed" }), row("moonshine"), row("whisper", { languages: ["de"], active: true })];
  assert.deepEqual(filterModels(models, { q: "", languages: ["de"], downloadedOnly: false }).map((m) => m.id), ["parakeet", "whisper"]);
  assert.deepEqual(filterModels(models, { q: "moon", languages: [], downloadedOnly: false }).map((m) => m.id), ["moonshine", "whisper"]);
  assert.deepEqual(filterModels(models, { q: "", languages: [], downloadedOnly: true }).map((m) => m.id), ["parakeet", "whisper"]);
});

test("sortModels: in use first, then roles, then the chosen order", () => {
  const a = row("a", { size: 300e6, role: "accurate", benchmark: { accuracy: { en: { grade: "A", errorPercent: 2 } }, secondsPer30s: { cpu: 9, accelerated: 3 } } });
  const b = row("b", { size: 100e6, role: "recommended" });
  const c = row("c", { size: 200e6, active: true, benchmark: { accuracy: { en: { grade: "C", errorPercent: 20 } }, secondsPer30s: { cpu: 1, accelerated: 0.1 } } });
  assert.deepEqual(sortModels([a, b, c], "recommended", ["en"], "cpu").map((m) => m.id), ["c", "b", "a"]);
  assert.deepEqual(sortModels([a, b, c], "accurate", ["en"], "cpu").map((m) => m.id), ["c", "a", "b"]);
  assert.deepEqual(sortModels([a, b], "fastest", ["en"], "cpu").map((m) => m.id), ["b", "a"]);
  assert.deepEqual(sortModels([a, b], "smallest", ["en"], "cpu").map((m) => m.id), ["b", "a"]);
});

test("formatSize, downloadPercent", () => {
  assert.equal(formatSize(731e6), "731 MB");
  assert.equal(formatSize(2.43e9), "2.4 GB");
  assert.equal(formatSize(10), "1 MB");
  assert.equal(downloadPercent(50, 100), 50);
  assert.equal(downloadPercent(100, 100), 99);
});

test("modelLanguages: the person's own first, the rest sorted", () => {
  assert.deepEqual(modelLanguages([row("a", { languages: ["fr", "en"] }), row("b", { languages: ["de"] })], ["de", "xx"]), ["de", "en", "fr"]);
});

test("browserLanguages: base codes, no duplicates, at most four", () => {
  assert.deepEqual(browserLanguages(["de-DE", "de", "en-US", "fr", "es", "it"]), ["de", "en", "fr", "es"]);
  assert.deepEqual(browserLanguages(["*"]), []);
});

test("languageName: a name, else the code", () => {
  assert.equal(languageName("de", "en"), "German");
  assert.equal(languageName("!!", "en"), "!!");
});

test("speechLanguageChoices: common and model languages, without the picked ones", async () => {
  const { speechLanguageChoices } = await import("./speech.ts");
  const out = speechLanguageChoices([{ languages: ["de", "yue"] }], ["de"]);
  assert.ok(out.includes("en") && out.includes("yue") && !out.includes("de"));
});

test("shownRole: where Apple Speech runs, no local model is Recommended; other roles stay", () => {
  assert.equal(shownRole("recommended", true), null);
  assert.equal(shownRole("faster", true), "faster");
  assert.equal(shownRole("accurate", true), "accurate");
  assert.equal(shownRole("recommended", false), "recommended");
  assert.equal(shownRole(undefined, false), null);
});
