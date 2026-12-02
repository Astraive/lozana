import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { createElement } from "react";
import { IncidentWorkbench } from "@/components/cortex/IncidentWorkbench";
import { MOCK_CORTEX_RECONSTRUCTION } from "./fixtures/events";

function renderWorkbench(): string {
  return renderToStaticMarkup(
    createElement(IncidentWorkbench, {
      reconstruction: MOCK_CORTEX_RECONSTRUCTION,
    }),
  );
}

describe("IncidentWorkbench trace navigation", () => {
  it("keeps trace navigation unavailable when only an incident ID is known", () => {
    const markup = renderWorkbench();

    expect(markup).not.toContain("View Trace");
    expect(markup).not.toContain(`data-trace-id="${MOCK_CORTEX_RECONSTRUCTION.incident_id}"`);
  });

});
