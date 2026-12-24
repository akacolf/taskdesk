import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FORBID_ATTR, FORBID_TAGS, keptClasses, keptInput } from './mdclean.ts';

test('a message keeps a code block\'s language and the chat\'s own chips, no other class name', () => {
  assert.equal(keptClasses('language-bash'), 'language-bash');
  assert.equal(keptClasses('language-c++'), 'language-c++');
  assert.equal(keptClasses('img-ref pick-ref'), 'img-ref pick-ref');
  assert.equal(keptClasses('pick-ico'), 'pick-ico');
  // The app's own class names: an overlay over the whole window, a dialog, the sidebar.
  for (const c of ['lightbox', 'modal', 'side', 'chat-foot', 'md', 'language-', 'img-ref-x']) assert.equal(keptClasses(c), '', c);
  assert.equal(keptClasses('  lightbox   language-sh\tside '), 'language-sh');
  assert.equal(keptClasses(''), '');
});

test('of the form controls only a task list\'s check box stays', () => {
  assert.equal(keptInput('checkbox'), true);
  assert.equal(keptInput('CHECKBOX'), true);
  for (const t of ['password', 'text', 'submit', 'image', 'hidden', '', null]) assert.equal(keptInput(t), false, String(t));
});

test('styles and forms are on the lists md.tsx hands to the sanitizer', () => {
  for (const a of ['style', 'overflow', 'transform', 'role']) assert.ok(FORBID_ATTR.includes(a), a);
  for (const tag of ['style', 'form', 'button', 'textarea', 'select', 'dialog']) assert.ok(FORBID_TAGS.includes(tag), tag);
});
