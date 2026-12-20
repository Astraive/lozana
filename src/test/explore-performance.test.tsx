// @vitest-environment jsdom
import { createRef } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { EventDataGrid } from "@/components/explorer/EventDataGrid";
import { EventDetailDrawer } from "@/components/explorer/EventDetailDrawer";
import { EventDiffModal } from "@/components/explorer/EventDiffModal";
import { VirtualizedJsonView } from "@/components/explorer/VirtualizedJsonView";
import {
  ExploreQueryEditor,
  type ExploreQueryEditorHandle,
} from "@/components/lql/ExploreQueryEditor";

let mockEditorValue = "";
let mockOnBlurCallback: (() => void) | null = null;
let mockCtrlEnterCallback: (() => void) | null = null;

vi.mock("@monaco-editor/react", () => ({
  default: function MockMonacoEditor({
    value,
    defaultValue = "",
    onChange,
    onMount,
  }: {
    value?: string;
    defaultValue?: string;
    onChange?: (value: string | undefined) => void;
    onMount?: (editor: unknown, monaco: unknown) => void;
  }) {
    const initial = value ?? defaultValue;
    mockEditorValue = initial;
    return (
      <textarea
        data-testid="mock-monaco-editor"
        defaultValue={initial}
        ref={(el) => {
          if (el && onMount) {
            const fakeMonaco = {
              KeyMod: { CtrlCmd: 2048, WinCtrl: 256 },
              KeyCode: { Enter: 3, KeyM: 43 },
              languages: {
                getLanguages: () => [{ id: "lql" }],
                register: vi.fn(),
                setMonarchTokensProvider: vi.fn(),
                setLanguageConfiguration: vi.fn(),
                registerDocumentFormattingEditProvider: vi.fn(() => ({ dispose: () => {} })),
                registerCompletionItemProvider: vi.fn(() => ({ dispose: () => {} })),
                registerHoverProvider: vi.fn(() => ({ dispose: () => {} })),
                CompletionItemKind: { Keyword: 1, Function: 2, Field: 3, Operator: 4, Snippet: 5 },
                CompletionItemInsertTextRule: { InsertAsSnippet: 4 },
              },
              editor: {
                defineTheme: vi.fn(),
              },
            };
            const fakeEditor = {
              getValue: () => mockEditorValue,
              setValue: (v: string) => {
                mockEditorValue = v;
                el.value = v;
              },
              onDidBlurEditorText: (cb: () => void) => {
                mockOnBlurCallback = cb;
                return { dispose: () => {} };
              },
              addCommand: (keybinding: number, cb: () => void) => {
                if (keybinding === (fakeMonaco.KeyMod.CtrlCmd | fakeMonaco.KeyCode.Enter)) {
                  mockCtrlEnterCallback = cb;
                }
              },
            };
            onMount(fakeEditor, fakeMonaco);
          }
        }}
        onChange={(e) => {
          mockEditorValue = e.target.value;
          onChange?.(e.target.value);
        }}
        onBlur={() => {
          mockOnBlurCallback?.();
        }}
      />
    );
  },
}));

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  mockEditorValue = "";
  mockOnBlurCallback = null;
  mockCtrlEnterCallback = null;
});

function makeWideEvents(count: number) {
  return Array.from({ length: count }, (_, i) => ({
    event_id: `evt-${String(i).padStart(4, "0")}`,
    timestamp: new Date(1700000000000 + i * 1000).toISOString(),
    service: `svc-${i % 5}`,
    level: i % 10 === 0 ? "error" : "info",
    event: `http.request.${i}`,
    duration_ms: (i * 17) % 1500,
    status_code: i % 10 === 0 ? 500 : 200,
    route: `/api/v1/items/${i % 20}`,
    trace_id: `trace-${String(i).padStart(12, "0")}`,
    environment: "production",
    kind: "server",
    outcome: i % 10 === 0 ? "failure" : "success",
    method: "GET",
    host: `node-${i % 4}`,
    attrs: { region: "us-east-1", attempt: i % 3 },
  }));
}

describe("EventDataGrid virtualization", () => {
  it("bounds mounted DOM nodes for 2,000 events and uses a single scroll container", () => {
    const events = makeWideEvents(2000);
    const { container } = render(
      <EventDataGrid events={events} onSelectEvent={() => {}} onToggleDiffSelect={() => {}} />,
    );

    const scrollContainer = screen.getByTestId("event-data-grid-scroll");
    const totalDomNodes = scrollContainer.querySelectorAll("*").length;
    const dataRows = scrollContainer.querySelectorAll("tbody tr:not([aria-hidden='true'])");

    expect(dataRows.length).toBeGreaterThan(0);
    expect(dataRows.length).toBeLessThan(60);
    expect(totalDomNodes).toBeLessThan(2500);

    // Unified scroll container: Table must not wrap itself in a second overflow-auto div
    expect(scrollContainer.firstElementChild?.tagName).toBe("TABLE");
    expect(container.querySelectorAll(".overflow-auto").length).toBe(1);
  });

  it("updates visible rows when scrolled down", () => {
    const events = makeWideEvents(500);
    render(<EventDataGrid events={events} onSelectEvent={() => {}} />);

    const scrollContainer = screen.getByTestId("event-data-grid-scroll");
    expect(scrollContainer.textContent).toContain("http.request.499");
    expect(scrollContainer.textContent).not.toContain("http.request.10");

    fireEvent.scroll(scrollContainer, { target: { scrollTop: 36 * 480 } });
    expect(scrollContainer.textContent).toContain("http.request.10");
  });
});

describe("ExploreQueryEditor draft isolation", () => {
  it("does not persist on every keystroke and flushes on execute, blur, or imperative flush", () => {
    vi.useFakeTimers();
    const onPersistDraft = vi.fn();
    const onExecute = vi.fn();
    const editorRef = createRef<ExploreQueryEditorHandle>();

    render(
      <ExploreQueryEditor
        ref={editorRef}
        tabId="tab-1"
        storeQuery="from events"
        activeDatabaseConnection=""
        databaseConnections={[]}
        onDatabaseConnectionChange={() => {}}
        onPersistDraft={onPersistDraft}
        onExecute={onExecute}
        isLoading={false}
        rowCount={2000}
      />,
    );

    const textarea = screen.getByTestId("mock-monaco-editor");
    let text = "from events";
    for (const ch of " | where level = \"error\"") {
      text += ch;
      fireEvent.change(textarea, { target: { value: text } });
    }

    // Zero store writes during continuous typing
    expect(onPersistDraft).not.toHaveBeenCalled();

    // Ctrl+Enter flushes draft and executes
    act(() => {
      mockCtrlEnterCallback?.();
    });
    expect(onPersistDraft).toHaveBeenCalledTimes(1);
    expect(onPersistDraft).toHaveBeenCalledWith(text);
    expect(onExecute).toHaveBeenCalledWith(text);

    // Further typing + blur flushes once
    const updated = `${text} | take 50`;
    fireEvent.change(textarea, { target: { value: updated } });
    expect(onPersistDraft).toHaveBeenCalledTimes(1);

    fireEvent.blur(textarea);
    expect(onPersistDraft).toHaveBeenCalledTimes(2);
    expect(onPersistDraft).toHaveBeenLastCalledWith(updated);
  });

  it("renders the clickable diagnostic summary chip alongside Query failed status", () => {
    render(
      <ExploreQueryEditor
        tabId="tab-1"
        storeQuery="from events | badstage"
        submittedQuery="from events | badstage"
        serverDiagnostics={[
          {
            code: "LQL102",
            severity: "error",
            message: "unknown pipeline stage",
            primary_span: { start: 14, end: 22 },
          },
        ]}
        activeDatabaseConnection=""
        databaseConnections={[]}
        onDatabaseConnectionChange={() => {}}
        onPersistDraft={() => {}}
        onExecute={() => {}}
        isLoading={false}
        status="error"
        rowCount={0}
      />,
    );

    const summary = screen.getByTestId("lql-diagnostic-summary");
    expect(summary.textContent).toContain("1 error");
    expect(summary.textContent).toContain("Ln 1, Col 15");
    expect(screen.getByText("Query failed")).toBeTruthy();
  });

  it("preserves pagination and completeness badges alongside the diagnostic summary chip", () => {
    const baseProps = {
      tabId: "tab-1",
      storeQuery: "from events | badstage",
      submittedQuery: "from events | badstage",
      serverDiagnostics: [
        {
          code: "LQL102",
          severity: "error" as const,
          message: "unknown pipeline stage",
          primary_span: { start: 14, end: 22 },
        },
      ],
      activeDatabaseConnection: "",
      databaseConnections: [],
      onDatabaseConnectionChange: () => {},
      onPersistDraft: () => {},
      onExecute: () => {},
      isLoading: false,
      status: "ready" as const,
      rowCount: 250,
    };

    const { rerender } = render(
      <ExploreQueryEditor {...baseProps} isTruncated isIncomplete />,
    );
    expect(screen.getByTestId("lql-diagnostic-summary").textContent).toContain("1 error");
    expect(screen.getByText("250 rows")).toBeTruthy();
    expect(screen.getByText("Truncated")).toBeTruthy();

    rerender(
      <ExploreQueryEditor {...baseProps} isTruncated={false} isCompletenessUnknown isIncomplete />,
    );
    expect(screen.getByTestId("lql-diagnostic-summary").textContent).toContain("1 error");
    expect(screen.getByText("Completeness unknown")).toBeTruthy();
    expect(screen.queryByText("Truncated")).toBeNull();

    rerender(
      <ExploreQueryEditor
        {...baseProps}
        isTruncated={false}
        isCompletenessUnknown={false}
        isIncomplete
      />,
    );
    expect(screen.getByTestId("lql-diagnostic-summary").textContent).toContain("1 error");
    expect(screen.getByText("Incomplete")).toBeTruthy();
    expect(screen.queryByText("Truncated")).toBeNull();
    expect(screen.queryByText("Completeness unknown")).toBeNull();
  });
});

describe("Closed overlay early guards", () => {
  it("skips EventDetailDrawer rendering and serialization when open is false", () => {
    const stringifySpy = vi.spyOn(JSON, "stringify");
    const { container } = render(
      <EventDetailDrawer
        event={{ event_id: "evt-1", service: "api", attrs: { nested: { a: 1 } } }}
        open={false}
        onOpenChange={() => {}}
      />,
    );

    expect(container.innerHTML).toBe("");
    expect(stringifySpy).not.toHaveBeenCalled();
  });

  it("skips EventDiffModal rendering and JSON.stringify when open is false", () => {
    const stringifySpy = vi.spyOn(JSON, "stringify");
    const { container } = render(
      <EventDiffModal
        events={[
          { event_id: "evt-1", service: "api", attrs: { a: 1 } },
          { event_id: "evt-2", service: "web", attrs: { a: 2 } },
        ]}
        open={false}
        onOpenChange={() => {}}
      />,
    );

    expect(container.innerHTML).toBe("");
    expect(stringifySpy).not.toHaveBeenCalled();
  });
});

describe("VirtualizedJsonView", () => {
  it("renders only the visible slice for 2,000 events", () => {
    const rows = makeWideEvents(2000);
    render(<VirtualizedJsonView rows={rows} />);

    const scroll = screen.getByTestId("virtualized-json-scroll");
    const buttons = scroll.querySelectorAll("button");
    expect(buttons.length).toBeGreaterThan(0);
    expect(buttons.length).toBeLessThan(40);
  });

  it("defers full JSON.stringify until Copy is clicked", async () => {
    const stringifySpy = vi.spyOn(JSON, "stringify");
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText: vi.fn().mockResolvedValue(undefined) },
    });

    const rows = makeWideEvents(5);
    render(<VirtualizedJsonView rows={rows} />);
    expect(stringifySpy).not.toHaveBeenCalledWith(rows, null, 2);

    const copyBtn = screen.getByTitle("Copy to clipboard");
    await act(async () => {
      fireEvent.click(copyBtn);
    });
    expect(stringifySpy).toHaveBeenCalledWith(rows, null, 2);
  });

  it("keeps a tall expanded JSON row mounted while scrolling through it and accounts for its height in top padding", () => {
    const rows = Array.from({ length: 200 }, (_, i) => {
      const payload: Record<string, unknown> = {
        event_id: `evt-${i}`,
        service: `svc-${i % 4}`,
      };
      if (i === 0) {
        for (let k = 0; k < 60; k++) {
          payload[`field_${String(k).padStart(2, "0")}`] = `value-${k}`;
        }
      }
      return payload;
    });

    render(<VirtualizedJsonView rows={rows} />);
    const scroll = screen.getByTestId("virtualized-json-scroll");

    // Expand row 0 (60+ fields -> >1,200px tall)
    const row0Toggle = screen.getByRole("button", { name: /^\[0\]/ });
    fireEvent.click(row0Toggle);
    expect(row0Toggle.getAttribute("aria-expanded")).toBe("true");
    expect(scroll.querySelector("[data-row-index='0'] pre")?.textContent).toContain('"field_59"');

    // Scroll to 800px: a fixed 40px virtualizer would compute startIndex = floor(800/40) - 8 = 12
    // and drop row 0, even though row 0 is still overlapping the viewport.
    fireEvent.scroll(scroll, { target: { scrollTop: 800 } });

    const row0AfterMidScroll = scroll.querySelector("[data-row-index='0']");
    expect(row0AfterMidScroll).not.toBeNull();
    expect(row0AfterMidScroll?.querySelector("button")?.getAttribute("aria-expanded")).toBe("true");
    expect(row0AfterMidScroll?.querySelector("pre")?.textContent).toContain('"field_59"');

    // Scroll well past the expanded row + overscan; top spacer must include the expanded row's extra height
    fireEvent.scroll(scroll, { target: { scrollTop: 2600 } });
    expect(scroll.querySelector("[data-row-index='0']")).toBeNull();

    const firstRenderedRow = scroll.querySelector("[data-row-index]");
    expect(firstRenderedRow).not.toBeNull();
    const firstRenderedIdx = Number(firstRenderedRow?.getAttribute("data-row-index"));
    const topSpacer = screen.getByTestId("virtualized-json-top-spacer");
    const topSpacerHeight = parseInt(topSpacer.style.height, 10);
    expect(topSpacerHeight).toBeGreaterThan(firstRenderedIdx * 40 + 800);
  });

  it("uses measured DOM height for expanded rows when layout metrics are available", () => {
    const rows = makeWideEvents(100);
    const getBoundingClientRectSpy = vi
      .spyOn(HTMLElement.prototype, "getBoundingClientRect")
      .mockImplementation(function (this: HTMLElement) {
        if (this.getAttribute("data-row-index") === "0" && this.querySelector("pre")) {
          return {
            x: 0,
            y: 0,
            top: 0,
            left: 0,
            right: 800,
            bottom: 1800,
            width: 800,
            height: 1800,
            toJSON: () => ({}),
          } as DOMRect;
        }
        return {
          x: 0,
          y: 0,
          top: 0,
          left: 0,
          right: 0,
          bottom: 0,
          width: 0,
          height: 0,
          toJSON: () => ({}),
        } as DOMRect;
      });

    render(<VirtualizedJsonView rows={rows} />);
    const scroll = screen.getByTestId("virtualized-json-scroll");

    fireEvent.click(screen.getByRole("button", { name: /^\[0\]/ }));
    expect(getBoundingClientRectSpy).toHaveBeenCalled();

    // Scroll to 1500px — well beyond the ~456px estimate for a 15-field row,
    // but still inside the 1800px measured DOM height.
    fireEvent.scroll(scroll, { target: { scrollTop: 1500 } });

    const row0 = scroll.querySelector("[data-row-index='0']");
    expect(row0).not.toBeNull();
    expect(row0?.querySelector("button")?.getAttribute("aria-expanded")).toBe("true");
  });
});
