// What markup inside Markdown text may not bring along (md.tsx). A person's message, an agent's reply, a card and a
// Markdown file are all drawn by the same component, and some of that text comes from outside: a webhook delivery (a
// pull request's body), a teammate's message, a cloned repository's README. Markup in it must stay inside its message.
// DOMPurify's own list keeps `style`, `class`, <style> and <form>: enough to lay a link over the whole window
// (`position: fixed`, or one of the app's own class names such as `lightbox`), to hide the sidebar and the reply box,
// or to post what a person types to another site.

/** Elements that are dropped; their text stays. */
export const FORBID_TAGS = ['style', 'form', 'button', 'textarea', 'select', 'dialog'];

/** Attributes that are dropped on every element. `overflow` and `transform` let an <svg> draw over the whole window
 *  (overflow="visible" with a large shape, transform="scale(80)"), `role="dialog"` turns a card's keys off (Stack.tsx). */
export const FORBID_ATTR = ['style', 'overflow', 'transform', 'role'];

/** The chat's own chips, which Chat.tsx writes into a message's text (`withRefChips`): an image and a picked element. */
const CHIPS = new Set(['img-ref', 'pick-ref', 'pick-ico']);

/** The class names markup in a message keeps: a code block's language (`language-bash`, written by marked and read by
 *  shellblock.ts) and the chat's own chips. Every other class name is the app's and stays the app's. */
export function keptClasses(value: string): string {
  return value
    .split(/\s+/)
    .filter((c) => /^language-\S+$/.test(c) || CHIPS.has(c))
    .join(' ');
}

/** The one form control a message keeps: the check box of a task list (`- [ ]`). */
export const keptInput = (type: string | null) => type?.toLowerCase() === 'checkbox';
