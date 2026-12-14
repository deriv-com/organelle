/**
 * API key material. Secret shown once; store hash + prefix only.
 *
 * Security: Uses scrypt (a memory-hard KDF) instead of plain SHA-256 to
 * ensure that brute-forcing a leaked hash database is computationally
 * expensive. API keys are high-entropy (192 bits of randomness) so the
 * primary risk is offline attacks against a stolen hash database.
 *
 * Hash format (v2, scrypt):  "v2:<hex-salt>:<hex-hash>"
 * Legacy format (v1, sha256): plain 64-char hex string (read-only support)
 */

import {
  createHash,
  randomBytes,
  scryptSync,
  timingSafeEqual,
} from "node:crypto";

const KEY_PREFIX_LEN = 12; // "org_" + 8 chars of material
const SECRET_BYTES = 24;

// scrypt parameters — chosen for interactive API-key verification latency
// N=2^14 (16384), r=8, p=1 → ~16 MB RAM, ~10 ms on modern hardware
const SCRYPT_N = 16384;
const SCRYPT_R = 8;
const SCRYPT_P = 1;
const SCRYPT_KEY_LEN = 32; // 256-bit output
const SCRYPT_SALT_BYTES = 16;

export type GeneratedApiKey = {
  secret: string;
  keyPrefix: string;
  keyHash: string;
};

/**
 * Hash an API key secret using scrypt (memory-hard KDF).
 * Returns a versioned string: "v2:<hex-salt>:<hex-derived-key>"
 */
export function hashApiKeySecret(secret: string): string {
  const salt = randomBytes(SCRYPT_SALT_BYTES);
  const derived = scryptSync(secret, salt, SCRYPT_KEY_LEN, {
    N: SCRYPT_N,
    r: SCRYPT_R,
    p: SCRYPT_P,
  });
  return `v2:${salt.toString("hex")}:${derived.toString("hex")}`;
}

/**
 * Verify a presented secret against a stored hash.
 * Supports both v2 (scrypt) and v1 (sha256, legacy read-only) formats
 * so that existing rows continue to work until they are re-issued.
 */
export function secretsMatch(presented: string, storedHash: string): boolean {
  try {
    if (storedHash.startsWith("v2:")) {
      // Current format: scrypt
      const parts = storedHash.split(":");
      if (parts.length !== 3) return false;
      const salt = Buffer.from(parts[1]!, "hex");
      const expected = Buffer.from(parts[2]!, "hex");
      if (salt.length !== SCRYPT_SALT_BYTES) return false;
      if (expected.length !== SCRYPT_KEY_LEN) return false;
      const derived = scryptSync(presented, salt, SCRYPT_KEY_LEN, {
        N: SCRYPT_N,
        r: SCRYPT_R,
        p: SCRYPT_P,
      });
      return timingSafeEqual(derived, expected);
    } else {
      // Legacy format: plain SHA-256 hex (v1) — accept but do not generate
      const presentedHash = createHash("sha256")
        .update(presented, "utf8")
        .digest("hex");
      const a = Buffer.from(presentedHash, "hex");
      const b = Buffer.from(storedHash, "hex");
      if (a.length !== b.length) return false;
      return timingSafeEqual(a, b);
    }
  } catch {
    return false;
  }
}

export function keyPrefixFromSecret(secret: string): string {
  return secret.slice(0, KEY_PREFIX_LEN);
}

export function generateApiKey(): GeneratedApiKey {
  const material = randomBytes(SECRET_BYTES).toString("base64url");
  const secret = `org_${material}`;
  return {
    secret,
    keyPrefix: keyPrefixFromSecret(secret),
    keyHash: hashApiKeySecret(secret),
  };
}

export function parseBearerToken(authorization: string | null): string | null {
  if (!authorization) return null;
  const match = /^Bearer\s+(\S+)$/i.exec(authorization.trim());
  if (!match) return null;
  const token = match[1]!;
  if (!token.startsWith("org_")) return null;
  return token;
}