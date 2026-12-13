// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, fireEvent } from "@testing-library/react";
import {
  FacetSidebar,
  flattenEventAttrs,
} from "@/components/explorer/FacetSidebar";

afterEach(() => {
  cleanup();
});

describe("flattenEventAttrs", () => {
  it("flattens nested plain objects up to depth 3 and skips arrays and non-scalars", () => {
    const attrs = {
      region: "us-east",
      http: {
        host: "api.loza.dev",
        request: {
          method: "POST",
          deep: {
            ignored: "depth-4-value",
          },
        },
      },
      tags: ["prod", "checkout"],
      empty: "",
      count: 42,
      ok: true,
      badDate: new Date("2025-05-12T00:00:00Z"),
      "bad|key": "nope",
      nestedBad: {
        "has space": "nope",
      },
    };

    const entries = flattenEventAttrs(attrs);
    const map = Object.fromEntries(entries);

    expect(map).toEqual({
      "attrs.region": "us-east",
      "attrs.http.host": "api.loza.dev",
      "attrs.http.request.method": "POST",
      "attrs.count": "42",
      "attrs.ok": "true",
    });

    // Ensure no value was coerced to [object Object]
    for (const [, value] of entries) {
      expect(value).not.toContain("[object Object]");
    }
  });

  it("caps total discovered attribute keys across events", () => {
    const wideAttrs: Record<string, string> = {};
    for (let i = 0; i < 100; i += 1) {
      wideAttrs[`k_${i}`] = `v_${i}`;
    }

    const discovered = new Set<string>();
    const entries = flattenEventAttrs(wideAttrs, {
      maxKeys: 10,
      discoveredKeys: discovered,
    });

    expect(entries).toHaveLength(10);
    expect(discovered.size).toBe(10);
  });
});

describe("FacetSidebar", () => {
  it("renders flattened scalar attrs paths with no [object Object] values", () => {
    const onAddFilter = vi.fn();
    const events = [
      {
        service: "checkout",
        level: "error",
        attrs: {
          region: "us-east",
          http: {
            host: "api.loza.dev",
          },
          tags: ["v1", "v2"],
          deep: { a: { b: { c: "too-deep" } } },
        },
      },
    ];

    const { container } = render(
      <FacetSidebar events={events} onAddFilter={onAddFilter} />,
    );

    expect(container.textContent).not.toContain("[object Object]");
    expect(screen.getByText("region")).toBeTruthy();
    expect(screen.getByText("us-east")).toBeTruthy();
    expect(screen.getByText("http.host")).toBeTruthy();
    expect(screen.getByText("api.loza.dev")).toBeTruthy();
    expect(screen.queryByText("tags")).toBeNull();
    expect(screen.queryByText("too-deep")).toBeNull();

    // Clicking include on us-east passes attrs.region
    const usEastRow = screen.getByText("us-east").closest("div");
    const includeButton = usEastRow?.querySelector('button[title="Filter include"]');
    expect(includeButton).toBeTruthy();
    fireEvent.click(includeButton!);
    expect(onAddFilter).toHaveBeenCalledWith("attrs.region", "=", "us-east");
  });

  it("memoizes facetGroups across re-renders when pinnedFacets is omitted", () => {
    const onAddFilter = vi.fn();
    let attrsReads = 0;
    const event: Record<string, unknown> = {
      service: "checkout",
      level: "error",
    };
    Object.defineProperty(event, "attrs", {
      enumerable: true,
      get() {
        attrsReads += 1;
        return { region: "us-east" };
      },
    });
    const events = [event];

    const { rerender } = render(
      <FacetSidebar events={events} onAddFilter={onAddFilter} className="w-64" />,
    );
    const readsAfterMount = attrsReads;
    expect(readsAfterMount).toBeGreaterThan(0);

    // Re-rendering with a different className (forcing component body to run)
    // but the same events and omitted pinnedFacets must NOT recompute facetGroups
    rerender(
      <FacetSidebar events={events} onAddFilter={onAddFilter} className="w-72" />,
    );
    expect(attrsReads).toBe(readsAfterMount);
  });
});
