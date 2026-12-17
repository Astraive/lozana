import { lqlStringLiteral } from "./query-contract";

export interface ErrorExploreQueryOptions {
  errorType?: string;
  errorCode?: string;
}

/**
 * Build the LQL query used by the "Query Events in Explore" action on the
 * errors page. Event-derived values (service, error.type, error.code) are
 * emitted as properly escaped LQL string literals rather than interpolated raw.
 */
export function buildErrorExploreQuery(
  service: string,
  options: ErrorExploreQueryOptions = {},
): string {
  const predicates = [
    `service = ${lqlStringLiteral(service)}`,
    `(level = "error" or level = "fatal")`,
  ];

  const errorType = options.errorType?.trim();
  if (errorType) {
    predicates.push(`error.type = ${lqlStringLiteral(errorType)}`);
  }

  const errorCode = options.errorCode?.trim();
  if (errorCode) {
    predicates.push(`error.code = ${lqlStringLiteral(errorCode)}`);
  }

  return `from events | where ${predicates.join(" and ")} | sort timestamp desc | limit 50`;
}
