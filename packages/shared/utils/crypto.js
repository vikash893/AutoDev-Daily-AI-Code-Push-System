import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createHmac,
  randomBytes,
  timingSafeEqual,
} from "node:crypto";

function deriveKey(rawSecret) {
  if (!rawSecret || String(rawSecret).length < 12) {
    throw new Error(
      "ENCRYPTION_KEY or JWT_SECRET (min 12 chars) is required for credential encryption",
    );
  }
  return createHash("sha256").update(String(rawSecret)).digest();
}

export function encryptSecret(plaintext, rawSecret) {
  if (!plaintext) return null;
  const key = deriveKey(rawSecret);
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const encrypted = Buffer.concat([
    cipher.update(String(plaintext), "utf8"),
    cipher.final(),
  ]);
  const authTag = cipher.getAuthTag();
  return `v1:${iv.toString("base64")}:${authTag.toString("base64")}:${encrypted.toString("base64")}`;
}

export function decryptSecret(payload, rawSecret) {
  if (!payload) return null;
  const parts = String(payload).split(":");
  if (parts.length !== 4 || parts[0] !== "v1") {
    throw new Error("Invalid encrypted credential format");
  }
  const [, ivB64, tagB64, dataB64] = parts;
  const key = deriveKey(rawSecret);
  const decipher = createDecipheriv(
    "aes-256-gcm",
    key,
    Buffer.from(ivB64, "base64"),
  );
  decipher.setAuthTag(Buffer.from(tagB64, "base64"));
  const decrypted = Buffer.concat([
    decipher.update(Buffer.from(dataB64, "base64")),
    decipher.final(),
  ]);
  return decrypted.toString("utf8");
}

export function maskSecret(secret) {
  if (!secret) return "";
  const value = String(secret).trim();
  if (value.length <= 8) return "••••••••";
  return `${value.slice(0, 4)}••••${value.slice(-4)}`;
}

export function sha256Hex(content) {
  return createHash("sha256").update(String(content ?? ""), "utf8").digest("hex");
}

export function createSignedState(data, rawSecret, ttlMs = 10 * 60 * 1000) {
  const payload = {
    ...data,
    nonce: randomBytes(16).toString("hex"),
    exp: Date.now() + ttlMs,
  };
  const encoded = Buffer.from(JSON.stringify(payload), "utf8").toString(
    "base64url",
  );
  const signature = createHmac("sha256", deriveKey(rawSecret))
    .update(encoded)
    .digest("base64url");
  return `${encoded}.${signature}`;
}

export function verifySignedState(token, rawSecret) {
  if (!token || typeof token !== "string" || !token.includes(".")) {
    throw new Error("Invalid OAuth state parameter");
  }
  const [encoded, signature] = token.split(".");
  const expected = createHmac("sha256", deriveKey(rawSecret))
    .update(encoded)
    .digest("base64url");
  const sigBuf = Buffer.from(signature);
  const expBuf = Buffer.from(expected);
  if (sigBuf.length !== expBuf.length || !timingSafeEqual(sigBuf, expBuf)) {
    throw new Error("OAuth state signature mismatch");
  }
  const payload = JSON.parse(Buffer.from(encoded, "base64url").toString("utf8"));
  if (!payload.exp || Date.now() > payload.exp) {
    throw new Error("OAuth state has expired");
  }
  return payload;
}