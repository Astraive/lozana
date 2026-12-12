import * as React from "react"
import { cn } from "@/lib/cn"
import { CopyButton } from "@/components/common/CopyButton"

interface JsonViewerProps {
  data: unknown
  /** Desired expansion state for every node. Changes after mount re-expand/collapse the tree. */
  expanded?: boolean
  /** Maximum nesting depth expanded by default when `expanded` is true. */
  maxInitialDepth?: number
  /** Maximum children rendered initially per array/object before showing a "Show more" button. */
  maxInitialItems?: number
  className?: string
}

const DEFAULT_MAX_INITIAL_DEPTH = 3
const DEFAULT_MAX_INITIAL_ITEMS = 50

function SyntaxSpan({ type, children }: { type: "key" | "string" | "number" | "boolean" | "null" | "bracket" | "colon"; children: React.ReactNode }) {
  const className =
    type === "key"
      ? "text-primary"
      : type === "string"
      ? "text-green-400"
      : type === "number"
      ? "text-orange-400"
      : type === "boolean"
      ? "text-purple-400"
      : type === "null"
      ? "text-destructive"
      : type === "bracket"
      ? "text-muted-foreground"
      : "text-muted-foreground"

  return <span className={className}>{children}</span>
}

interface JsonNodeProps {
  keyName?: string
  value: unknown
  depth: number
  expanded: boolean
  maxInitialDepth: number
  maxInitialItems: number
  /** Object/array references on the current path, used to detect cycles. */
  ancestors?: Set<object>
}

// Build a fresh path set for children so sibling branches that share a
// reference are not mistaken for a cycle; only true ancestors are tracked.
function withAncestor(ancestors: Set<object> | undefined, value: object): Set<object> {
  const next = new Set<object>(ancestors)
  next.add(value)
  return next
}

function JsonNode({
  keyName,
  value,
  depth,
  expanded,
  maxInitialDepth,
  maxInitialItems,
  ancestors,
}: JsonNodeProps) {
  const defaultExpanded = expanded && depth < maxInitialDepth
  const [isExpanded, setIsExpanded] = React.useState(defaultExpanded)
  const [prevExpanded, setPrevExpanded] = React.useState(expanded)
  const [visibleCount, setVisibleCount] = React.useState(maxInitialItems)

  // Keep the local toggle state in sync with the prop so changing `expanded`
  // after mount also expands/collapses nodes that are already rendered.
  if (expanded !== prevExpanded) {
    setPrevExpanded(expanded)
    setIsExpanded(defaultExpanded)
  }

  // A reference already present on the current path closes a cycle. Render a
  // placeholder instead of recursing forever (which overflows the stack).
  if (typeof value === "object" && value !== null && ancestors?.has(value)) {
    return (
      <div style={{ paddingLeft: depth * 16 }}>
        {keyName !== undefined && (
          <>
            <SyntaxSpan type="key">"{keyName}"</SyntaxSpan>
            <SyntaxSpan type="colon">: </SyntaxSpan>
          </>
        )}
        <SyntaxSpan type="null">[Circular]</SyntaxSpan>
      </div>
    )
  }

  if (value === null) {
    return (
      <div className="pl-4" style={{ paddingLeft: depth * 16 }}>
        {keyName !== undefined && (
          <>
            <SyntaxSpan type="key">"{keyName}"</SyntaxSpan>
            <SyntaxSpan type="colon">: </SyntaxSpan>
          </>
        )}
        <SyntaxSpan type="null">null</SyntaxSpan>
      </div>
    )
  }

  if (typeof value === "boolean") {
    return (
      <div style={{ paddingLeft: depth * 16 }}>
        {keyName !== undefined && (
          <>
            <SyntaxSpan type="key">"{keyName}"</SyntaxSpan>
            <SyntaxSpan type="colon">: </SyntaxSpan>
          </>
        )}
        <SyntaxSpan type="boolean">{String(value)}</SyntaxSpan>
      </div>
    )
  }

  if (typeof value === "number") {
    return (
      <div style={{ paddingLeft: depth * 16 }}>
        {keyName !== undefined && (
          <>
            <SyntaxSpan type="key">"{keyName}"</SyntaxSpan>
            <SyntaxSpan type="colon">: </SyntaxSpan>
          </>
        )}
        <SyntaxSpan type="number">{value}</SyntaxSpan>
      </div>
    )
  }

  if (typeof value === "string") {
    return (
      <div style={{ paddingLeft: depth * 16 }}>
        {keyName !== undefined && (
          <>
            <SyntaxSpan type="key">"{keyName}"</SyntaxSpan>
            <SyntaxSpan type="colon">: </SyntaxSpan>
          </>
        )}
        <SyntaxSpan type="string">"{value}"</SyntaxSpan>
      </div>
    )
  }

  if (Array.isArray(value)) {
    const childAncestors = withAncestor(ancestors, value)
    if (value.length === 0) {
      return (
        <div style={{ paddingLeft: depth * 16 }}>
          {keyName !== undefined && (
            <>
              <SyntaxSpan type="key">"{keyName}"</SyntaxSpan>
              <SyntaxSpan type="colon">: </SyntaxSpan>
            </>
          )}
          <SyntaxSpan type="bracket">[]</SyntaxSpan>
        </div>
      )
    }

    return (
      <div style={{ paddingLeft: depth * 16 }}>
        <button
          type="button"
          aria-expanded={isExpanded}
          aria-label={`Toggle ${keyName ?? "array"}`}
          className="inline-flex cursor-pointer items-center rounded px-0.5 text-left hover:bg-primary/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring select-none transition-colors"
          onClick={() => setIsExpanded(!isExpanded)}
        >
          <SyntaxSpan type="bracket">{isExpanded ? "\u25BC" : "\u25B6"}</SyntaxSpan>
          {keyName !== undefined && (
            <>
              <SyntaxSpan type="key">"{keyName}"</SyntaxSpan>
              <SyntaxSpan type="colon">: </SyntaxSpan>
            </>
          )}
          <SyntaxSpan type="bracket">[</SyntaxSpan>
          {!isExpanded && (
            <span className="text-muted-foreground"> {value.length} items </span>
          )}
          {!isExpanded && <SyntaxSpan type="bracket">]</SyntaxSpan>}
        </button>
        {isExpanded && (
          <>
            {value.slice(0, visibleCount).map((item, i) => (
              <JsonNode
                key={i}
                value={item}
                depth={depth + 1}
                ancestors={childAncestors}
                expanded={expanded}
                maxInitialDepth={maxInitialDepth}
                maxInitialItems={maxInitialItems}
              />
            ))}
            {value.length > visibleCount && (
              <div style={{ paddingLeft: (depth + 1) * 16 }}>
                <button
                  type="button"
                  onClick={() => setVisibleCount((prev) => prev + maxInitialItems)}
                  className="text-xs text-primary hover:underline cursor-pointer py-0.5"
                >
                  Show more ({value.length - visibleCount} remaining)
                </button>
              </div>
            )}
            <SyntaxSpan type="bracket">]</SyntaxSpan>
          </>
        )}
      </div>
    )
  }

  if (typeof value === "object") {
    const childAncestors = withAncestor(ancestors, value)
    const entries = Object.entries(value as Record<string, unknown>)
    if (entries.length === 0) {
      return (
        <div style={{ paddingLeft: depth * 16 }}>
          {keyName !== undefined && (
            <>
              <SyntaxSpan type="key">"{keyName}"</SyntaxSpan>
              <SyntaxSpan type="colon">: </SyntaxSpan>
            </>
          )}
          <SyntaxSpan type="bracket">{"{}"}</SyntaxSpan>
        </div>
      )
    }

    return (
      <div style={{ paddingLeft: depth * 16 }}>
        <button
          type="button"
          aria-expanded={isExpanded}
          aria-label={`Toggle ${keyName ?? "object"}`}
          className="inline-flex cursor-pointer items-center rounded px-0.5 text-left hover:bg-primary/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring select-none transition-colors"
          onClick={() => setIsExpanded(!isExpanded)}
        >
          <SyntaxSpan type="bracket">{isExpanded ? "\u25BC" : "\u25B6"}</SyntaxSpan>
          {keyName !== undefined && (
            <>
              <SyntaxSpan type="key">"{keyName}"</SyntaxSpan>
              <SyntaxSpan type="colon">: </SyntaxSpan>
            </>
          )}
          <SyntaxSpan type="bracket">{"{"}</SyntaxSpan>
          {!isExpanded && (
            <span className="text-muted-foreground"> {entries.length} keys </span>
          )}
          {!isExpanded && <SyntaxSpan type="bracket">{"}"}</SyntaxSpan>}
        </button>
        {isExpanded && (
          <>
            {entries.slice(0, visibleCount).map(([k, v]) => (
              <JsonNode
                key={k}
                keyName={k}
                value={v}
                depth={depth + 1}
                ancestors={childAncestors}
                expanded={expanded}
                maxInitialDepth={maxInitialDepth}
                maxInitialItems={maxInitialItems}
              />
            ))}
            {entries.length > visibleCount && (
              <div style={{ paddingLeft: (depth + 1) * 16 }}>
                <button
                  type="button"
                  onClick={() => setVisibleCount((prev) => prev + maxInitialItems)}
                  className="text-xs text-primary hover:underline cursor-pointer py-0.5"
                >
                  Show more ({entries.length - visibleCount} remaining)
                </button>
              </div>
            )}
            <SyntaxSpan type="bracket">{"}"}</SyntaxSpan>
          </>
        )}
      </div>
    )
  }

  return (
    <div style={{ paddingLeft: depth * 16 }}>
      {keyName !== undefined && (
        <>
          <SyntaxSpan type="key">"{keyName}"</SyntaxSpan>
          <SyntaxSpan type="colon">: </SyntaxSpan>
        </>
      )}
      <span>{String(value)}</span>
    </div>
  )
}

export function JsonViewer({
  data,
  expanded = true,
  maxInitialDepth = DEFAULT_MAX_INITIAL_DEPTH,
  maxInitialItems = DEFAULT_MAX_INITIAL_ITEMS,
  className,
}: JsonViewerProps) {
  const getJsonString = React.useCallback(() => {
    try {
      return JSON.stringify(data, null, 2)
    } catch {
      return ""
    }
  }, [data])

  return (
    <div className={cn("relative group", className)}>
      <div className="absolute top-2 right-2 opacity-0 group-hover:opacity-100 transition-opacity">
        <CopyButton text={getJsonString} />
      </div>
      <div className="rounded-lg border border-border bg-card/50 p-4 overflow-auto font-mono text-sm leading-relaxed">
        <JsonNode
          value={data}
          depth={0}
          expanded={expanded}
          maxInitialDepth={maxInitialDepth}
          maxInitialItems={maxInitialItems}
          ancestors={new Set()}
        />
      </div>
    </div>
  )
}
