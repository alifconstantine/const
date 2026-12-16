import type { AuthUserProfile } from "./auth-state";

export const DEFAULT_CONST_CONVEX_URL = "https://earnest-hawk-132.convex.cloud";

export function isSafeAvatarUrl(raw: unknown): raw is string {
  if (typeof raw !== "string") return false;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 2048) return false;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === "https:" && Boolean(parsed.hostname);
  } catch {
    return false;
  }
}

export function resolveConvexEndpoint(): string {
  const override = process.env.CONST_CONVEX_URL?.trim();
  if (override) {
    try {
      const parsed = new URL(override);
      if (parsed.protocol === "https:") {
        return `${parsed.origin}`;
      }
    } catch {
      // Fall back to canonical production endpoint
    }
  }
  return DEFAULT_CONST_CONVEX_URL;
}

function readOptionalString(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

export async function fetchConstCurrentUser(
  token: string,
  fetchImpl: typeof fetch = fetch,
  convexUrl: string = resolveConvexEndpoint()
): Promise<AuthUserProfile | null> {
  const cleanToken = token.trim();
  if (!cleanToken) return null;

  try {
    const response = await fetchImpl(`${convexUrl.replace(/\/+$/, "")}/api/query`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${cleanToken}`,
      },
      body: JSON.stringify({
        path: "auth/queries:currentUser",
        args: {},
        format: "json",
      }),
      signal: AbortSignal.timeout(8000),
    });

    if (!response.ok) {
      return null;
    }

    const payload = (await response.json()) as {
      status?: unknown;
      value?: unknown;
    } | null;

    if (!payload || typeof payload !== "object") {
      return null;
    }

    if (payload.status === "error") {
      return null;
    }

    const rawUser =
      "value" in payload ? payload.value : payload;

    if (!rawUser || typeof rawUser !== "object") {
      return null;
    }

    const record = rawUser as Record<string, unknown>;
    const email = readOptionalString(record.email);
    const rawName = readOptionalString(record.name);
    const image = isSafeAvatarUrl(record.image) ? record.image.trim() : null;

    if (!rawName && !email && !image) {
      return null;
    }

    return {
      name: rawName ?? (email ? email.split("@")[0] || "Const Account" : "Const Account"),
      email,
      image,
    };
  } catch {
    return null;
  }
}
