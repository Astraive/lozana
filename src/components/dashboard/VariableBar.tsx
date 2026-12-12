import { useEffect, useState } from "react";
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

interface VariableBarProps {
  variables: DashboardVariable[];
}

export function VariableBar({ variables }: VariableBarProps) {
  const { variableValues, setVariableValue } = useDashboardStore();
  const [dynamicOptions, setDynamicOptions] = useState<Record<string, string[]>>({});
  const [queryErrors, setQueryErrors] = useState<Record<string, string>>({});

  useEffect(
    () =>
      loadVariableOptions(
        variables,
        (query) => queryLqlEvents(query, {}, 50),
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
        const options =
          v.type === "query"
            ? dynamicOptions[v.name] || getVariableFallbackOptions(v)
            : v.options || [];
        const queryError = v.type === "query" ? queryErrors[v.name] : undefined;

        const displayLabel = v.label || v.name;

        return (
          <FormField
            key={v.id || v.name}
            label={`${displayLabel}:`}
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
                  <Input
                    id={id}
                    value={currentValue}
                    onChange={(e) => setVariableValue(v.name, e.target.value)}
                    placeholder="value..."
                    className="h-7 w-28 text-xs font-mono bg-background"
                  />
                ) : (
                  <Select
                    id={id}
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
