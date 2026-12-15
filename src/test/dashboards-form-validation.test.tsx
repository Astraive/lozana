// @vitest-environment jsdom
import * as React from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import DashboardsPage from "@/pages/dashboards";
import { useDashboardStore } from "@/stores/dashboard.store";

vi.mock("@/components/dashboard/DashboardGrid", () => ({
  DashboardGrid: () => <div data-testid="dashboard-grid" />,
}));

vi.mock("@/components/dashboard/VariableBar", () => ({
  VariableBar: () => <div data-testid="variable-bar" />,
}));

vi.mock("@/components/dashboard/PanelEditorModal", () => ({
  PanelEditorModal: () => null,
}));

vi.mock("sonner", () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
  },
}));

describe("DashboardsPage dialog form validation", () => {
  beforeEach(() => {
    useDashboardStore.getState().resetToPresets();
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("shows linked inline FormField error when Create Dashboard title is empty", () => {
    render(<DashboardsPage />);

    // Open dashboard switcher dropdown and click Create New Dashboard
    fireEvent.click(screen.getByRole("button", { name: /Loza System Overview/i }));
    fireEvent.click(screen.getByText(/Create New Dashboard/i));

    const titleInput = screen.getByLabelText("Title");
    expect(titleInput.getAttribute("aria-invalid")).toBeNull();

    // Submit with empty title
    fireEvent.click(screen.getByRole("button", { name: "Create Dashboard" }));

    expect(titleInput.getAttribute("aria-invalid")).toBe("true");
    const errorId = titleInput.getAttribute("aria-describedby");
    expect(errorId).toBeTruthy();
    const errorEl = document.getElementById(errorId!);
    expect(errorEl?.getAttribute("role")).toBe("alert");
    expect(errorEl?.textContent).toContain("Enter a dashboard title");

    // Typing clears the error
    fireEvent.change(titleInput, { target: { value: "Checkout SLOs" } });
    expect(titleInput.getAttribute("aria-invalid")).toBeNull();
  });

  it("shows linked inline FormField error when Import Dashboard JSON is invalid", () => {
    render(<DashboardsPage />);

    fireEvent.click(screen.getByRole("button", { name: /Loza System Overview/i }));
    fireEvent.click(screen.getByText(/Import from JSON/i));

    const jsonTextarea = screen.getByLabelText("Dashboard JSON");
    fireEvent.change(jsonTextarea, { target: { value: "{invalid json" } });
    fireEvent.click(screen.getByRole("button", { name: "Import" }));

    expect(jsonTextarea.getAttribute("aria-invalid")).toBe("true");
    const errorId = jsonTextarea.getAttribute("aria-describedby");
    expect(errorId).toBeTruthy();
    const errorEl = document.getElementById(errorId!);
    expect(errorEl?.getAttribute("role")).toBe("alert");
    expect(errorEl?.textContent).toContain("Paste a valid exported Lozana dashboard JSON object");

    // Typing clears the error
    fireEvent.change(jsonTextarea, { target: { value: '{"title":"Valid","panels":[]}' } });
    expect(jsonTextarea.getAttribute("aria-invalid")).toBeNull();
  });
});
