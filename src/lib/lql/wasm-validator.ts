import type { LqlDiagnostic, LqlDiagnosticLabel, LqlSpan } from "@/lib/api/events";

interface RawLqlWasmModule {
  default: (moduleOrPath?: string | URL | Request | Response | BufferSource) => Promise<unknown>;
  validate: (input: string) => string;
}

export interface LqlWasmValidator {
  validate(query: string): LqlDiagnostic[];
}

type WasmModuleLoader = () => Promise<RawLqlWasmModule>;

let validatorPromise: Promise<LqlWasmValidator | null> | null = null;
let overrideValidator: LqlWasmValidator | null | undefined = undefined;

function toSpan(raw: unknown): LqlSpan | null {
  if (
    typeof raw === "object" &&
    raw !== null &&
    typeof (raw as LqlSpan).start === "number" &&
    Number.isFinite((raw as LqlSpan).start) &&
    typeof (raw as LqlSpan).end === "number" &&
    Number.isFinite((raw as LqlSpan).end)
  ) {
    return {
      start: (raw as LqlSpan).start,
      end: (raw as LqlSpan).end,
    };
  }
  return null;
}

function toLabels(raw: unknown): LqlDiagnosticLabel[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const labels: LqlDiagnosticLabel[] = [];
  for (const item of raw) {
    if (typeof item !== "object" || item === null) continue;
    const span = toSpan((item as { span?: unknown }).span);
    const message = (item as { message?: unknown }).message;
    if (span && typeof message === "string") {
      labels.push({ span, message });
    }
  }
  return labels.length > 0 ? labels : undefined;
}

/**
 * Parse the error payload thrown by `lql`'s `wasm::validate` export into
 * structured `LqlDiagnostic` entries.
 */
export function parseWasmDiagnostics(rawError: unknown): LqlDiagnostic[] {
  const payload =
    typeof rawError === "string"
      ? rawError
      : rawError instanceof Error
        ? rawError.message
        : String(rawError ?? "");

  if (!payload.trim()) return [];

  try {
    const parsed: unknown = JSON.parse(payload);
    if (Array.isArray(parsed)) {
      const diagnostics: LqlDiagnostic[] = [];
      for (const item of parsed) {
        if (typeof item !== "object" || item === null) continue;
        const record = item as Record<string, unknown>;
        if (typeof record.message !== "string") continue;
        diagnostics.push({
          code: typeof record.code === "string" ? record.code : undefined,
          severity: typeof record.severity === "string" ? record.severity : "error",
          message: record.message,
          primary_span: toSpan(record.primary_span),
          labels: toLabels(record.labels),
        });
      }
      if (diagnostics.length > 0) return diagnostics;
    }
  } catch {
    // Non-JSON error string fallback
  }

  return [
    {
      severity: "error",
      message: payload,
      primary_span: null,
    },
  ];
}

function defaultWasmUrl(): string {
  const base = (import.meta.env?.BASE_URL ?? "/").replace(/\/?$/, "/");
  const path = `${base}wasm/lql.js`;
  if (typeof window !== "undefined" && window.location?.origin) {
    return new URL(path, window.location.origin).href;
  }
  return path;
}

const defaultModuleLoader: WasmModuleLoader = async () => {
  const url = defaultWasmUrl();
  return (await import(/* @vite-ignore */ url)) as RawLqlWasmModule;
};

/**
 * Lazily load and initialize the `lql` WASM validator module.
 *
 * Returns `null` if the WASM module fails to load or initialize so callers
 * can gracefully fall back to server-side diagnostic markers.
 */
export function loadLqlWasmValidator(
  loader: WasmModuleLoader = defaultModuleLoader
): Promise<LqlWasmValidator | null> {
  if (overrideValidator !== undefined) {
    return Promise.resolve(overrideValidator);
  }

  if (loader !== defaultModuleLoader) {
    return initValidator(loader);
  }

  if (!validatorPromise) {
    validatorPromise = initValidator(defaultModuleLoader);
  }
  return validatorPromise;
}

async function initValidator(
  loader: WasmModuleLoader
): Promise<LqlWasmValidator | null> {
  if (typeof WebAssembly === "undefined") {
    return null;
  }
  try {
    const mod = await loader();
    if (typeof mod?.default !== "function" || typeof mod?.validate !== "function") {
      return null;
    }
    await mod.default();
    return {
      validate(query: string): LqlDiagnostic[] {
        if (!query.trim()) return [];
        try {
          mod.validate(query);
          return [];
        } catch (error) {
          return parseWasmDiagnostics(error);
        }
      },
    };
  } catch {
    return null;
  }
}

/**
 * Validate an LQL query client-side using the `lql` WASM module.
 *
 * Returns `null` when WASM is unavailable, `[]` when the query is empty or
 * valid, or the structured `LqlDiagnostic[]` array when validation fails.
 */
export async function validateLqlWithWasm(
  query: string
): Promise<LqlDiagnostic[] | null> {
  const validator = await loadLqlWasmValidator();
  if (!validator) return null;
  if (!query.trim()) return [];
  return validator.validate(query);
}

/** Test-only hook to inject or reset the WASM validator without network I/O. */
export function setLqlWasmValidatorForTests(
  validator: LqlWasmValidator | null | undefined
): void {
  overrideValidator = validator;
  validatorPromise = null;
}
