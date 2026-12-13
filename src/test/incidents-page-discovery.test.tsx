// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import IncidentsPage from "@/pages/incidents";

const { reconstructIncidentMock, getIncidentGraphMock, useIncidentsListMock } = vi.hoisted(() => ({
  reconstructIncidentMock: vi.fn(),
  getIncidentGraphMock: vi.fn(),
  useIncidentsListMock: vi.fn(),
}));

vi.mock("@/lib/api/cortex", () => ({
  reconstructIncident: reconstructIncidentMock,
  getIncidentGraph: getIncidentGraphMock,
}));

vi.mock("@/lib/hooks", () => ({
  useIncidentsList: useIncidentsListMock,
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
  useIncidentsListMock.mockReturnValue({
    data: {
      incidents: [
        {
          incident_id: "inc-42",
          title: "Checkout latency spike",
          severity: "critical",
          root_cause_service: "payments-worker",
        },
        {
          incident_id: "inc-43",
          title: "Auth token timeouts",
          severity: "high",
          root_cause_service: "auth-gateway",
        },
      ],
    },
    isLoading: false,
    isError: false,
    refetch: vi.fn(),
  });
});

describe("IncidentsPage recent incidents picker", () => {
  it("lists recent Cortex incidents and reconstructs on click", async () => {
    render(
      <MemoryRouter initialEntries={["/incidents"]}>
        <LocationDisplay />
        <Routes>
          <Route path="/incidents" element={<IncidentsPage />} />
        </Routes>
      </MemoryRouter>
    );

    expect(screen.getByText("Recent Incidents (2)")).toBeTruthy();
    expect(screen.getByText("inc-42")).toBeTruthy();
    expect(screen.getByText("Checkout latency spike")).toBeTruthy();
    expect(screen.getByText("critical")).toBeTruthy();
    expect(screen.getByText("payments-worker")).toBeTruthy();

    fireEvent.click(screen.getByText("Checkout latency spike"));

    await waitFor(() => {
      expect(screen.getByTestId("location").textContent).toBe("/incidents?incident_id=inc-42");
    });
    await waitFor(() => {
      expect(reconstructIncidentMock).toHaveBeenCalledWith("inc-42", "fast", expect.any(AbortSignal));
    });
    expect(await screen.findByTestId("incident-workbench")).toBeTruthy();
  });

  it("keeps manual incident ID entry usable when incidents list fails", async () => {
    useIncidentsListMock.mockReturnValue({
      data: undefined,
      isLoading: false,
      isError: true,
      refetch: vi.fn(),
    });

    render(
      <MemoryRouter initialEntries={["/incidents"]}>
        <Routes>
          <Route path="/incidents" element={<IncidentsPage />} />
        </Routes>
      </MemoryRouter>
    );

    expect(screen.getByText("Recent incidents unavailable")).toBeTruthy();

    fireEvent.change(screen.getByLabelText("Incident ID or trace ID"), {
      target: { value: "inc-manual" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Reconstruct" }));

    await waitFor(() => {
      expect(reconstructIncidentMock).toHaveBeenCalledWith("inc-manual", "fast", expect.any(AbortSignal));
    });
  });
});
