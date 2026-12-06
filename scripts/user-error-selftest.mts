import assert from "node:assert/strict";
const { userError, errorMessage, USER_ERROR_PREFIX } = await import("../lib/user-error.ts");

const e = userError("That shop link is taken. Try another.");
assert.equal((e as { digest?: string }).digest, `${USER_ERROR_PREFIX}That shop link is taken. Try another.`);
// What production delivers to the browser: generic text, digest intact.
const masked = Object.assign(new Error("An error occurred in the Server Components render. The specific message is omitted…"), { digest: (e as { digest?: string }).digest });
assert.equal(errorMessage(masked, "x"), "That shop link is taken. Try another.");
// A real hidden server failure falls back to the friendly default, never the generic text.
assert.equal(errorMessage(Object.assign(new Error("An error occurred in the Server Components render."), { digest: "2397927387" }), "Could not save."), "Could not save.");
// Development / plain errors still show their message.
assert.equal(errorMessage(new Error("Invalid code"), "x"), "Invalid code");
assert.equal(errorMessage(null), "Something went wrong. Please try again.");
console.log("user-error selftest: 5 checks passed");
