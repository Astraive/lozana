import { lqlStringLiteral } from "./query-contract";

/**
 * Build the LQL query used by the "Query Events in Explore" action on the
 * errors page. Event-derived values (`service`, `errorType`, `errorCode`)
 * must be emitted as properly escaped LQL string literals rather than
 * interpolated raw.
 */
export function buildErrorExploreQuery(
  service: string,
  errorType?: string,
  errorCode?: string,
): string {
  const predicates: string[] = [
    `service = ${lqlStringLiteral(service)}`,
    '(level = "error" or level = "fatal")',
  ];
  const trimmedType = errorType?.trim();
  if (trimmedType) {
    predicates.push(`error.type = ${lqlStringLiteral(trimmedType)}`);
  }
  const trimmedCode = errorCode?.trim();
  if (trimmedCode) {
    predicates.push(`error.code = ${lqlStringLiteral(trimmedCode)}`);
  }
  return `from events | where ${predicates.join(" and ")} | sort timestamp desc | limit 50`;
}
