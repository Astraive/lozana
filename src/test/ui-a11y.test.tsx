// @vitest-environment jsdom
import { cleanup, render } from "@testing-library/react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it } from "vitest";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { CardTitle } from "@/components/ui/card";
import { TimeRangePicker } from "@/components/common/TimeRangePicker";
import { JsonViewer } from "@/components/common/JsonViewer";

afterEach(cleanup);

describe("tabs accessibility", () => {
  it("exposes tablist/tab/tabpanel roles with wired ids and roving tabindex", () => {
    const { container } = render(
      <Tabs defaultValue="a">
        <TabsList>
          <TabsTrigger value="a">A</TabsTrigger>
          <TabsTrigger value="b">B</TabsTrigger>
        </TabsList>
        <TabsContent value="a">Panel A</TabsContent>
        <TabsContent value="b">Panel B</TabsContent>
      </Tabs>
    );

    const html = container.innerHTML;
    expect(html).toContain('role="tablist"');
    expect(html.match(/role="tab"/g)).toHaveLength(2);
    expect(html).toContain('role="tabpanel"');
    expect(html).toContain('aria-selected="true"');
    expect(html).toContain('aria-selected="false"');

    const ids = new Set(Array.from(html.matchAll(/ id="([^"]+)"/g), (m) => m[1]));
    expect(ids.size).toBeGreaterThan(0);
    for (const match of html.matchAll(/aria-controls="([^"]+)"/g)) {
      expect(ids.has(match[1])).toBe(true);
    }
    for (const match of html.matchAll(/aria-labelledby="([^"]+)"/g)) {
      expect(ids.has(match[1])).toBe(true);
    }

    // Roving tabindex: only the selected tab is in the tab sequence;
    // the active tabpanel is also focusable.
    expect(html.match(/tabindex="0"/g)).toHaveLength(2);
    expect(html.match(/tabindex="-1"/g)).toHaveLength(1);
  });
});

describe("time range picker accessibility", () => {
  it("exposes a combobox linked to a listbox", () => {
    const html = renderToStaticMarkup(
      <TimeRangePicker value="1h" onChange={() => {}} />
    );

    expect(html).toContain('role="combobox"');
    expect(html).toContain('aria-haspopup="listbox"');
    expect(html).toContain('aria-expanded="false"');
    expect(html).toContain("aria-controls=");
    expect(html).toContain("Last 1h");
  });
});

describe("json viewer accessibility", () => {
  it("uses real buttons for expanders with aria-expanded", () => {
    const html = renderToStaticMarkup(
      <JsonViewer data={{ items: [1, 2], nested: { a: 1 } }} />
    );

    expect(html).toContain('aria-expanded="true"');
    expect(html).toContain('aria-label="Toggle items"');
    expect(html).toContain('aria-label="Toggle nested"');
    expect((html.match(/<button/g) ?? []).length).toBeGreaterThanOrEqual(2);
  });

  it("reports collapsed state when expanded is false", () => {
    const html = renderToStaticMarkup(
      <JsonViewer data={{ nested: { a: 1 } }} expanded={false} />
    );
    expect(html).toContain('aria-expanded="false"');
  });
});

describe("card title heading polymorphism", () => {
  it("defaults to h3 and renders the requested heading level while preserving base classes", () => {
    const defaultHtml = renderToStaticMarkup(<CardTitle>Default Card</CardTitle>);
    expect(defaultHtml).toMatch(/^<h3 class="[^"]*text-sm font-semibold[^"]*">Default Card<\/h3>$/);

    const h2Html = renderToStaticMarkup(
      <CardTitle as="h2" className="text-base">
        Section Card
      </CardTitle>
    );
    expect(h2Html).toMatch(/^<h2 class="[^"]*text-base[^"]*">Section Card<\/h2>$/);

    const h4Html = renderToStaticMarkup(<CardTitle as="h4">Nested Card</CardTitle>);
    expect(h4Html).toMatch(/^<h4 class="[^"]*">Nested Card<\/h4>$/);
  });
});
