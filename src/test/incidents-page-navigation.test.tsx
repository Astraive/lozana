// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { MemoryRouter, Route, Routes } from "react-router-dom"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import IncidentsPage from "@/pages/incidents"
import { ApiError } from "@/lib/api/errors"

const { reconstructIncidentMock, getIncidentGraphMock, getIncidentsListMock } = vi.hoisted(() => ({
  reconstructIncidentMock: vi.fn(),
  getIncidentGraphMock: vi.fn(),
  getIncidentsListMock: vi.fn(),
}))

vi.mock("@/lib/api/cortex", () => ({
  reconstructIncident: reconstructIncidentMock,
  getIncidentGraph: getIncidentGraphMock,
  getIncidentsList: getIncidentsListMock,
}))

vi.mock("@/components/cortex/IncidentWorkbench", () => ({
  IncidentWorkbench: ({
    reconstruction,
    graphError,
  }: {
    reconstruction?: { incident_id?: string };
    graphError?: string | null;
  }) => (
    <div data-testid="incident-workbench" data-incident-id={reconstruction?.incident_id ?? ""}>
      {graphError ? <span data-testid="inline-graph-error">{graphError}</span> : null}
    </div>
  ),
}))

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

afterEach(cleanup)

beforeEach(() => {
  vi.clearAllMocks()
  reconstructIncidentMock.mockResolvedValue({ incident_id: "INC-1" })
  getIncidentGraphMock.mockResolvedValue({ incident_id: "INC-1", nodes: [], edges: [] })
  getIncidentsListMock.mockResolvedValue({ incidents: [], total: 0 })
})

describe("Incidents page URL navigation", () => {
  it("resets the incident input while preserving reconstruction mode", async () => {
    render(
      <MemoryRouter initialEntries={["/incidents?incident_id=INC-1"]}>
        <Routes>
          <Route path="/incidents" element={<IncidentsPage />} />
        </Routes>
      </MemoryRouter>
    )

    await waitFor(() => {
      expect(reconstructIncidentMock).toHaveBeenCalledWith("INC-1", "fast", expect.any(AbortSignal))
    })

    fireEvent.change(screen.getByLabelText("Reconstruction mode"), {
      target: { value: "deep" },
    })
    await waitFor(() => {
      expect(reconstructIncidentMock).toHaveBeenCalledWith("INC-1", "deep", expect.any(AbortSignal))
    })
    await waitFor(() => {
      expect(
        (screen.getByRole("button", { name: "Reconstruct" }) as HTMLButtonElement).disabled
      ).toBe(false)
    })

    fireEvent.change(screen.getByLabelText("Incident ID or trace ID"), {
      target: { value: "INC-2" },
    })
    fireEvent.click(screen.getByRole("button", { name: "Reconstruct" }))

    await waitFor(() => {
      expect(reconstructIncidentMock).toHaveBeenCalledWith("INC-2", "deep", expect.any(AbortSignal))
    })
    expect((screen.getByLabelText("Incident ID or trace ID") as HTMLInputElement).value).toBe(
      "INC-2"
    )
    expect((screen.getByLabelText("Reconstruction mode") as HTMLSelectElement).value).toBe(
      "deep"
    )
  })

  it("loads the incident queue automatically and opens the clicked incident", async () => {
    getIncidentsListMock.mockResolvedValue({
      incidents: [
        {
          id: "inc-4082",
          timestamp: "2026-06-01T14:22:00Z",
          status: "active",
          severity: "critical",
          primary_service: "payments-db",
          affected_services: ["payments-db", "checkout-api"],
          created_at: "2026-06-01T14:22:00Z",
        },
        {
          id: "inc-4079",
          timestamp: "2026-06-01T14:00:00Z",
          status: "active",
          severity: "high",
          primary_service: "checkout-api",
          affected_services: ["checkout-api"],
          created_at: "2026-06-01T14:00:00Z",
        },
      ],
      total: 2,
    })
    reconstructIncidentMock.mockResolvedValue({ incident_id: "inc-4082" })

    render(
      <MemoryRouter initialEntries={["/incidents"]}>
        <Routes>
          <Route path="/incidents" element={<IncidentsPage />} />
        </Routes>
      </MemoryRouter>
    )

    await waitFor(() => {
      expect(screen.getByText("inc-4082")).toBeTruthy()
      expect(screen.getByText("inc-4079")).toBeTruthy()
    })

    fireEvent.click(screen.getByText("inc-4082"))

    await waitFor(() => {
      expect(reconstructIncidentMock).toHaveBeenCalledWith("inc-4082", "fast", expect.any(AbortSignal))
      expect(screen.getByTestId("incident-workbench").getAttribute("data-incident-id")).toBe("inc-4082")
    })
  })

  it("renders IncidentWorkbench with inline graph fallback when getIncidentGraph returns 404", async () => {
    reconstructIncidentMock.mockResolvedValue({ incident_id: "inc-404-graph" })
    getIncidentGraphMock.mockRejectedValue(new ApiError("Not Found", 404, "not found"))

    render(
      <MemoryRouter initialEntries={["/incidents?incident_id=inc-404-graph"]}>
        <Routes>
          <Route path="/incidents" element={<IncidentsPage />} />
        </Routes>
      </MemoryRouter>
    )

    await waitFor(() => {
      expect(screen.getByTestId("incident-workbench")).toBeTruthy()
    })
    expect(screen.getByTestId("inline-graph-error").textContent).toContain("404")
  })

  it("degrades gracefully when GET /incidents returns 404 while keeping manual entry functional", async () => {
    getIncidentsListMock.mockRejectedValue(new ApiError("Not Found", 404, "not found"))
    reconstructIncidentMock.mockResolvedValue({ incident_id: "inc-manual" })

    render(
      <MemoryRouter initialEntries={["/incidents"]}>
        <Routes>
          <Route path="/incidents" element={<IncidentsPage />} />
        </Routes>
      </MemoryRouter>
    )

    await waitFor(() => {
      expect(screen.getByText(/GET \/incidents/)).toBeTruthy()
    })

    fireEvent.change(screen.getByLabelText("Incident ID or trace ID"), {
      target: { value: "inc-manual" },
    })
    fireEvent.click(screen.getByRole("button", { name: "Reconstruct" }))

    await waitFor(() => {
      expect(reconstructIncidentMock).toHaveBeenCalledWith("inc-manual", "fast", expect.any(AbortSignal))
    })
  })

  it("supports j/k/Enter keyboard navigation in the incident queue", async () => {
    getIncidentsListMock.mockResolvedValue({
      incidents: [
        {
          id: "inc-first",
          timestamp: "2026-06-01T14:22:00Z",
          status: "active",
          severity: "critical",
          primary_service: "payments-db",
          affected_services: ["payments-db"],
          created_at: "2026-06-01T14:22:00Z",
        },
        {
          id: "inc-second",
          timestamp: "2026-06-01T14:00:00Z",
          status: "resolved",
          severity: "medium",
          primary_service: "orders-worker",
          affected_services: ["orders-worker"],
          created_at: "2026-06-01T14:00:00Z",
        },
      ],
      total: 2,
    })
    reconstructIncidentMock.mockResolvedValue({ incident_id: "inc-second" })

    render(
      <MemoryRouter initialEntries={["/incidents"]}>
        <Routes>
          <Route path="/incidents" element={<IncidentsPage />} />
        </Routes>
      </MemoryRouter>
    )

    await waitFor(() => {
      expect(screen.getByText("inc-first")).toBeTruthy()
    })

    fireEvent.keyDown(window, { key: "j" })
    fireEvent.keyDown(window, { key: "j" })
    fireEvent.keyDown(window, { key: "Enter" })

    await waitFor(() => {
      expect(reconstructIncidentMock).toHaveBeenCalledWith("inc-second", "fast", expect.any(AbortSignal))
    })
  })
})
