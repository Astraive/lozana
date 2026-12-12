export class ApiError extends Error {
  status: number;
  body: string;

  constructor(message: string, status: number, body: string) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.body = body;
  }
}

export interface LqlDiagnostic {
  code?: string;
  severity?: string;
  message: string;
  primary_span?: unknown;
  labels?: unknown[];
}

export class LqlQueryError extends Error {
  status: number;
  diagnostics: LqlDiagnostic[];

  constructor(message: string, status: number, diagnostics: LqlDiagnostic[] = []) {
    super(message);
    this.name = "LqlQueryError";
    this.status = status;
    this.diagnostics = diagnostics;
  }
}

export function isAbortError(error: unknown): boolean {
  if (error == null || typeof error !== "object") return false;
  const name = (error as { name?: unknown }).name;
  return name === "AbortError" || name === "CancelledError";
}
