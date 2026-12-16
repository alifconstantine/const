import crypto from "node:crypto";

export interface AuthUserProfile {
  name: string;
  email: string | null;
  image: string | null;
}

/**
 * Constant-time state nonce verification. Callbacks without an active nonce,
 * including replays or mismatched lengths, never authenticate.
 */
export function matchesAuthState(
  expected: string | null,
  received: string | null | undefined,
): boolean {
  if (!expected || typeof received !== "string" || received.length === 0) {
    return false;
  }
  const expectedBuf = Buffer.from(expected, "utf8");
  const receivedBuf = Buffer.from(received, "utf8");
  if (expectedBuf.length !== receivedBuf.length) {
    return false;
  }
  return crypto.timingSafeEqual(expectedBuf, receivedBuf);
}

/**
 * Validates that an authentication token adheres to safe character sets and lengths.
 */
export function isValidAuthToken(token: unknown): token is string {
  if (typeof token !== "string") return false;
  const trimmed = token.trim().replace(/\/+$/, "");
  if (trimmed.length < 10 || trimmed.length > 8192) return false;
  return /^[A-Za-z0-9_\-.+=|~]+$/.test(trimmed);
}

function readHttpsImageUrl(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 2048) return null;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === "https:" && Boolean(parsed.hostname) ? trimmed : null;
  } catch {
    return null;
  }
}

/**
 * Safely decodes non-sensitive display claims (name, email, picture) from a JWT payload
 * without verifying or exposing the raw token. Falls back gracefully for opaque tokens.
 */
export function parseJwtDisplayProfile(token: string): AuthUserProfile {
  const fallback: AuthUserProfile = { name: "Const Account", email: null, image: null };
  try {
    const parts = token.split(".");
    if (parts.length !== 3 || !parts[1]) {
      return fallback;
    }
    const base64 = parts[1].replace(/-/g, "+").replace(/_/g, "/");
    const padded = base64.padEnd(Math.ceil(base64.length / 4) * 4, "=");
    const payload = JSON.parse(Buffer.from(padded, "base64").toString("utf8")) as Record<
      string,
      unknown
    >;

    const rawName =
      typeof payload.name === "string" && payload.name.trim()
        ? payload.name.trim()
        : typeof payload.given_name === "string" && payload.given_name.trim()
          ? payload.given_name.trim()
          : null;
    const rawEmail =
      typeof payload.email === "string" && payload.email.trim()
        ? payload.email.trim()
        : null;
    const rawImage =
      readHttpsImageUrl(payload.picture) ?? readHttpsImageUrl(payload.image);

    return {
      name: rawName ?? (rawEmail ? rawEmail.split("@")[0] || "Const Account" : "Const Account"),
      email: rawEmail,
      image: rawImage,
    };
  } catch {
    return fallback;
  }
}

export function formatTokenHint(token: string): string {
  const trimmed = token.trim();
  if (trimmed.length <= 8) return "••••••••";
  return `${trimmed.slice(0, 4)}••••${trimmed.slice(-4)}`;
}
