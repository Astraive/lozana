// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render } from "@testing-library/react";
import { Sheet, SheetClose, SheetTrigger } from "@/components/ui/sheet";

afterEach(cleanup);

describe("SheetClose", () => {
  it("still closes when the consumer passes their own onClick", () => {
    const onOpenChange = vi.fn();
    const consumerOnClick = vi.fn();
    const { getByRole } = render(
      <Sheet defaultOpen onOpenChange={onOpenChange}>
        <SheetClose onClick={consumerOnClick}>Close</SheetClose>
      </Sheet>,
    );

    fireEvent.click(getByRole("button", { name: "Close" }));

    expect(onOpenChange).toHaveBeenCalledWith(false);
    expect(consumerOnClick).toHaveBeenCalledOnce();
  });

  it("closes when no consumer onClick is supplied", () => {
    const onOpenChange = vi.fn();
    const { getByRole } = render(
      <Sheet defaultOpen onOpenChange={onOpenChange}>
        <SheetClose>Close</SheetClose>
      </Sheet>,
    );

    fireEvent.click(getByRole("button", { name: "Close" }));

    expect(onOpenChange).toHaveBeenCalledWith(false);
  });
});

describe("SheetTrigger", () => {
  it("still opens when the consumer passes their own onClick", () => {
    const onOpenChange = vi.fn();
    const consumerOnClick = vi.fn();
    const { getByRole } = render(
      <Sheet onOpenChange={onOpenChange}>
        <SheetTrigger onClick={consumerOnClick}>Open</SheetTrigger>
      </Sheet>,
    );

    fireEvent.click(getByRole("button", { name: "Open" }));

    expect(onOpenChange).toHaveBeenCalledWith(true);
    expect(consumerOnClick).toHaveBeenCalledOnce();
  });
});
