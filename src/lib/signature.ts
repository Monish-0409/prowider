import { createHash, createHmac, timingSafeEqual } from "node:crypto";

export const SIGNATURE_HEADER = "x-prowider-signature";
const TOLERANCE_SECONDS = 300;

const hmac = (secret: string, value: string) => createHmac("sha256", secret).update(value).digest("hex");

/** Compares in constant time. Hashing first makes both sides the same length. */
export function safeEqual(a: string, b: string): boolean {
  const digest = (value: string) => createHash("sha256").update(value).digest();
  return timingSafeEqual(digest(a), digest(b));
}

/** Header format: `t=<unix seconds>,v1=<hex HMAC-SHA256 of "<t>.<raw body>">`. */
export function signWebhook(rawBody: string, secret: string, timestamp = Math.floor(Date.now() / 1000)): string {
  return `t=${timestamp},v1=${hmac(secret, `${timestamp}.${rawBody}`)}`;
}

export type SignatureCheck = { valid: true } | { valid: false; reason: string };

export function verifyWebhook(
  rawBody: string, header: string | null, secret: string, now = Math.floor(Date.now() / 1000),
): SignatureCheck {
  if (!header) return { valid: false, reason: "Signature header is missing" };
  const match = /^t=(\d{1,12}),v1=([0-9a-f]{64})$/.exec(header);
  if (!match) return { valid: false, reason: "Signature header is malformed" };
  const [, timestamp = "", signature = ""] = match;
  if (!safeEqual(signature, hmac(secret, `${timestamp}.${rawBody}`))) {
    return { valid: false, reason: "Signature does not match" };
  }
  if (Math.abs(now - Number(timestamp)) > TOLERANCE_SECONDS) {
    return { valid: false, reason: "Signature is older than 5 minutes" };
  }
  return { valid: true };
}

/** Signed, expiring token for the /test-tools session cookie. */
export function createSessionToken(secret: string, expiresAt: number): string {
  return `${expiresAt}.${hmac(secret, `test-tools.${expiresAt}`)}`;
}

export function isSessionTokenValid(token: string | undefined, secret: string, now = Date.now()): boolean {
  const [expiresAt = "", signature = ""] = (token ?? "").split(".");
  if (!/^\d+$/.test(expiresAt)) return false;
  return safeEqual(signature, hmac(secret, `test-tools.${expiresAt}`)) && Number(expiresAt) > now;
}
