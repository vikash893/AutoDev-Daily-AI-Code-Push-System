import assert from "node:assert/strict";
import { test } from "node:test";
import { redactSecrets } from "../src/utils/redact-secrets.js";

test("log redaction masks credential forms without hiding ordinary text", () => {
  const message = "request Bearer abc.def token=ghp_abcdefghijklmnopqrstuvwxyz123456";
  const redacted = redactSecrets(message);
  assert.equal(redacted.includes("abc.def"), false);
  assert.equal(redacted.includes("ghp_abcdefghijklmnopqrstuvwxyz123456"), false);
  assert.match(redacted, /request \[REDACTED\] token=\[REDACTED\]/);
});
