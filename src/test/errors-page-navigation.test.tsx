// @vitest-environment jsdom
import * as React from "react"
import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type * as ReactRouterDOM from "react-router-dom"
import ErrorsPage from "@/pages/errors"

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
}))

vi.mock("react-router-dom", async (importOriginal) => {
  const actual = await importOriginal<typeof ReactRouterDOM>()
  return { ...actual, useNavigate: () => navigateMock }
})

vi.mock("@/lib/hooks", () => ({
  useErrorGroups: useErrorGroupsMock,
  useErrorOccurrences: useErrorOccurrencesMock,
  useDistinctServices: useDistinctServicesMock,
  useDistinctEnvironments: useDistinctEnvironmentsMock,
}))

afterEach(() => {
  cleanup()
})

beforeEach(() => {
  vi.clearAllMocks()
  useDistinctServicesMock.mockReturnValue({ data: ["checkout-api"], isLoading: false, isError: false })
  useDistinctEnvironmentsMock.mockReturnValue({ data: ["production"], isLoading: false, isError: false })
  useErrorGroupsMock.mockReturnValue({
    data: {
      rows: [
        {
          service: "checkout-api",
          "error.type": "TypeError",
          "error.code": "ERR_500",
          sample_message: "request failed",
          event_count: 142,
          first_seen: "2026-11-20T08:00:00.000Z",
          last_seen: "2026-11-20T09:00:00.000Z",
        },
      ],
    },
    isLoading: false,
    isError: false,
  })
  useErrorOccurrencesMock.mockReturnValue({
    data: {
      rows: [
        {
          event_id: "evt_01",
          service: "checkout-api",
          "error.type": "TypeError",
          "error.code": "ERR_500",
          "error.message": "request failed",
          timestamp: "2026-11-20T09:00:00.000Z",
          trace_id: "tr_abc123",
        },
      ],
    },
    isLoading: false,
    isError: false,
  })
})

describe("Errors page Explore navigation", () => {
  it("navigates once with the encoded service, error.type, and error.code query when the action is clicked", () => {
    render(<ErrorsPage />)

    fireEvent.click(screen.getByRole("button", { name: /TypeError/i }))
    fireEvent.click(screen.getByRole("button", { name: /Query Events in Explore/i }))

    const query =
      'from events | where service = "checkout-api" and (level = "error" or level = "fatal") and error.type = "TypeError" and error.code = "ERR_500" | sort timestamp desc | limit 50'
    expect(navigateMock).toHaveBeenCalledTimes(1)
    expect(navigateMock).toHaveBeenCalledWith(`/explore?q=${encodeURIComponent(query)}`)
  })
})
