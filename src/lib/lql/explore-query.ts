import { lqlStringLiteral } from "./query-contract";

export interface ErrorExploreQueryOptions {
  errorType?: string;
  errorCode?: string;
}

/**
 * Build the LQL query used by the "Query Events in Explore" action on the
 * errors page. Event-derived values (`service`, `errorType`, `errorCode`)
 * must be emitted as properly escaped LQL string literals rather than
 * interpolated raw.
 */
export function buildErrorExploreQuery(
  service: string,
  errorTypeOrOptions?: string | ErrorExploreQueryOptions,
  errorCodeArg?: string,
): string {
  const predicates: string[] = [
    `service = ${lqlStringLiteral(service)}`,
    '(level = "error" or level = "fatal")',
  ];
  const rawType =
    typeof errorTypeOrOptions === "object" && errorTypeOrOptions !== null
      ? errorTypeOrOptions.errorType
      : errorTypeOrOptions;
  const rawCode =
    typeof errorTypeOrOptions === "object" && errorTypeOrOptions !== null
      ? errorTypeOrOptions.errorCode
      : errorCodeArg;

  const trimmedType = rawType?.trim();
  if (trimmedType) {
    predicates.push(`error.type = ${lqlStringLiteral(trimmedType)}`);
  }
  const trimmedCode = rawCode?.trim();
  if (trimmedCode) {
    predicates.push(`error.code = ${lqlStringLiteral(trimmedCode)}`);
  }
  return `from events | where ${predicates.join(" and ")} | sort timestamp desc | limit 50`;
}
