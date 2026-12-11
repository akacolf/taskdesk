// Variants and helpers for the shadcn Field primitive (web/components/ui/field.tsx). Pure TS, so node --test can
// check them directly (web/ui/field.test.ts).
import { cva } from "class-variance-authority";

export type FieldOrientation = "vertical" | "horizontal";
export type FieldErrorInput = { message?: string } | string | null | undefined;

export const fieldVariants = cva("group/field flex w-full gap-1.5", {
  variants: {
    orientation: {
      vertical: "flex-col [&>*]:w-full",
      horizontal: "flex-row items-center [&>[data-slot=field-label]]:flex-auto [&>[data-slot=field-title]]:flex-auto",
    },
  },
  defaultVariants: { orientation: "vertical" },
});

/** Collect unique, non-empty error messages from a list of form errors (strings or `{ message }` objects). */
export function fieldErrorMessages(errors?: readonly FieldErrorInput[]): string[] {
  if (!errors?.length) return [];
  const out: string[] = [];
  for (const e of errors) {
    const msg = (typeof e === "string" ? e : e?.message)?.trim();
    if (msg && !out.includes(msg)) out.push(msg);
  }
  return out;
}
