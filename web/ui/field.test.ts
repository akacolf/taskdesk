import { test } from "node:test";
import assert from "node:assert/strict";
import { fieldErrorMessages, fieldVariants } from "./field.ts";

test("fieldVariants: vertical default and horizontal orientation", () => {
  const vertical = fieldVariants();
  assert.ok(vertical.includes("group/field"));
  assert.ok(vertical.includes("flex-col"));
  assert.equal(fieldVariants({ orientation: "vertical" }), vertical);

  const horizontal = fieldVariants({ orientation: "horizontal" });
  assert.ok(horizontal.includes("group/field"));
  assert.ok(horizontal.includes("flex-row"));
  assert.ok(horizontal.includes("items-center"));
});

test("fieldErrorMessages: extracts unique non-empty messages from strings and objects", () => {
  assert.deepEqual(fieldErrorMessages(), []);
  assert.deepEqual(fieldErrorMessages([]), []);
  assert.deepEqual(fieldErrorMessages([null, undefined, "", "   ", { message: "" }]), []);
  assert.deepEqual(fieldErrorMessages(["Required"]), ["Required"]);
  assert.deepEqual(
    fieldErrorMessages([{ message: "Invalid token" }, "Invalid token", { message: " Too short " }, undefined]),
    ["Invalid token", "Too short"],
  );
});
