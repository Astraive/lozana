// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";

afterEach(cleanup);

describe("TabsTrigger prop handling", () => {
  it("does not let consumer props override internal type/role/aria-selected", () => {
    render(
      <Tabs defaultValue="a">
        <TabsList>
          <TabsTrigger
            value="a"
            type="submit"
            role="button"
            aria-selected={false}
            data-testid="tab-a"
          >
            A
          </TabsTrigger>
        </TabsList>
        <TabsContent value="a">Panel A</TabsContent>
      </Tabs>,
    );

    const tab = screen.getByTestId("tab-a");
    expect(tab.getAttribute("type")).toBe("button");
    expect(tab.getAttribute("role")).toBe("tab");
    expect(tab.getAttribute("aria-selected")).toBe("true");
  });

  it("runs both the consumer onClick and the internal tab-switch handler", () => {
    const onValueChange = vi.fn();
    const consumerOnClick = vi.fn();

    render(
      <Tabs defaultValue="a" onValueChange={onValueChange}>
        <TabsList>
          <TabsTrigger value="a">A</TabsTrigger>
          <TabsTrigger value="b" onClick={consumerOnClick}>
            B
          </TabsTrigger>
        </TabsList>
        <TabsContent value="a">Panel A</TabsContent>
        <TabsContent value="b">Panel B</TabsContent>
      </Tabs>,
    );

    fireEvent.click(screen.getByRole("tab", { name: "B" }));

    expect(consumerOnClick).toHaveBeenCalledTimes(1);
    expect(onValueChange).toHaveBeenCalledTimes(1);
    expect(onValueChange).toHaveBeenCalledWith("b");
    expect(screen.getByText("Panel B")).toBeTruthy();
  });

  it("does not activate disabled tabs and activates enabled tabs on arrow-key navigation", async () => {
    render(
      <Tabs defaultValue="a">
        <TabsList>
          <TabsTrigger value="a">A</TabsTrigger>
          <TabsTrigger value="b" disabled>
            B
          </TabsTrigger>
          <TabsTrigger value="c">C</TabsTrigger>
        </TabsList>
        <TabsContent value="a">Panel A</TabsContent>
        <TabsContent value="b">Panel B</TabsContent>
        <TabsContent value="c">Panel C</TabsContent>
      </Tabs>,
    );

    const tabA = screen.getByRole("tab", { name: "A" });
    const tabB = screen.getByRole("tab", { name: "B" });
    const tabC = screen.getByRole("tab", { name: "C" });

    expect(tabB.getAttribute("aria-disabled")).toBe("true");
    fireEvent.click(tabB);
    expect(screen.getByText("Panel A")).toBeTruthy();
    expect(screen.queryByText("Panel B")).toBeNull();

    await act(async () => {
      tabA.focus();
    });
    await act(async () => {
      fireEvent.keyDown(tabA, { key: "ArrowRight" });
    });
    expect(tabA.getAttribute("aria-selected")).toBe("true");
    expect(screen.getByText("Panel A")).toBeTruthy();
    expect(screen.queryByText("Panel B")).toBeNull();

    await act(async () => {
      fireEvent.keyDown(document.activeElement!, { key: "ArrowRight" });
    });
    expect(document.activeElement).toBe(tabC);
    expect(tabC.getAttribute("aria-selected")).toBe("true");
    expect(tabC.getAttribute("tabindex")).toBe("0");
    expect(tabA.getAttribute("tabindex")).toBe("-1");
    expect(screen.getByText("Panel C")).toBeTruthy();
  });
});
