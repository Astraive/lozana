import type React from "react";
import { describe, expect, it, vi } from "vitest";
import { composeSheetClickHandler } from "@/components/ui/sheet";

const mouseEvent = (detail: number) => ({ detail }) as React.MouseEvent<HTMLButtonElement>;

describe("SheetTrigger consumer onClick", () => {
  it("opens the sheet and still calls a consumer-supplied onClick", () => {
    // Regression for the bug where `{...props}` was spread *after* onClick,
    // so a caller's onClick replaced the open handler and the sheet never opened.
    const onOpen = vi.fn();
    const consumerOnClick = vi.fn();
    const event = mouseEvent(1);

    const handler = composeSheetClickHandler(onOpen, consumerOnClick);
    handler(event);

    expect(onOpen).toHaveBeenCalledTimes(1);
    expect(consumerOnClick).toHaveBeenCalledTimes(1);
    expect(consumerOnClick).toHaveBeenCalledWith(event);
  });

  it("opens the sheet when no consumer onClick is supplied", () => {
    const onOpen = vi.fn();

    composeSheetClickHandler(onOpen)(mouseEvent(2));

    expect(onOpen).toHaveBeenCalledTimes(1);
  });

  it("forwards to the consumer handler before opening the sheet", () => {
    const calls: string[] = [];
    const handler = composeSheetClickHandler(
      () => calls.push("open"),
      () => calls.push("consumer"),
    );

    handler(mouseEvent(3));

    expect(calls).toEqual(["consumer", "open"]);
  });
});

