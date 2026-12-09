import assert from "node:assert/strict";
import { test } from "node:test";
import { decryptToken, encryptToken } from "../src/utils/tokens.js";

test("GitHub token encryption round-trips with AES-256-GCM", () => {
  process.env.GITHUB_TOKEN_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString("base64");
  const encrypted = encryptToken("github-token-secret");
  assert.notEqual(encrypted, "github-token-secret");
  assert.equal(decryptToken(encrypted), "github-token-secret");
});

test("GitHub token encryption rejects tampered ciphertext", () => {
  process.env.GITHUB_TOKEN_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString("base64");
  const [iv, tag, ciphertext] = encryptToken("github-token-secret").split(".");
  const replacement = `${ciphertext[0] === "A" ? "B" : "A"}${ciphertext.slice(1)}`;
  assert.throws(() => decryptToken(`${iv}.${tag}.${replacement}`));
});
