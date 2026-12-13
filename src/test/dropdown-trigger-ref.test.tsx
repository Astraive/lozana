// @vitest-environment jsdom
import * as React from "react";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";

afterEach(cleanup);

describe("DropdownMenuTrigger render ref forwarding", () => {
  it("preserves both the render element ref and the forwarded trigger ref", () => {
    const childRef = vi.fn();
    const triggerRef = vi.fn();

    render(
      <DropdownMenu>
        <DropdownMenuTrigger ref={triggerRef} render={<Button ref={childRef} />}>
          Actions
        </DropdownMenuTrigger>
      </DropdownMenu>,
    );

    const button = screen.getByRole("button", { name: "Actions" });
    expect(childRef).toHaveBeenCalledTimes(1);
    expect(childRef).toHaveBeenCalledWith(button);
    expect(triggerRef).toHaveBeenCalledTimes(1);
    expect(triggerRef).toHaveBeenCalledWith(button);
  });

  it("updates object refs on the render element and trigger, and clears them on unmount", () => {
    const childRefObject: React.RefObject<HTMLButtonElement | null> = { current: null };
    const triggerRefObject: React.RefObject<HTMLButtonElement | null> = { current: null };

    const { unmount } = render(
      <DropdownMenu>
        <DropdownMenuTrigger ref={triggerRefObject} render={<Button ref={childRefObject} />}>
          Actions
        </DropdownMenuTrigger>
      </DropdownMenu>,
    );

    const button = screen.getByRole("button", { name: "Actions" });
    expect(childRefObject.current).toBe(button);
    expect(triggerRefObject.current).toBe(button);

    unmount();
    expect(childRefObject.current).toBeNull();
    expect(triggerRefObject.current).toBeNull();
  });
});
