// @vitest-environment jsdom
import { createElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { EventDataGrid, getEventRowId } from "@/components/explorer/EventDataGrid";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("EventDataGrid copy-success feedback id", () => {
  it("uses the row index as a stable id when the event has no event_id", () => {
    const event = { service: "checkout", message: "no id here" };

    // The rendered row id and the id set by the copy handler are both derived
    // from this helper, so they must agree for id-less events.
    expect(getEventRowId(event, 3)).toBe("3");
    expect(getEventRowId(event, 3)).toBe(getEventRowId(event, 3));
  });

  it("does not depend on Math.random for id-less events", () => {
    const random = vi.spyOn(Math, "random").mockReturnValue(0.123456789);
    try {
      const event = { service: "payments" };
      // Previously copyEventJson used `String(event.event_id || Math.random())`,
      // which could never equal the rendered `String(evt.event_id || idx)`.
      expect(getEventRowId(event, 7)).toBe("7");
    } finally {
      random.mockRestore();
    }
  });

  it("prefers a real event_id when one is present", () => {
    expect(getEventRowId({ event_id: "evt-42" }, 1)).toBe("evt-42");
  });
});

describe("EventDataGrid copy-success timer", () => {
  it("keeps the later copy indicated for its full 1500ms interval", async () => {
    vi.useFakeTimers();
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText: vi.fn().mockResolvedValue(undefined) },
    });
    const { container } = render(
      createElement(EventDataGrid, {
        events: [{ event_id: "evt-1", service: "api" }],
        onSelectEvent: () => {},
      }),
    );
    const copyButton = screen.getByTitle("Copy JSON");
    const isCopied = () => container.querySelector(".lucide-check") !== null;

    await act(async () => {
      fireEvent.click(copyButton);
    });
    expect(isCopied()).toBe(true);

    await act(async () => {
      vi.advanceTimersByTime(1000);
      fireEvent.click(copyButton);
    });
    await act(async () => {
      vi.advanceTimersByTime(500);
    });
    expect(isCopied()).toBe(true);

    await act(async () => {
      vi.advanceTimersByTime(999);
    });
    expect(isCopied()).toBe(true);
    await act(async () => {
      vi.advanceTimersByTime(1);
    });
    expect(isCopied()).toBe(false);
  });

  it("clears a pending reset timer on unmount", async () => {
    vi.useFakeTimers();
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText: vi.fn().mockResolvedValue(undefined) },
    });
    const clearTimeoutSpy = vi.spyOn(globalThis, "clearTimeout");
    const { unmount } = render(
      createElement(EventDataGrid, {
        events: [{ event_id: "evt-1", service: "api" }],
        onSelectEvent: () => {},
      }),
    );

    await act(async () => {
      fireEvent.click(screen.getByTitle("Copy JSON"));
    });
    const clearCallsBeforeUnmount = clearTimeoutSpy.mock.calls.length;

    unmount();
    expect(clearTimeoutSpy.mock.calls.length).toBeGreaterThan(clearCallsBeforeUnmount);
  });

  it("ignores a stale clipboard write that resolves after a newer copy", async () => {
    vi.useFakeTimers();
    let resolveFirstWrite!: () => void;
    const writeText = vi
      .fn()
      .mockImplementationOnce(
        () =>
          new Promise<void>((resolve) => {
            resolveFirstWrite = resolve;
          }),
      )
      .mockResolvedValueOnce(undefined);
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText },
    });
    const { container } = render(
      createElement(EventDataGrid, {
        events: [{ event_id: "evt-1", service: "api" }],
        onSelectEvent: () => {},
      }),
    );
    const copyButton = screen.getByTitle("Copy JSON");

    await act(async () => {
      fireEvent.click(copyButton);
    });
    await act(async () => {
      vi.advanceTimersByTime(500);
      fireEvent.click(copyButton);
    });
    await act(async () => {
      vi.advanceTimersByTime(500);
      resolveFirstWrite();
    });
    await act(async () => {
      vi.advanceTimersByTime(1000);
    });

    expect(container.querySelector(".lucide-check")).toBeNull();
  });
});

describe("EventDataGrid inline cell filters", () => {
  it("invokes onFilterByValue with include and exclude operators without selecting the row", () => {
    const onSelectEvent = vi.fn();
    const onFilterByValue = vi.fn();

    render(
      createElement(EventDataGrid, {
        events: [
          {
            event_id: "evt-1",
            timestamp: "2026-12-11T14:22:09.412Z",
            service: "checkout-api",
            level: "error",
            status_code: 500,
            attrs: { nested: true },
          },
        ],
        columns: ["service", "status_code", "attrs"],
        onSelectEvent,
        onFilterByValue,
      }),
    );

    fireEvent.click(screen.getByRole("button", { name: "Include service = checkout-api" }));
    expect(onFilterByValue).toHaveBeenCalledWith("service", "=", "checkout-api");
    expect(onSelectEvent).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Exclude status_code != 500" }));
    expect(onFilterByValue).toHaveBeenCalledWith("status_code", "!=", "500");
    expect(onSelectEvent).not.toHaveBeenCalled();

    // Non-scalar object columns must not render filter buttons
    expect(screen.queryByRole("button", { name: /Include attrs/ })).toBeNull();

    // Clicking the row itself still selects the event
    fireEvent.click(screen.getByText("checkout-api"));
    expect(onSelectEvent).toHaveBeenCalledTimes(1);
  });
});
