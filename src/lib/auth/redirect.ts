import { clearStoredValue, readStoredValue, writeStoredValue } from "@/lib/storage";

export const AUTH_REDIRECT_STORAGE_KEY = "loza-auth-redirect";

const SYNTHETIC_ORIGIN = "http://lozana.local";

function hasControlChar(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) return true;
  }
  return false;
}

/**
 * Validates and normalizes an internal post-authentication redirect target.
 * Rejects external origins, protocol-relative paths (`//...` or `/\...`),
 * control characters, and `/settings` itself to prevent open redirects or loops.
 */
export function sanitizeRedirectTarget(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed || hasControlChar(trimmed)) return null;
  if (!trimmed.startsWith("/") || trimmed.startsWith("//") || trimmed.startsWith("/\\")) {
    return null;
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed, SYNTHETIC_ORIGIN);
  } catch {
    return null;
  }

  if (parsed.origin !== SYNTHETIC_ORIGIN) return null;
  if (parsed.pathname === "/settings" || parsed.pathname.startsWith("/settings/")) {
    return null;
  }

  return `${parsed.pathname}${parsed.search}${parsed.hash}`;
}

export function buildRedirectTarget(location: {
  pathname: string;
  search?: string;
  hash?: string;
}): string | null {
  return sanitizeRedirectTarget(`${location.pathname}${location.search ?? ""}${location.hash ?? ""}`);
}

export function saveRedirectTarget(target: string | null | undefined): string | null {
  const sanitized = sanitizeRedirectTarget(target);
  if (!sanitized) {
    clearStoredValue(AUTH_REDIRECT_STORAGE_KEY, "session");
    return null;
  }
  writeStoredValue(AUTH_REDIRECT_STORAGE_KEY, sanitized, "session");
  return sanitized;
}

export function readRedirectTargetFromState(locationState: unknown): string | null {
  if (!locationState || typeof locationState !== "object" || !("from" in locationState)) {
    return null;
  }
  return sanitizeRedirectTarget((locationState as { from?: unknown }).from);
}

export function readRedirectTarget(locationState?: unknown): string | null {
  const fromState = readRedirectTargetFromState(locationState);
  if (fromState) return fromState;

  const stored = readStoredValue(AUTH_REDIRECT_STORAGE_KEY, "session");
  if (!stored) return null;

  const sanitized = sanitizeRedirectTarget(stored);
  if (!sanitized) {
    clearStoredValue(AUTH_REDIRECT_STORAGE_KEY, "session");
    return null;
  }
  return sanitized;
}

export function clearRedirectTarget(): void {
  clearStoredValue(AUTH_REDIRECT_STORAGE_KEY, "session");
}
