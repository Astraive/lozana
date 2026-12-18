import { flattenEventAttrs, MAX_DISCOVERED_ATTR_KEYS } from "@/components/explorer/FacetSidebar";

/**
 * Discover unique `attrs.*` keys from event rows using `flattenEventAttrs`.
 * Returns a sorted list of valid LQL attribute identifiers.
 */
export function discoverCustomAttributes(
  events: readonly Record<string, unknown>[],
  maxKeys = MAX_DISCOVERED_ATTR_KEYS,
): string[] {
  if (!events.length) return [];
  const discoveredKeys = new Set<string>();
  for (const row of events) {
    if (!row || typeof row !== "object") continue;
    const attrs = (row as Record<string, unknown>).attrs;
    if (attrs && typeof attrs === "object") {
      flattenEventAttrs(attrs, { maxKeys, discoveredKeys });
      if (discoveredKeys.size >= maxKeys) break;
    }
  }
  return Array.from(discoveredKeys).sort((a, b) => a.localeCompare(b));
}
