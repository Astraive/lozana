// @vitest-environment jsdom
import { createRef } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { EventDataGrid } from "@/components/explorer/EventDataGrid";
import { EventDetailDrawer } from "@/components/explorer/EventDetailDrawer";
import { EventDiffModal } from "@/components/explorer/EventDiffModal";
import { VirtualizedJsonView } from "@/components/explorer/VirtualizedJsonView";
import { JsonViewer } from "@/components/common/JsonViewer";
import {
  ExploreQueryEditor,
  type ExploreQueryEditorHandle,
} from "@/components/lql/ExploreQueryEditor";

let mockEditorValue = "";
let mockOnBlurCallback: (() => void) | null = null;
let mockCtrlEnterCallback: (() => void) | null = null;

vi.mock("@monaco-editor/react", () => ({
  default: function MockMonacoEditor({
    defaultValue = "",
    onChange,
    onMount,
  }: {
    defaultValue?: string;
    onChange?: (value: string | undefined) => void;
    onMount?: (editor: unknown, monaco: unknown) => void;
  }) {
    mockEditorValue = defaultValue;
    return (
      <textarea
        data-testid="mock-monaco-editor"
        defaultValue={defaultValue}
        ref={(el) => {
          if (el && onMount) {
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
              addCommand: (_keybinding: number, cb: () => void) => {
                mockCtrlEnterCallback = cb;
              },
            };
            const fakeMonaco = {
              KeyMod: { CtrlCmd: 2048 },
              KeyCode: { Enter: 3 },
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
        theme="dark"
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

describe("JsonViewer deferred copy & bounded expansion", () => {
  it("defers JSON.stringify until Copy is clicked", async () => {
    const stringifySpy = vi.spyOn(JSON, "stringify");
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText: vi.fn().mockResolvedValue(undefined) },
    });

    const payload = { a: 1, b: { c: 2 } };
    render(<JsonViewer data={payload} />);
    expect(stringifySpy).not.toHaveBeenCalledWith(payload, null, 2);

    const copyBtn = screen.getByTitle("Copy to clipboard");
    await act(async () => {
      fireEvent.click(copyBtn);
    });
    expect(stringifySpy).toHaveBeenCalledWith(payload, null, 2);
  });

  it("bounds initial rendered items for large arrays with a Show more control", () => {
    const bigArray = Array.from({ length: 200 }, (_, i) => i);
    render(<JsonViewer data={bigArray} maxInitialItems={20} />);

    expect(screen.getByText("Show more (180 remaining)")).toBeTruthy();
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
});
