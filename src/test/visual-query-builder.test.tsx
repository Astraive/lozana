// @vitest-environment jsdom
import { renderToStaticMarkup } from "react-dom/server";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { VisualQueryBuilder } from "@/components/lql/VisualQueryBuilder";

afterEach(() => {
  cleanup();
});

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
    expect(html).not.toContain("Preserved Raw Clauses");
  });

  it("keeps the previous defaults when no initial query is provided", () => {
    const html = renderToStaticMarkup(<VisualQueryBuilder onApply={() => {}} />);

    expect(html).toContain("ago(1h)");
    expect(html).toContain("sort timestamp desc");
    expect(html).toContain("take 100");
  });

  it("renders Preserved Raw Clauses banner with Edit in Monaco Mode button and includes custom attributes in dropdowns", () => {
    const html = renderToStaticMarkup(
      <VisualQueryBuilder
        initialQuery={
          'from events | where level = "error" or level = "fatal" | where attrs.checkout_region = "us-east-1" | extend latency_s = duration_ms / 1000 | summarize event_count = count(), p95_duration_ms = p95(duration_ms) by attrs.checkout_region | take 100'
        }
        availableCustomAttributes={["attrs.checkout_region", "attrs.tenant_id"]}
        onApply={() => {}}
        onCancel={() => {}}
      />,
    );

    expect(html).toContain("Preserved Raw Clauses (2)");
    expect(html).toContain("Unsupported LQL clauses stay intact when you apply.");
    expect(html).toContain("where level = &quot;error&quot; or level = &quot;fatal&quot;");
    expect(html).toContain("extend latency_s = duration_ms / 1000");
    expect(html).toContain("Edit in Monaco Mode");
    expect(html).toContain("attrs.checkout_region");
    expect(html).toContain("attrs.tenant_id");
    expect(html).toContain("trace_id");
  });

  it("preserves dependent stage sequence and quoted numeric values on Apply without edits", () => {
    const onApply = vi.fn();
    const query =
      'from events | extend latency_s = duration_ms / 1000 | where latency_s > 1 | where attrs.zip = "01234" | take 50';

    render(<VisualQueryBuilder initialQuery={query} onApply={onApply} />);
    fireEvent.click(screen.getByRole("button", { name: /Apply & Run LQL/i }));

    expect(onApply).toHaveBeenCalledTimes(1);
    expect(onApply).toHaveBeenCalledWith(query);
  });

  it("preserves dependent stage sequence and quoted numeric values after editing a filter", () => {
    const onApply = vi.fn();
    const query =
      'from events | extend latency_s = duration_ms / 1000 | where latency_s > 1 | where attrs.zip = "01234" | take 50';

    render(<VisualQueryBuilder initialQuery={query} onApply={onApply} />);
    fireEvent.change(screen.getByLabelText("Filter 2 value"), {
      target: { value: "09876" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Apply & Run LQL/i }));

    expect(onApply).toHaveBeenCalledTimes(1);
    expect(onApply).toHaveBeenCalledWith(
      'from events | extend latency_s = duration_ms / 1000 | where latency_s > 1 | where attrs.zip = "09876" | take 50',
    );
  });
});
