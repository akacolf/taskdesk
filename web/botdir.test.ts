import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chosenLine } from './botdir.ts';

test('chosenLine: empty object or omitted argument returns empty string', () => {
  assert.equal(chosenLine(), '');
  assert.equal(chosenLine({}), '');
});

test('chosenLine: whitespace-only name, company and team are dropped', () => {
  assert.equal(chosenLine({ name: '   ', company: '\t ', unit: '  \n ' }), '');
  assert.equal(chosenLine({ name: '  Inbox Triage  ' }), 'I already set: name "Inbox Triage". Use these exactly; draft only the rest.');
});

test('chosenLine: level 0 and budget 0 are kept', () => {
  assert.equal(
    chosenLine({ level: 0 }),
    'I already set: level 0 (watch and tell). Use these exactly; draft only the rest.',
  );
  assert.equal(
    chosenLine({ budget: 0 }),
    'I already set: $0 a month for company spend. Use these exactly; draft only the rest.',
  );
});

test('chosenLine: joins all fields in canonical order', () => {
  assert.equal(
    chosenLine({
      unit: ' Platform ',
      company: ' Acme ',
      budget: 25,
      level: 2,
      wake: 'every morning at 8',
      face: '🤖',
      name: ' Release Guard ',
    }),
    'I already set: name "Release Guard", face 🤖, wakes up every morning at 8, level 2 (merge on green), $25 a month for company spend, company "Acme", team "Platform". Use these exactly; draft only the rest.',
  );
});
