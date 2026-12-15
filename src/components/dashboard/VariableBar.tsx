import { useCallback, useEffect, useRef, useState } from "react";
import { useShallow } from "zustand/react/shallow";
import { useDashboardStore } from "@/stores/dashboard.store";
import { queryLqlEvents } from "@/lib/api/events";
import { Input } from "@/components/ui/input";
import { FormField } from "@/components/ui/form-field";
import { Select } from "@/components/ui/select";
import { AlertTriangle, Filter } from "lucide-react";
import type { DashboardVariable } from "@/types/dashboard";
import { resolveVariableValue } from "@/lib/dashboard/variable-value";
import {
  getVariableFallbackOptions,
  loadVariableOptions,
} from "@/lib/dashboard-variable-options";

const TEXTBOX_DEBOUNCE_MS = 250;

interface TextboxVariableInputProps {
  id?: string;
  ariaLabel: string;
  value: string;
  onCommit: (value: string) => void;
}

function TextboxVariableInput({ id, ariaLabel, value, onCommit }: TextboxVariableInputProps) {
  const [prevValue, setPrevValue] = useState(value);
  const [draft, setDraft] = useState(value);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastCommittedRef = useRef(value);
  const onCommitRef = useRef(onCommit);

  useEffect(() => {
    onCommitRef.current = onCommit;
  }, [onCommit]);

  const clearTimer = useCallback(() => {
    if (timerRef.current !== null) {
      globalThis.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  if (prevValue !== value) {
    setPrevValue(value);
    setDraft(value);
  }

  useEffect(() => {
    clearTimer();
    lastCommittedRef.current = value;
  }, [value, clearTimer]);

  useEffect(() => clearTimer, [clearTimer]);

  const commit = useCallback(
    (nextValue: string) => {
      clearTimer();
      if (nextValue === lastCommittedRef.current) return;
      lastCommittedRef.current = nextValue;
      onCommitRef.current(nextValue);
    },
    [clearTimer]
  );

  const handleChange = (nextValue: string) => {
    setDraft(nextValue);
    clearTimer();
    timerRef.current = globalThis.setTimeout(() => {
      timerRef.current = null;
      commit(nextValue);
    }, TEXTBOX_DEBOUNCE_MS);
  };

  return (
    <Input
      id={id}
      aria-label={ariaLabel}
      value={draft}
      onChange={(e) => handleChange(e.target.value)}
      onKeyDown={(e) => {
        if (e.key === "Enter") {
          commit(draft);
        }
      }}
      onBlur={() => commit(draft)}
      placeholder="value..."
      className="h-7 w-28 text-xs font-mono bg-background"
    />
  );
}

interface VariableBarProps {
  variables: DashboardVariable[];
}

export function VariableBar({ variables }: VariableBarProps) {
  const { variableValues, setVariableValue } = useDashboardStore(
    useShallow((s) => ({
      variableValues: s.variableValues,
      setVariableValue: s.setVariableValue,
    }))
  );
  const [dynamicOptions, setDynamicOptions] = useState<Record<string, string[]>>({});
  const [queryErrors, setQueryErrors] = useState<Record<string, string>>({});

  useEffect(
    () =>
      loadVariableOptions(
        variables,
        (query, signal) => queryLqlEvents(query, {}, 50, undefined, signal),
        (name, options, error) => {
          setDynamicOptions((prev) => ({ ...prev, [name]: options }));
          setQueryErrors((prev) => {
            if (error === undefined) {
              if (!(name in prev)) return prev;
              const next = { ...prev };
              delete next[name];
              return next;
            }
            return { ...prev, [name]: error };
          });
        }
      ),
    [variables]
  );

  if (!variables || variables.length === 0) return null;

  return (
    <div className="flex items-center gap-3 p-2 bg-card/70 border border-border/80 rounded-lg overflow-x-auto flex-wrap shadow-sm">
      <div className="flex items-center gap-1.5 text-xs font-semibold text-muted-foreground uppercase tracking-wider pl-1">
        <Filter className="h-3.5 w-3.5 text-primary" />
        <span>Variables:</span>
      </div>

      {variables.map((v) => {
        const currentValue = resolveVariableValue(v, variableValues);
        const rawOptions =
          v.type === "query"
            ? dynamicOptions[v.name] || getVariableFallbackOptions(v)
            : v.options || [];
        const options = Array.from(
          new Set(v.includeAll ? rawOptions.filter((opt) => opt !== "all") : rawOptions)
        );
        const queryError = v.type === "query" ? queryErrors[v.name] : undefined;
        const labelText = v.label || v.name;

        return (
          <FormField
            key={v.id || v.name}
            label={`${labelText}:`}
            inline
            className="flex items-center gap-1.5 text-xs"
            labelClassName="font-medium text-foreground/80"
          >
            {({ id }) => (
              <>
                {queryError && (
                  <span
                    role="alert"
                    title={`Failed to load options for "${v.name}": ${queryError}`}
                    className="inline-flex items-center gap-1 text-[10px] text-destructive"
                  >
                    <AlertTriangle className="h-3 w-3" aria-hidden="true" />
                    <span>options unavailable</span>
                  </span>
                )}

                {v.type === "textbox" ? (
                  <TextboxVariableInput
                    id={id}
                    ariaLabel={labelText}
                    value={currentValue}
                    onCommit={(nextValue) => setVariableValue(v.name, nextValue)}
                  />
                ) : (
                  <Select
                    id={id}
                    aria-label={labelText}
                    value={currentValue}
                    onChange={(e) => setVariableValue(v.name, e.target.value)}
                    className="h-7 rounded-md bg-background border border-input px-2 text-xs font-mono"
                  >
                    {v.includeAll && <option value="all">all</option>}
                    {options.map((opt) => (
                      <option key={opt} value={opt}>
                        {opt}
                      </option>
                    ))}
                  </Select>
                )}
              </>
            )}
          </FormField>
        );
      })}
    </div>
  );
}
