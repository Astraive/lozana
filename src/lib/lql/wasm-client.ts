import rawCatalog from "../../../vendor/lql-wasm/language-catalog.json";
import wasmUrl from "../../../vendor/lql-wasm/lql_bg.wasm?url";

export type LqlAritySpec =
  | { kind: "exact"; count: number }
  | { kind: "range"; min: number; max: number }
  | { kind: "at_least"; min: number };

export type LqlReturnTypeSpec =
  | { kind: "fixed"; value_type: string }
  | { kind: "arg"; index: number };

export interface LqlFunctionCatalogEntry {
  name: string;
  arity: LqlAritySpec;
  returns: LqlReturnTypeSpec;
  description: string;
}

export interface LqlLanguageCatalog {
  contract_version: string;
  keywords: string[];
  aggregates: string[];
  operators: string[];
  comparison_operators: string[];
  duration_units: string[];
  functions: LqlFunctionCatalogEntry[];
  fields: string[];
}

export interface LqlSpan {
  start: number;
  end: number;
}

export interface LqlDiagnosticLabel {
  span: LqlSpan;
  message: string;
}

export interface LqlDiagnostic {
  code: string;
  severity: "error" | "warning" | "info";
  message: string;
  primary_span: LqlSpan | null;
  labels?: LqlDiagnosticLabel[];
}

interface LqlWasmExports {
  default: (moduleOrPath?: { module_or_path: string | URL | BufferSource | WebAssembly.Module }) => Promise<unknown>;
  validate: (input: string) => string;
  known_fields: () => string;
  language_catalog: () => string;
}

/** Build-time generated catalog from the Rust `lql` crate. Always available synchronously. */
export const LQL_CATALOG: LqlLanguageCatalog = rawCatalog as LqlLanguageCatalog;

let wasmExports: LqlWasmExports | null = null;
let initPromise: Promise<boolean> | null = null;
let wasmFailed = false;
let cachedKnownFields: string[] | null = null;

/**
 * Lazily and asynchronously initialize the LQL WASM module.
 * Never throws: if initialization fails (e.g. blocked by CSP or offline),
 * returns `false` so callers degrade gracefully to build-time metadata.
 */
export function initLqlWasm(loader?: () => Promise<LqlWasmExports>): Promise<boolean> {
  if (wasmExports) return Promise.resolve(true);
  if (wasmFailed) return Promise.resolve(false);
  if (initPromise) return initPromise;

  initPromise = (async () => {
    try {
      const mod: LqlWasmExports = loader
        ? await loader()
        : ((await import("../../../vendor/lql-wasm/lql.js")) as unknown as LqlWasmExports);
      await mod.default({ module_or_path: wasmUrl });
      wasmExports = mod;
      try {
        const parsed = JSON.parse(mod.known_fields());
        if (Array.isArray(parsed) && parsed.every((item) => typeof item === "string")) {
          cachedKnownFields = parsed;
        }
      } catch {
        // Keep build-time fallback fields if parsing fails.
      }
      return true;
    } catch {
      wasmFailed = true;
      wasmExports = null;
      return false;
    }
  })();

  return initPromise;
}

export function isLqlWasmReady(): boolean {
  return wasmExports !== null;
}

/**
 * Returns canonical field names from WASM `known_fields()` once initialized,
 * falling back to the build-time generated catalog fields.
 */
export function getKnownFields(): string[] {
  return cachedKnownFields ?? LQL_CATALOG.fields;
}

function parseDiagnosticsPayload(raw: unknown): LqlDiagnostic[] {
  const text = typeof raw === "string" ? raw : raw instanceof Error ? raw.message : String(raw);
  try {
    const parsed = JSON.parse(text);
    if (Array.isArray(parsed)) {
      return parsed.filter(
        (item): item is LqlDiagnostic =>
          item !== null &&
          typeof item === "object" &&
          typeof (item as LqlDiagnostic).message === "string"
      );
    }
    if (parsed && typeof parsed === "object" && Array.isArray((parsed as { diagnostics?: unknown }).diagnostics)) {
      return (parsed as { diagnostics: LqlDiagnostic[] }).diagnostics;
    }
  } catch {
    // Non-JSON diagnostic string; wrap as a single document-level error.
  }
  return [
    {
      code: "LQL000",
      severity: "error",
      message: text,
      primary_span: null,
    },
  ];
}

/**
 * Validate an LQL query using the client-side WASM compiler.
 * Returns `[]` for valid queries, an array of structured diagnostics for invalid queries,
 * or `null` if the WASM module is unavailable (graceful degradation).
 */
export async function validateLqlQuery(query: string): Promise<LqlDiagnostic[] | null> {
  const ready = await initLqlWasm();
  if (!ready || !wasmExports) return null;

  try {
    wasmExports.validate(query);
    return [];
  } catch (err) {
    return parseDiagnosticsPayload(err);
  }
}

/** Reset internal WASM state (for unit tests only). */
export function __resetLqlWasmForTests(): void {
  wasmExports = null;
  initPromise = null;
  wasmFailed = false;
  cachedKnownFields = null;
}
