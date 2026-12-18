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
  it("keeps two definitions of a field in their own stages and locks field edits", () => {
    const onApply = vi.fn();
    const query =
      "from events | extend duration_ms = duration_ms + 10 | where duration_ms > 5 | extend duration_ms = duration_ms + 20 | where duration_ms < 100";
    render(<VisualQueryBuilder initialQuery={query} onApply={onApply} />);

    const select = screen.getByRole<HTMLSelectElement>("combobox", { name: "Filter 1 field" });
    expect(select.disabled).toBe(true);
    expect(screen.getByRole<HTMLButtonElement>("button", { name: "Add Filter" }).disabled).toBe(true);
    const value = screen.getByLabelText("Filter 1 value");
    fireEvent.change(value, { target: { value: "oops" } });
    expect(screen.getByRole<HTMLButtonElement>("button", { name: /Apply & Run LQL/i }).disabled).toBe(true);
    fireEvent.change(value, { target: { value: "7" } });
    fireEvent.click(screen.getByRole("button", { name: /Apply & Run LQL/i }));

    expect(onApply).toHaveBeenCalledWith(
      "from events | extend duration_ms = duration_ms + 10 | where duration_ms > 7 | extend duration_ms = duration_ms + 20 | where duration_ms < 100",
    );
  });

  it("locks changes to aggregates used by later raw clauses", () => {
    const onApply = vi.fn();
    const query = "from events | summarize failures = count(), max_duration = max(duration_ms) by service | where failures > 2 | sort failures desc";
    render(<VisualQueryBuilder initialQuery={query} onApply={onApply} />);

    const remove = screen.getByRole("button", { name: /Remove metric 1/i });
    expect(remove.closest("fieldset")?.disabled).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: /Apply & Run LQL/i }));
    expect(onApply).toHaveBeenCalledWith(query);
  });

  it("only runs protected numeric filter values supported by the LQL compiler", () => {
    const onApply = vi.fn();
    const query = "from events | extend elapsed = duration_ms + 1 | where elapsed > 5";
    render(<VisualQueryBuilder initialQuery={query} onApply={onApply} />);

    const value = screen.getByLabelText("Filter 1 value");
    const run = screen.getByRole<HTMLButtonElement>("button", { name: /Apply & Run LQL/i });
    for (const invalid of [".5", "-.5", "9223372036854775808", "-9223372036854775808", "1e3", `${"9".repeat(310)}.0`, `0.${"0".repeat(329)}1`]) {
      fireEvent.change(value, { target: { value: invalid } });
      expect(run.disabled).toBe(true);
      fireEvent.click(run);
    }
    expect(onApply).not.toHaveBeenCalled();

    for (const accepted of ["0.5", "-0.5", "1.", "9007199254740993", "9223372036854775807", "-9223372036854775807"]) {
      fireEvent.change(value, { target: { value: accepted } });
      expect(run.disabled).toBe(false);
      fireEvent.click(run);
      expect(onApply).toHaveBeenLastCalledWith(`from events | extend elapsed = duration_ms + 1 | where elapsed > ${accepted}`);
    }
  });

  it("keeps a numeric-looking string quoted even when it exceeds the integer range", () => {
    const onApply = vi.fn();
    render(<VisualQueryBuilder
      initialQuery={'from events | extend elapsed = duration_ms + 1 | where service = "api"'}
      onApply={onApply}
    />);
    fireEvent.change(screen.getByLabelText("Filter 1 value"), { target: { value: "9223372036854775808" } });
    fireEvent.click(screen.getByRole("button", { name: /Apply & Run LQL/i }));
    expect(onApply).toHaveBeenCalledWith(
      'from events | extend elapsed = duration_ms + 1 | where service = "9223372036854775808"',
    );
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
