const DUMMY_ORIGIN = "https://lozana.invalid";

function hasControlChars(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) return true;
  }
  return false;
}

/**
 * Validates that a redirect target from router state is a safe internal app
 * path (same-origin, relative, non-`/settings`) to prevent open redirects and
 * `/settings` redirect loops.
 */
export function getSafeRedirectTarget(rawFrom: unknown): string | null {
  if (typeof rawFrom !== "string") return null;
  if (rawFrom.length === 0 || hasControlChars(rawFrom)) return null;
  if (!rawFrom.startsWith("/") || rawFrom.startsWith("//") || rawFrom.startsWith("/\\")) {
    return null;
  }

  const pathPortion = rawFrom.split(/[?#]/, 1)[0] ?? "";
  if (pathPortion.includes("\\")) return null;

  let parsed: URL;
  try {
    parsed = new URL(rawFrom, DUMMY_ORIGIN);
  } catch {
    return null;
  }

  if (parsed.origin !== DUMMY_ORIGIN) return null;
  if (!parsed.pathname.startsWith("/")) return null;
  if (parsed.pathname === "/settings" || parsed.pathname.startsWith("/settings/")) {
    return null;
  }

  return `${parsed.pathname}${parsed.search}${parsed.hash}`;
}

export function extractRedirectFrom(locationState: unknown): string | null {
  if (typeof locationState !== "object" || locationState === null || !("from" in locationState)) {
    return null;
  }
  return getSafeRedirectTarget((locationState as { from?: unknown }).from);
}
