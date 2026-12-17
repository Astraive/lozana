// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type * as ReactRouterDOM from "react-router-dom";
import ErrorsPage from "@/pages/errors";
import {
  buildErrorEventsFallbackLql,
  buildErrorGroupsLql,
  buildErrorOccurrencesLql,
  formatErrorTimestamp,
  normalizeErrorGroups,
  normalizeErrorOccurrence,
} from "@/lib/errors/error-groups";

const {
  navigateMock,
  useErrorGroupsMock,
  useErrorOccurrencesMock,
  useDistinctServicesMock,
  useDistinctEnvironmentsMock,
} = vi.hoisted(() => ({
  navigateMock: vi.fn(),
  useErrorGroupsMock: vi.fn(),
  useErrorOccurrencesMock: vi.fn(),
  useDistinctServicesMock: vi.fn(),
  useDistinctEnvironmentsMock: vi.fn(),
}));

vi.mock("react-router-dom", async (importOriginal) => {
  const actual = await importOriginal<typeof ReactRouterDOM>();
  return { ...actual, useNavigate: () => navigateMock };
});

vi.mock("@/lib/hooks", () => ({
  useErrorGroups: useErrorGroupsMock,
  useErrorOccurrences: useErrorOccurrencesMock,
  useDistinctServices: useDistinctServicesMock,
  useDistinctEnvironments: useDistinctEnvironmentsMock,
}));

afterEach(() => {
  cleanup();
});

describe("Error group normalization and LQL builders", () => {
  it("normalizes canonical dotted, nested error object, and legacy flat fields without collapsing to UnhandledException", () => {
    const groups = normalizeErrorGroups([
      {
        service: "checkout-api",
        "error.type": "TimeoutError",
        "error.code": "ERR_TIMEOUT",
        sample_message: "Upstream payment gateway timed out after 5000ms",
        event_count: 642,
        first_seen: "2026-12-12T08:14:00.000Z",
        last_seen: "2026-12-12T15:28:00.000Z",
      },
      {
        service: "payments-worker",
        error: {
          type: "NullPointerException",
          code: "ERR_NULL",
          message: "Cannot read property amount of undefined",
        },
        event_count: 418,
        first_seen: "2026-12-12T09:02:00.000Z",
        last_seen: "2026-12-12T15:24:00.000Z",
      },
      {
        service: "auth-gateway",
        error_type: "TokenExpiredError",
        error_code: "ERR_AUTH_401",
        error_message: "JWT signature expired for session refresh",
        event_count: 289,
        first_seen: "2026-12-12T10:40:00.000Z",
        last_seen: "2026-12-12T15:19:00.000Z",
      },
    ]);

    expect(groups.map((g) => [g.error_type, g.error_code, g.count])).toEqual([
      ["TimeoutError", "ERR_TIMEOUT", 642],
      ["NullPointerException", "ERR_NULL", 418],
      ["TokenExpiredError", "ERR_AUTH_401", 289],
    ]);
  });

  it("escapes all dynamic values with lqlStringLiteral in group and occurrence queries", () => {
    const groupQuery = buildErrorGroupsLql({
      service: 'checkout" or 1=1',
      environment: 'prod\\"test',
      timeWindow: "24h",
      sortBy: "last_seen",
    });

    expect(groupQuery).toContain('service = "checkout\\" or 1=1"');
    expect(groupQuery).toContain('environment = "prod\\\\\\"test"');
    expect(groupQuery).toContain("summarize event_count = count(), first_seen = first(timestamp), last_seen = last(timestamp)");
    expect(groupQuery).toContain("by service, error.type, error.code");
    expect(groupQuery).toContain("sort last_seen desc");

    const occurrenceQuery = buildErrorOccurrencesLql(
      {
        service: "checkout-api",
        raw_error_type: 'Timeout"Error',
        raw_error_code: "ERR_TIMEOUT",
      },
      { environment: "production", timeWindow: "7d" },
      50,
    );

    expect(occurrenceQuery).toContain('error.type = "Timeout\\"Error"');
    expect(occurrenceQuery).toContain('error.code = "ERR_TIMEOUT"');
    expect(occurrenceQuery).toContain("timestamp >= ago(7d)");
    expect(occurrenceQuery).toContain("take 50");

    const fallbackQuery = buildErrorEventsFallbackLql({
      service: 'checkout" or 1=1',
      environment: 'prod\\"test',
      timeWindow: "24h",
      limit: 500,
    });
    expect(fallbackQuery).toContain('service = "checkout\\" or 1=1"');
    expect(fallbackQuery).toContain('environment = "prod\\\\\\"test"');
    expect(fallbackQuery).toContain("sort timestamp desc | take 500");
    expect(fallbackQuery).not.toContain("summarize");
  });

  it("normalizes canonical and legacy fields in occurrence rows", () => {
    const occ = normalizeErrorOccurrence({
      event_id: "evt_99",
      timestamp: "2026-12-12T15:28:14.000Z",
      service: "checkout-api",
      environment: "production",
      release: "v2.18.4",
      route: "/api/v2/checkout/confirm",
      path: "/api/v2/checkout/confirm?retry=1",
      method: "POST",
      status_code: 504,
      http_status: 504,
      user: { id: "usr_4410" },
      tenant: { name: "acme-corp" },
      trace_id: "tr_9f82a41c",
      "error.type": "TimeoutError",
      "error.code": "ERR_TIMEOUT",
      "error.message": "Upstream payment gateway timed out",
      "error.stack": "TimeoutError: Upstream payment gateway timed out\n  at charge (payment.ts:142:15)",
    });

    expect(occ.event_id).toBe("evt_99");
    expect(occ.route).toBe("/api/v2/checkout/confirm");
    expect(occ.path).toBe("/api/v2/checkout/confirm?retry=1");
    expect(occ.method).toBe("POST");
    expect(occ.status_code).toBe(504);
    expect(occ.release).toBe("v2.18.4");
    expect(occ.user).toBe("usr_4410");
    expect(occ.tenant).toBe("acme-corp");
    expect(occ.trace_id).toBe("tr_9f82a41c");
    expect(occ.error_stack).toContain("payment.ts:142:15");
  });

  it("formats full human-readable timestamps with date and time", () => {
    expect(formatErrorTimestamp("2026-12-12T15:28:14.000Z", "compact")).toBe("Dec 12, 2026 15:28 UTC");
    expect(formatErrorTimestamp("2026-12-12T15:28:14.000Z", "full")).toBe("Dec 12, 2026 15:28:14 UTC");
  });
});

describe("ErrorsPage triage workspace", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useDistinctServicesMock.mockReturnValue({
      data: ["checkout-api", "payments-worker", "auth-gateway"],
      isLoading: false,
      isError: false,
    });
    useDistinctEnvironmentsMock.mockReturnValue({
      data: ["production", "staging"],
      isLoading: false,
      isError: false,
    });
    useErrorGroupsMock.mockReturnValue({
      data: {
        rows: [
          {
            service: "checkout-api",
            "error.type": "TimeoutError",
            "error.code": "ERR_TIMEOUT",
            sample_message: "Upstream payment gateway timed out after 5000ms",
            event_count: 642,
            first_seen: "2026-12-12T08:14:00.000Z",
            last_seen: "2026-12-12T15:28:00.000Z",
          },
          {
            service: "payments-worker",
            error: {
              type: "NullPointerException",
              code: "ERR_NULL",
              message: "Cannot read property amount of undefined",
            },
            event_count: 418,
            first_seen: "2026-12-12T09:02:00.000Z",
            last_seen: "2026-12-12T15:24:00.000Z",
          },
        ],
      },
      isLoading: false,
      isError: false,
    });
    useErrorOccurrencesMock.mockReturnValue({
      data: {
        rows: [
          {
            event_id: "evt_001",
            timestamp: "2026-12-12T15:28:14.000Z",
            service: "checkout-api",
            environment: "production",
            release: "v2.18.4",
            route: "/api/v2/checkout/confirm",
            method: "POST",
            status_code: 504,
            user: { id: "usr_4410" },
            tenant: "acme-corp",
            trace_id: "tr_9f82a41c",
            "error.type": "TimeoutError",
            "error.code": "ERR_TIMEOUT",
            "error.message": "Upstream payment gateway timed out after 5000ms",
            "error.stack": "TimeoutError: timed out\n  at PaymentClient.charge (payment.ts:142:15)",
          },
          {
            event_id: "evt_002",
            timestamp: "2026-12-12T14:10:05.000Z",
            service: "checkout-api",
            environment: "production",
            release: "v2.18.3",
            route: "/api/v2/checkout/confirm",
            method: "POST",
            status_code: 502,
            user: "usr_9912",
            tenant: "beta-inc",
            "error.type": "TimeoutError",
            "error.code": "ERR_TIMEOUT",
            "error.message": "Bad gateway on retry",
            "error.stack": "TimeoutError: bad gateway\n  at PaymentClient.retry (payment.ts:188:9)",
          },
        ],
      },
      isLoading: false,
      isError: false,
    });
  });

  it("displays full server-aggregated totals beyond 100 events and full timestamps", () => {
    render(<ErrorsPage />);

    // 642 + 418 = 1,060 total error events
    expect(screen.getByText("1,060")).toBeTruthy();
    expect(screen.getByText("642 events")).toBeTruthy();
    expect(screen.getByText("418 events")).toBeTruthy();
    expect(screen.getByText(/First: Dec 12, 2026 08:14 UTC · Last: Dec 12, 2026 15:28 UTC/)).toBeTruthy();
  });

  it("passes service, environment, time window, and sort filters to useErrorGroups", () => {
    render(<ErrorsPage />);

    fireEvent.change(screen.getByLabelText("Filter by service"), {
      target: { value: "checkout-api" },
    });
    fireEvent.change(screen.getByLabelText("Filter by environment"), {
      target: { value: "production" },
    });
    fireEvent.change(screen.getByLabelText("Time window"), {
      target: { value: "7d" },
    });
    fireEvent.change(screen.getByLabelText("Sort error groups"), {
      target: { value: "last_seen" },
    });

    const lastCall = useErrorGroupsMock.mock.calls.at(-1)?.[0];
    expect(lastCall).toEqual({
      service: "checkout-api",
      environment: "production",
      timeWindow: "7d",
      sortBy: "last_seen",
      limit: 200,
    });
  });

  it("opens the occurrence drawer, steps across occurrences, and guards Traces and Cortex RCA pivots", () => {
    render(<ErrorsPage />);

    const timeoutBtn = screen.getByRole("button", { name: /TimeoutError/i });
    expect(timeoutBtn.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(timeoutBtn);
    expect(timeoutBtn.getAttribute("aria-expanded")).toBe("true");

    const drawer = screen.getByRole("complementary", { name: "Occurrence triage drawer" });
    expect(within(drawer).getByText("Occurrence 1 of 2")).toBeTruthy();
    expect(within(drawer).getByText("/api/v2/checkout/confirm")).toBeTruthy();
    expect(within(drawer).getByText("v2.18.4")).toBeTruthy();
    expect(within(drawer).getByText("tr_9f82a41c")).toBeTruthy();
    expect(within(drawer).getByText("usr_4410")).toBeTruthy();
    expect(within(drawer).getByText("acme-corp")).toBeTruthy();
    expect(within(drawer).getByText("evt_001")).toBeTruthy();
    expect(within(drawer).getByText(/PaymentClient\.charge/)).toBeTruthy();

    // Occurrence 1 has trace_id: View Trace and Cortex RCA are enabled
    fireEvent.click(within(drawer).getByRole("button", { name: /View Trace/i }));
    expect(navigateMock).toHaveBeenCalledWith("/traces?trace_id=tr_9f82a41c");

    fireEvent.click(within(drawer).getByRole("button", { name: /Cortex RCA/i }));
    expect(navigateMock).toHaveBeenCalledWith("/incidents?incident_id=tr_9f82a41c");

    // Step to Occurrence 2 (no trace_id and no incident_id)
    fireEvent.click(within(drawer).getByRole("button", { name: /Next/i }));
    expect(within(drawer).getByText("Occurrence 2 of 2")).toBeTruthy();
    expect(within(drawer).getByText("v2.18.3")).toBeTruthy();
    expect(within(drawer).getByText("evt_002")).toBeTruthy();
    expect(within(drawer).getByText(/PaymentClient\.retry/)).toBeTruthy();

    // View Trace is absent, Cortex RCA is disabled with explanation (never uses synthetic fingerprint)
    expect(within(drawer).queryByRole("button", { name: /View Trace/i })).toBeNull();
    const rcaButton = within(drawer).getByRole("button", { name: /Cortex RCA/i }) as HTMLButtonElement;
    expect(rcaButton.disabled).toBe(true);
    expect(within(drawer).getByText(/no incident_id or trace_id/i)).toBeTruthy();

    // Step back to Occurrence 1
    fireEvent.click(within(drawer).getByRole("button", { name: /Previous/i }));
    expect(within(drawer).getByText("Occurrence 1 of 2")).toBeTruthy();
  });

  it("supports keyboard navigation between error groups and Escape to close the drawer", () => {
    render(<ErrorsPage />);

    const timeoutBtn = screen.getByRole("button", { name: /TimeoutError/i });
    const npeBtn = screen.getByRole("button", { name: /NullPointerException/i });

    timeoutBtn.focus();
    fireEvent.keyDown(timeoutBtn, { key: "ArrowDown" });
    expect(document.activeElement).toBe(npeBtn);

    fireEvent.keyDown(npeBtn, { key: "ArrowUp" });
    expect(document.activeElement).toBe(timeoutBtn);

    fireEvent.click(timeoutBtn);
    expect(screen.getByRole("complementary", { name: "Occurrence triage drawer" })).toBeTruthy();

    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("complementary", { name: "Occurrence triage drawer" })).toBeNull();
    expect(document.activeElement).toBe(timeoutBtn);
  });
});
