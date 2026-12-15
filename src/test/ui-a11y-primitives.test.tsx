// @vitest-environment jsdom
import * as React from "react";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { LiveStatus } from "@/components/ui/live-status";
import { AsyncStateCard } from "@/components/ui/async-state-card";
import { FieldMessage, FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";

afterEach(() => {
  cleanup();
});

describe("LiveStatus primitive", () => {
  it("renders a persistent polite status container even when empty", () => {
    const { rerender } = render(<LiveStatus srOnly>{""}</LiveStatus>);
    const region = screen.getByRole("status");
    expect(region.getAttribute("aria-live")).toBe("polite");
    expect(region.getAttribute("aria-atomic")).toBe("true");
    expect(region.className).toContain("sr-only");
    expect(region.textContent).toBe("");

    rerender(<LiveStatus srOnly>Copied to clipboard</LiveStatus>);
    expect(screen.getByRole("status")).toBe(region);
    expect(region.textContent).toBe("Copied to clipboard");
  });

  it("renders an assertive alert container and aria-busy when requested", () => {
    render(
      <LiveStatus politeness="assertive" busy as="span">
        Connection lost
      </LiveStatus>
    );
    const alert = screen.getByRole("alert");
    expect(alert.tagName).toBe("SPAN");
    expect(alert.getAttribute("aria-live")).toBe("assertive");
    expect(alert.getAttribute("aria-busy")).toBe("true");
    expect(alert.textContent).toBe("Connection lost");
  });
});

describe("AsyncStateCard primitive", () => {
  it("renders role=status, aria-busy=true, and aria-hidden spinner while loading", () => {
    const { container } = render(
      <AsyncStateCard state="loading" title="Loading topology..." />
    );
    const status = screen.getByRole("status");
    expect(status.getAttribute("aria-busy")).toBe("true");
    expect(status.textContent).toContain("Loading topology...");
    const decorativeIcon = container.querySelector('[aria-hidden="true"]');
    expect(decorativeIcon).not.toBeNull();
  });

  it("renders role=alert, aria-hidden icon, and optional action on error", () => {
    const { container } = render(
      <AsyncStateCard
        state="error"
        variant="inline"
        title="Query failed"
        description="Collector returned 500"
        action={<button type="button">Retry</button>}
      />
    );
    const alert = screen.getByRole("alert");
    expect(alert.getAttribute("aria-busy")).toBeNull();
    expect(alert.textContent).toContain("Query failed");
    expect(alert.textContent).toContain("Collector returned 500");
    expect(screen.getByRole("button", { name: "Retry" })).not.toBeNull();
    expect(container.querySelector('[aria-hidden="true"]')).not.toBeNull();
  });
});

describe("FormField and FieldMessage primitives", () => {
  it("links label, input, description, and role=alert error with unique IDs", () => {
    render(
      <FormField
        label="Collector HTTP URL"
        description="Base URL for LQL queries"
        error="Enter a valid http:// or https:// URL."
        required
      >
        <Input value="bad-url" onChange={() => {}} />
      </FormField>
    );

    const input = screen.getByLabelText("Collector HTTP URL");
    const alert = screen.getByRole("alert");
    expect(input.getAttribute("aria-invalid")).toBe("true");
    expect(input.getAttribute("aria-required")).toBe("true");
    const describedBy = input.getAttribute("aria-describedby") ?? "";
    expect(describedBy).toContain(alert.id);
    expect(alert.textContent).toContain("Enter a valid http:// or https:// URL.");

    const descriptionEl = screen.getByText("Base URL for LQL queries");
    expect(describedBy).toContain(descriptionEl.id);
  });

  it("supports Textarea children and omits aria-invalid when valid", () => {
    render(
      <FormField label="Dashboard JSON">
        <Textarea value="{}" onChange={() => {}} />
      </FormField>
    );

    const textarea = screen.getByLabelText("Dashboard JSON");
    expect(textarea.getAttribute("aria-invalid")).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("renders FieldMessage standalone with role=alert and aria-hidden icon", () => {
    const { container } = render(<FieldMessage id="err-1">Invalid regex</FieldMessage>);
    const alert = screen.getByRole("alert");
    expect(alert.id).toBe("err-1");
    expect(alert.textContent).toBe("Invalid regex");
    expect(container.querySelector('[aria-hidden="true"]')).not.toBeNull();
  });
});
