import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { VisualQueryBuilder } from "@/components/lql/VisualQueryBuilder";

describe("VisualQueryBuilder initialQuery", () => {
  it("opens with the active query instead of discarding it for hardcoded defaults", () => {
    const html = renderToStaticMarkup(
      <VisualQueryBuilder
        initialQuery={'from events | where timestamp >= ago(24h) | where service = "api" | where level = "error" | sort service asc | take 50'}
        onApply={() => {}}
      />,
    );

    // The live generated-LQL preview is rendered from the hydrated state.
    expect(html).toContain("ago(24h)");
    expect(html).toContain("where service =");
    expect(html).toContain("where level =");
    expect(html).toContain("sort service asc");
    expect(html).toContain("take 50");
    expect(html).not.toContain("ago(1h)");
    expect(html).not.toContain("take 100");
  });

  it("keeps the previous defaults when no initial query is provided", () => {
    const html = renderToStaticMarkup(<VisualQueryBuilder onApply={() => {}} />);

    expect(html).toContain("ago(1h)");
    expect(html).toContain("sort timestamp desc");
    expect(html).toContain("take 100");
  });

  it("lists duration_ms and status_code only once in the aggregate field dropdown", () => {
    const html = renderToStaticMarkup(
      <VisualQueryBuilder
        initialQuery="from events | summarize p95_duration_ms = p95(duration_ms) by service | take 50"
        onApply={() => {}}
      />,
    );

    const selects = html.match(/<select[\s\S]*?<\/select>/g) ?? [];
    const aggregateFieldSelect = selects.find((s) => s.includes('value="duration_ms"'));
    expect(aggregateFieldSelect).toBeDefined();

    const durationMatches = aggregateFieldSelect!.match(/<option[^>]*value="duration_ms"[^>]*>/g) ?? [];
    const statusMatches = aggregateFieldSelect!.match(/<option[^>]*value="status_code"[^>]*>/g) ?? [];

    expect(durationMatches).toHaveLength(1);
    expect(statusMatches).toHaveLength(1);
  });
});
