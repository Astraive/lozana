import { describe, it, expect } from "vitest";
import { buildTraceTree } from "@/lib/traces/trace-builder";
import { MOCK_WIDE_EVENTS } from "./fixtures/events";

describe("Trace Tree Builder", () => {
  it("reconstructs span hierarchy tree correctly", () => {
    const tree = buildTraceTree(MOCK_WIDE_EVENTS);

    expect(tree.trace_id).toBe("tr_test_123");
    expect(tree.span_count).toBe(3);
    expect(tree.service_count).toBe(3);
    expect(tree.error_count).toBe(1);
    expect(tree.root_spans.length).toBe(1);

    const root = tree.root_spans[0];
    expect(root.span_id).toBe("span_root");
    expect(root.service).toBe("api-gateway");
    expect(root.depth).toBe(0);
    expect(root.children.length).toBe(1);

    const child1 = root.children[0];
    expect(child1.span_id).toBe("span_child_1");
    expect(child1.service).toBe("checkout-api");
    expect(child1.depth).toBe(1);
    expect(child1.children.length).toBe(1);

    const child2 = child1.children[0];
    expect(child2.span_id).toBe("span_child_2");
    expect(child2.service).toBe("payment-gw");
    expect(child2.depth).toBe(2);
    expect(child2.level).toBe("error");
  });

  it("calculates intra-span checkpoints and process steps", () => {
    const tree = buildTraceTree(MOCK_WIDE_EVENTS);
    const root = tree.root_spans[0];

    expect(root.checkpoints.length).toBe(3);
    expect(root.checkpoints[0].name).toBe("auth_verify");
    expect(root.checkpoints[0].at_ms).toBe(15);
    expect(root.process.length).toBe(2);
  });

  it("identifies critical path spans", () => {
    const tree = buildTraceTree(MOCK_WIDE_EVENTS);

    expect(tree.critical_path_ids.length).toBeGreaterThan(0);
    expect(tree.critical_path_ids).toContain("span_root");
    expect(tree.root_spans[0].is_critical_path).toBe(true);
  });

  it("computes critical path from every root span when a trace has multiple roots", () => {
    const events = [
      {
        trace_id: "tr_multi_root",
        timestamp: "2026-01-01T00:00:00.000Z",
        service: "svc-a",
        event: "root.a",
        span_id: "root-a",
        duration_ms: 100,
      },
      {
        trace_id: "tr_multi_root",
        timestamp: "2026-01-01T00:00:00.010Z",
        service: "svc-a",
        event: "child.a",
        span_id: "child-a",
        parent_span_id: "root-a",
        duration_ms: 50,
      },
      {
        trace_id: "tr_multi_root",
        timestamp: "2026-01-01T00:00:00.020Z",
        service: "svc-b",
        event: "root.b",
        span_id: "root-b",
        duration_ms: 80,
      },
      {
        trace_id: "tr_multi_root",
        timestamp: "2026-01-01T00:00:00.030Z",
        service: "svc-b",
        event: "child.b",
        span_id: "child-b",
        parent_span_id: "root-b",
        duration_ms: 40,
      },
    ];

    const tree = buildTraceTree(events);

    // Two independent root trees: the fallback nesting must not have collapsed them.
    expect(tree.root_spans.map((root) => root.span_id)).toEqual(["root-a", "root-b"]);

    // Both roots and a descendant from each tree are on the critical path.
    expect(tree.critical_path_ids).toContain("root-a");
    expect(tree.critical_path_ids).toContain("child-a");
    expect(tree.critical_path_ids).toContain("root-b");
    expect(tree.critical_path_ids).toContain("child-b");
    expect(tree.root_spans.every((root) => root.is_critical_path)).toBe(true);
  });

  it("computes service summaries with distinct colors", () => {
    const tree = buildTraceTree(MOCK_WIDE_EVENTS);

    expect(tree.services.length).toBe(3);
    const serviceNames = tree.services.map((s) => s.service);
    expect(serviceNames).toContain("api-gateway");
    expect(serviceNames).toContain("checkout-api");
    expect(serviceNames).toContain("payment-gw");

    for (const svc of tree.services) {
      expect(svc.color).toMatch(/^#[0-9a-fA-F]{6}$/);
    }
  });

  it("preserves each root span when no hierarchy is declared", () => {
    const events = [
      {
        trace_id: "tr_flat",
        timestamp: "2026-01-01T00:00:00.000Z",
        service: "svc-a",
        event: "alpha",
        span_id: "span-a",
        duration_ms: 20,
      },
      {
        trace_id: "tr_flat",
        timestamp: "2026-01-01T00:00:00.010Z",
        service: "svc-b",
        event: "beta",
        span_id: "span-b",
        duration_ms: 30,
      },
      {
        trace_id: "tr_flat",
        timestamp: "2026-01-01T00:00:00.020Z",
        service: "svc-c",
        event: "gamma",
        span_id: "span-c",
        duration_ms: 40,
      },
    ];

    const tree = buildTraceTree(events);

    expect(tree.root_spans.length).toBe(events.length);
    expect(tree.root_spans.map((root) => root.span_id)).toEqual([
      "span-a",
      "span-b",
      "span-c",
    ]);
    for (const root of tree.root_spans) {
      expect(root.depth).toBe(0);
      expect(root.children.length).toBe(0);
      expect(root.parent_span_id).toBeUndefined();
      expect(root.is_critical_path).toBe(true);
    }
  });

  it("does not collapse spans with unresolvable parents into one root", () => {
    const events = [
      {
        trace_id: "tr_orphan",
        timestamp: "2026-01-01T00:00:00.000Z",
        service: "svc-a",
        event: "root",
        span_id: "span-root",
      },
      {
        trace_id: "tr_orphan",
        timestamp: "2026-01-01T00:00:00.010Z",
        service: "svc-b",
        event: "orphan",
        span_id: "span-orphan",
        parent_span_id: "missing-parent",
      },
    ];

    const tree = buildTraceTree(events);

    expect(tree.root_spans.length).toBe(2);
    expect(tree.root_spans.map((root) => root.span_id)).toEqual([
      "span-root",
      "span-orphan",
    ]);
    expect(tree.root_spans.every((root) => root.depth === 0)).toBe(true);
    expect(tree.all_spans.every((span) => span.children.length === 0)).toBe(true);
  });

  it("handles empty events safely", () => {
    const emptyTree = buildTraceTree([]);
    expect(emptyTree.span_count).toBe(0);
    expect(emptyTree.root_spans.length).toBe(0);
    expect(emptyTree.total_duration_ms).toBe(0);
  });

  it("keeps trace offsets finite when an event timestamp is invalid", () => {
    const tree = buildTraceTree([
      {
        trace_id: "trace-invalid-timestamp",
        span_id: "invalid",
        timestamp: "not-a-date",
        service: "api",
        duration_ms: 10,
      },
      {
        trace_id: "trace-invalid-timestamp",
        span_id: "first-valid",
        timestamp: "2026-01-01T00:00:05Z",
        service: "api",
        duration_ms: 10,
      },
      {
        trace_id: "trace-invalid-timestamp",
        span_id: "later-valid",
        timestamp: "2026-01-01T00:00:08Z",
        service: "api",
        duration_ms: 10,
      },
    ]);

    const offsets = new Map(
      tree.all_spans.map((span) => [span.span_id, span.start_offset_ms])
    );
    expect(offsets.get("invalid")).toBe(0);
    expect(offsets.get("first-valid")).toBe(0);
    expect(offsets.get("later-valid")).toBe(3000);
    expect(tree.total_duration_ms).toBe(3010);
    expect(
      tree.all_spans.every((span) => Number.isFinite(span.start_offset_ms))
    ).toBe(true);
  });

  it("assigns unique identities to duplicate supplied span IDs", () => {
    const tree = buildTraceTree([
      {
        trace_id: "trace-duplicates",
        span_id: "same",
        timestamp: "2026-01-01T00:00:00Z",
        service: "api",
        event: "first",
      },
      {
        trace_id: "trace-duplicates",
        span_id: "same",
        timestamp: "2026-01-01T00:00:01Z",
        service: "api",
        event: "second",
      },
      {
        trace_id: "trace-duplicates",
        span_id: "child",
        parent_span_id: "same",
        timestamp: "2026-01-01T00:00:02Z",
        service: "api",
        event: "child",
      },
    ]);

    expect(tree.all_spans.map((span) => span.id)).toEqual([
      "same",
      "same_1",
      "child",
    ]);
    expect(new Set(tree.all_spans.map((span) => span.id)).size).toBe(3);
    expect(tree.root_spans.map((span) => span.id)).toEqual(["same", "same_1"]);
    expect(tree.root_spans[0].children.map((span) => span.id)).toEqual(["child"]);
    expect(tree.root_spans[1].children).toEqual([]);
  });
  it("keeps supplied IDs ahead of colliding synthetic IDs", () => {
    const syntheticEvent = {
      trace_id: "trace-synthetic-collision",
      timestamp: "2026-01-01T00:00:00Z",
      service: "api",
      event: "synthetic",
    };
    const syntheticId = buildTraceTree([syntheticEvent]).all_spans[0].id;
    const tree = buildTraceTree([
      syntheticEvent,
      {
        trace_id: "trace-synthetic-collision",
        span_id: syntheticId,
        timestamp: "2026-01-01T00:00:01Z",
        service: "api",
        event: "explicit",
      },
      {
        trace_id: "trace-synthetic-collision",
        span_id: "child",
        parent_span_id: syntheticId,
        timestamp: "2026-01-01T00:00:02Z",
        service: "api",
        event: "child",
      },
    ]);

    expect(tree.all_spans.map((span) => span.id)).toEqual([
      `${syntheticId}_1`,
      syntheticId,
      "child",
    ]);
    expect(new Set(tree.all_spans.map((span) => span.id)).size).toBe(3);
    expect(tree.all_spans[1].children.map((span) => span.id)).toEqual(["child"]);
  });


  it("derives stable unique identities for events without IDs", () => {
    const events = [
      {
        trace_id: "trace-synthetic",
        timestamp: "2026-01-01T00:00:00Z",
        service: "checkout",
        event: "request.started",
      },
      {
        trace_id: "trace-synthetic",
        timestamp: "2026-01-01T00:00:00Z",
        service: "checkout",
        event: "request.started",
      },
    ];

    const first = buildTraceTree(events).all_spans.map((span) => span.id);
    const second = buildTraceTree(events).all_spans.map((span) => span.id);
    expect(second).toEqual(first);
    expect(new Set(first).size).toBe(events.length);
    expect(first.every((id) => id.startsWith("synthetic_"))).toBe(true);
  });

  it("breaks self-parenting cycles and promotes the span to a root", () => {
    const tree = buildTraceTree([
      {
        trace_id: "trace-self-cycle",
        span_id: "span-self",
        parent_span_id: "span-self",
        timestamp: "2026-01-01T00:00:00Z",
        service: "api",
        event: "self.loop",
        duration_ms: 25,
      },
    ]);

    expect(tree.span_count).toBe(1);
    expect(tree.root_spans.map((s) => s.id)).toEqual(["span-self"]);
    expect(tree.root_spans[0].depth).toBe(0);
    expect(tree.root_spans[0].children).toEqual([]);
    expect(tree.critical_path_ids).toEqual(["span-self"]);
  });

  it("breaks pure mutual cycles and keeps all spans reachable from root_spans", () => {
    const tree = buildTraceTree([
      {
        trace_id: "trace-mutual-cycle",
        span_id: "span-a",
        parent_span_id: "span-b",
        timestamp: "2026-01-01T00:00:00Z",
        service: "svc-a",
        event: "alpha",
        duration_ms: 40,
      },
      {
        trace_id: "trace-mutual-cycle",
        span_id: "span-b",
        parent_span_id: "span-a",
        timestamp: "2026-01-01T00:00:01Z",
        service: "svc-b",
        event: "beta",
        duration_ms: 60,
      },
    ]);

    expect(tree.span_count).toBe(2);
    expect(tree.root_spans.length).toBe(1);

    const reachable: string[] = [];
    const stack = [...tree.root_spans];
    const seen = new Set<string>();
    while (stack.length > 0) {
      const current = stack.pop()!;
      expect(seen.has(current.id)).toBe(false);
      seen.add(current.id);
      reachable.push(current.id);
      stack.push(...current.children);
    }

    expect(reachable.sort()).toEqual(["span-a", "span-b"]);
    expect(tree.root_spans[0].depth).toBe(0);
    expect(tree.root_spans[0].children[0].depth).toBe(1);
    expect(tree.critical_path_ids.sort()).toEqual(["span-a", "span-b"]);
  });

  it("breaks 3-node cycles with attached children without losing spans", () => {
    const tree = buildTraceTree([
      {
        trace_id: "trace-3-cycle",
        span_id: "span-a",
        parent_span_id: "span-c",
        timestamp: "2026-01-01T00:00:00Z",
        service: "svc-a",
        duration_ms: 30,
      },
      {
        trace_id: "trace-3-cycle",
        span_id: "span-b",
        parent_span_id: "span-a",
        timestamp: "2026-01-01T00:00:01Z",
        service: "svc-b",
        duration_ms: 20,
      },
      {
        trace_id: "trace-3-cycle",
        span_id: "span-c",
        parent_span_id: "span-b",
        timestamp: "2026-01-01T00:00:02Z",
        service: "svc-c",
        duration_ms: 50,
      },
      {
        trace_id: "trace-3-cycle",
        span_id: "span-leaf",
        parent_span_id: "span-a",
        timestamp: "2026-01-01T00:00:03Z",
        service: "svc-d",
        duration_ms: 10,
      },
    ]);

    expect(tree.span_count).toBe(4);
    expect(tree.root_spans.length).toBe(1);

    const visited = new Set<string>();
    const queue = [...tree.root_spans];
    while (queue.length > 0) {
      const span = queue.shift()!;
      expect(visited.has(span.id)).toBe(false);
      visited.add(span.id);
      queue.push(...span.children);
    }

    expect(Array.from(visited).sort()).toEqual([
      "span-a",
      "span-b",
      "span-c",
      "span-leaf",
    ]);
  });
});
