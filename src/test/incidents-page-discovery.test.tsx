// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import IncidentsPage from "@/pages/incidents";

const { reconstructIncidentMock, getIncidentGraphMock, getIncidentsListMock } = vi.hoisted(() => ({
  reconstructIncidentMock: vi.fn(),
  getIncidentGraphMock: vi.fn(),
  getIncidentsListMock: vi.fn(),
}));

vi.mock("@/lib/api/cortex", () => ({
  reconstructIncident: reconstructIncidentMock,
  getIncidentGraph: getIncidentGraphMock,
  getIncidentsList: getIncidentsListMock,
}));

vi.mock("@/components/cortex/IncidentWorkbench", () => ({
  IncidentWorkbench: () => <div data-testid="incident-workbench" />,
}));

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

function LocationDisplay() {
  const location = useLocation();
  return <output data-testid="location">{`${location.pathname}${location.search}`}</output>;
}

afterEach(cleanup);

beforeEach(() => {
  vi.clearAllMocks();
  reconstructIncidentMock.mockResolvedValue({ incident_id: "inc-42" });
  getIncidentGraphMock.mockResolvedValue({ incident_id: "inc-42", nodes: [], edges: [] });
  getIncidentsListMock.mockResolvedValue({
    incidents: [
      {
        id: "inc-42",
        timestamp: "2026-06-01T14:22:00Z",
        status: "active",
        severity: "critical",
        primary_service: "payments-worker",
        affected_services: ["payments-worker", "checkout-api"],
        created_at: "2026-06-01T14:22:00Z",
      },
      {
        id: "inc-43",
        timestamp: "2026-06-01T14:00:00Z",
        status: "active",
        severity: "high",
        primary_service: "auth-gateway",
        affected_services: ["auth-gateway"],
        created_at: "2026-06-01T14:00:00Z",
      },
    ],
    total: 2,
  });
});

describe("IncidentsPage incident queue discovery", () => {
  it("lists recent Cortex incidents and reconstructs on click", async () => {
    render(
      <MemoryRouter initialEntries={["/incidents"]}>
        <LocationDisplay />
        <Routes>
          <Route path="/incidents" element={<IncidentsPage />} />
        </Routes>
      </MemoryRouter>
    );

    expect(await screen.findByText("inc-42")).toBeTruthy();
    expect(screen.getByText("payments-worker")).toBeTruthy();
    expect(screen.getByText("inc-43")).toBeTruthy();
    expect(screen.getByText("auth-gateway")).toBeTruthy();

    fireEvent.click(screen.getByText("inc-42"));

    await waitFor(() => {
      expect(screen.getByTestId("location").textContent).toBe("/incidents?incident_id=inc-42");
    });
    await waitFor(() => {
      expect(reconstructIncidentMock).toHaveBeenCalledWith("inc-42", "fast", expect.any(AbortSignal));
    });
    expect(await screen.findByTestId("incident-workbench")).toBeTruthy();
  });

  it("keeps manual incident ID entry usable when incidents list fails", async () => {
    getIncidentsListMock.mockRejectedValue(new Error("network error"));

    render(
      <MemoryRouter initialEntries={["/incidents"]}>
        <Routes>
          <Route path="/incidents" element={<IncidentsPage />} />
        </Routes>
      </MemoryRouter>
    );

    expect(
      await screen.findByText(/Unable to reach Cortex incident list/i)
    ).toBeTruthy();

    fireEvent.change(screen.getByLabelText("Incident ID or trace ID"), {
      target: { value: "inc-manual" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Reconstruct" }));

    await waitFor(() => {
      expect(reconstructIncidentMock).toHaveBeenCalledWith("inc-manual", "fast", expect.any(AbortSignal));
    });
  });
});
