// @vitest-environment jsdom
import * as React from "react"
import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { Sheet, SheetContent, SheetTrigger } from "@/components/ui/sheet"
afterEach(() => {
  cleanup()
})


describe("asChild trigger props", () => {
  it("composes Sheet wrapper props, child props and handlers", () => {
    const wrapperClick = vi.fn()
    const childClick = vi.fn()
    const wrapperRef = vi.fn()
    const childRef = vi.fn()
    render(
      <Sheet>
        <SheetTrigger asChild id="sheet-trigger" title="Open sheet" className="wrapper-class" onClick={wrapperClick} ref={wrapperRef}>
          <button className="child-class" data-child-attribute="preserved" onClick={childClick} ref={childRef}>Open sheet</button>
        </SheetTrigger>
        <SheetContent>Sheet content</SheetContent>
      </Sheet>,
    )
    const trigger = screen.getByRole("button", { name: "Open sheet" })
    expect(trigger.id).toBe("sheet-trigger")
    expect(trigger.getAttribute("title")).toBe("Open sheet")
    expect(trigger.classList.contains("wrapper-class")).toBe(true)
    expect(trigger.classList.contains("child-class")).toBe(true)
    expect(trigger.classList.contains("focus-visible:ring-2")).toBe(true)
    expect(trigger.getAttribute("aria-haspopup")).toBe("dialog")
    expect(wrapperRef).toHaveBeenCalledWith(trigger)
    expect(childRef).toHaveBeenCalledWith(trigger)
    fireEvent.click(trigger)
    expect(trigger.getAttribute("data-child-attribute")).toBe("preserved")
    expect(childClick).toHaveBeenCalledOnce()
    expect(wrapperClick).toHaveBeenCalledOnce()
    expect(screen.getByText("Sheet content")).toBeTruthy()
  })

  it("defaults Sheet asChild triggers to type=button inside a form", () => {
    const onSubmit = vi.fn((event: React.FormEvent<HTMLFormElement>) => event.preventDefault())
    render(
      <form onSubmit={onSubmit}>
        <Sheet>
          <SheetTrigger asChild>
            <button>Open sheet</button>
          </SheetTrigger>
          <SheetContent>Sheet content</SheetContent>
        </Sheet>
      </form>,
    )

    const trigger = screen.getByRole("button", { name: "Open sheet" })
    expect(trigger.getAttribute("type")).toBe("button")
    fireEvent.click(trigger)

    expect(onSubmit).not.toHaveBeenCalled()
    expect(screen.getByText("Sheet content")).toBeTruthy()
  })

  it("merges Sheet focus classes with wrapper classes outside asChild", () => {
    render(
      <Sheet>
        <SheetTrigger className="wrapper-class">Open sheet</SheetTrigger>
      </Sheet>,
    )
    const trigger = screen.getByRole("button", { name: "Open sheet" })
    expect(trigger.classList.contains("wrapper-class")).toBe(true)
    expect(trigger.classList.contains("focus-visible:ring-2")).toBe(true)
  })


  it("does not open a Sheet when the child click is cancelled", () => {
    const childClick = vi.fn((event: React.MouseEvent<HTMLButtonElement>) => event.preventDefault())
    const onOpenChange = vi.fn()
    const { container } = render(
      <Sheet open={false} onOpenChange={onOpenChange}>
        <SheetTrigger asChild>
          <button id="sheet-child-trigger" onClick={childClick}>Open sheet</button>
        </SheetTrigger>
        <SheetContent>Sheet content</SheetContent>
      </Sheet>,
    )
    const trigger = container.querySelector<HTMLButtonElement>("#sheet-child-trigger")!
    fireEvent.click(trigger)
    expect(childClick).toHaveBeenCalledOnce()
    expect(onOpenChange).not.toHaveBeenCalled()
    expect(screen.queryByText("Sheet content")).toBeNull()
  })

  it("does not open a Sheet when the wrapper click is cancelled", () => {
    const wrapperClick = vi.fn((event: React.MouseEvent<HTMLButtonElement>) => event.preventDefault())
    const onOpenChange = vi.fn()
    const { container } = render(
      <Sheet open={false} onOpenChange={onOpenChange}>
        <SheetTrigger asChild id="sheet-child-trigger" onClick={wrapperClick}>
          <button>Open sheet</button>
        </SheetTrigger>
        <SheetContent>Sheet content</SheetContent>
      </Sheet>,
    )
    const trigger = container.querySelector<HTMLButtonElement>("#sheet-child-trigger")!
    fireEvent.click(trigger)
    expect(wrapperClick).toHaveBeenCalledOnce()
    expect(onOpenChange).not.toHaveBeenCalled()
    expect(screen.queryByText("Sheet content")).toBeNull()
  })


  it("does not open a DropdownMenu when a non-asChild trigger click is cancelled", () => {
    const onClick = vi.fn((event: React.MouseEvent<HTMLButtonElement>) => event.preventDefault())
    render(
      <DropdownMenu>
        <DropdownMenuTrigger onClick={onClick}>Open menu</DropdownMenuTrigger>
        <DropdownMenuContent>Menu content</DropdownMenuContent>
      </DropdownMenu>,
    )
    fireEvent.click(screen.getByRole("button", { name: "Open menu" }))
    expect(onClick).toHaveBeenCalledOnce()
    expect(screen.queryByText("Menu content")).toBeNull()
  })


  it("composes Dropdown wrapper props, handlers, classes and refs", () => {
    const wrapperClick = vi.fn()
    const childClick = vi.fn()
    const childRef = vi.fn()
    const wrapperRef = vi.fn()
    render(
      <DropdownMenu>
        <DropdownMenuTrigger asChild id="menu-trigger" title="Open menu" className="wrapper-class" onClick={wrapperClick} ref={wrapperRef}>
          <button className="child-class" data-child-attribute="preserved" onClick={childClick} ref={childRef}>Open menu</button>
        </DropdownMenuTrigger>
        <DropdownMenuContent>Menu content</DropdownMenuContent>
      </DropdownMenu>,
    )
    const trigger = screen.getByRole("button", { name: "Open menu" })
    expect(trigger.id).toBe("menu-trigger")
    expect(trigger.getAttribute("title")).toBe("Open menu")
    expect(trigger.getAttribute("data-child-attribute")).toBe("preserved")
    expect(trigger.classList.contains("wrapper-class")).toBe(true)
    expect(trigger.classList.contains("child-class")).toBe(true)
    expect(trigger.classList.contains("focus-visible:ring-2")).toBe(true)
    expect(trigger.getAttribute("aria-haspopup")).toBe("menu")
    expect(trigger.getAttribute("aria-expanded")).toBe("false")
    expect(wrapperRef).toHaveBeenCalledWith(trigger)
    expect(childRef).toHaveBeenCalledWith(trigger)
    fireEvent.click(trigger)
    expect(trigger.getAttribute("aria-expanded")).toBe("true")
    expect(childClick).toHaveBeenCalledOnce()
    expect(wrapperClick).toHaveBeenCalledOnce()
    expect(screen.getByText("Menu content")).toBeTruthy()
  })

  it("defaults Dropdown asChild triggers to type=button inside a form", () => {
    const onSubmit = vi.fn((event: React.FormEvent<HTMLFormElement>) => event.preventDefault())
    render(
      <form onSubmit={onSubmit}>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button>Open menu</button>
          </DropdownMenuTrigger>
          <DropdownMenuContent>Menu content</DropdownMenuContent>
        </DropdownMenu>
      </form>,
    )

    const trigger = screen.getByRole("button", { name: "Open menu" })
    expect(trigger.getAttribute("type")).toBe("button")
    fireEvent.click(trigger)

    expect(onSubmit).not.toHaveBeenCalled()
    expect(screen.getByText("Menu content")).toBeTruthy()
  })
})
