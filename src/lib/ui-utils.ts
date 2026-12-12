/**
 * Small, framework-agnostic helpers shared by the UI interaction fixes.
 * Keeping these pure makes the acceptance-criteria behaviours unit-testable
 * without a DOM test environment.
 */

/** Run handlers in order so a consumer handler can never replace an internal one. */
export function chainEventHandlers<E>(
  ...handlers: Array<((event: E) => void) | undefined>
): (event: E) => void {
  return (event) => {
    for (const handler of handlers) handler?.(event)
  }
}

/** Track overlapping locks without losing the original overflow value. */
const scrollLocks = new WeakMap<object, { count: number; original: string }>()

/** Lock scrolling on an element, restoring its previous overflow on final release. */
export function createScrollLock(
  element: { style: { overflow: string } } = document.body
): () => void {
  let state = scrollLocks.get(element)
  if (!state) {
    state = { count: 0, original: element.style.overflow }
    scrollLocks.set(element, state)
  }
  state.count++
  element.style.overflow = "hidden"
  let released = false
  return () => {
    if (released) return
    released = true
    if (--state.count === 0) {
      element.style.overflow = state.original
      const currentState = scrollLocks.get(element)
      if (currentState === state) {
        if (state.count === 0) scrollLocks.delete(element)
        else element.style.overflow = "hidden"
      } else if (currentState) {
        element.style.overflow = "hidden"
      }
    }
  }
}

/** Next index for arrow-key navigation with wraparound. -1 means "nothing focused". */
export function getArrowKeyIndex(
  key: string,
  currentIndex: number,
  count: number
): number {
  if (count <= 0) return 0
  const step =
    key === "ArrowDown" || key === "ArrowRight"
      ? 1
      : key === "ArrowUp" || key === "ArrowLeft"
      ? -1
      : 0
  if (step === 0) return currentIndex
  if (currentIndex < 0) return step > 0 ? 0 : count - 1
  return (currentIndex + step + count) % count
}

/** Recognise the Cmd/Ctrl+K command-palette shortcut. */
export function isCommandPaletteShortcut(
  event: Pick<KeyboardEvent, "key" | "metaKey" | "ctrlKey">
): boolean {
  return (event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k"
}

/** Generic, non-sensitive message for the error boundary fallback. */
export function getPublicErrorMessage(_error?: unknown): string {
  void _error
  return "Something went wrong. Please try again."
}

/** Whether a caught error boundary should clear its error state. */
export function shouldResetErrorBoundary(
  prevChildren: unknown,
  children: unknown,
  prevResetKey: unknown,
  resetKey: unknown
): boolean {
  return prevChildren !== children || prevResetKey !== resetKey
}

const INTERACTIVE_DESCENDANT_SELECTOR =
  "button, a, input, select, textarea, [role='button'], [role='link'], [contenteditable='true']"

export interface RowActivationKeyEvent {
  key: string
  target: EventTarget | null
  currentTarget: EventTarget | null
  defaultPrevented?: boolean
  preventDefault: () => void
}

/** Return true when a key event originated inside a nested interactive control. */
export function isInteractiveDescendantTarget(
  target: EventTarget | null,
  currentTarget: EventTarget | null
): boolean {
  if (!target || target === currentTarget) return false
  if (typeof (target as { closest?: unknown }).closest === "function") {
    const match = (target as Element).closest(INTERACTIVE_DESCENDANT_SELECTOR)
    if (match && match !== currentTarget) return true
  }
  return false
}

/** Activate a focusable table row on Enter or Space unless a nested control owns the event. */
export function handleRowActivationKeyDown(
  event: RowActivationKeyEvent,
  onActivate: () => void
): boolean {
  if (event.defaultPrevented) return false
  if (event.key !== "Enter" && event.key !== " ") return false
  if (isInteractiveDescendantTarget(event.target, event.currentTarget)) {
    return false
  }
  event.preventDefault()
  onActivate()
  return true
}
