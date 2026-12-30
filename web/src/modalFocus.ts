export type TabTrapAction = 'container' | 'wrap' | 'native'

const FOCUSABLE_SELECTOR = [
  'a[href]',
  'area[href]',
  'button',
  'input:not([type="hidden"])',
  'select',
  'textarea',
  'iframe',
  'object',
  'embed',
  'audio[controls]',
  'video[controls]',
  'summary',
  '[contenteditable]:not([contenteditable="false"])',
  '[tabindex]',
].join(',')

export function initialFocusIndex(focusableCount: number): number {
  return focusableCount > 0 ? 0 : -1
}

export function tabTrapAction(focusableCount: number, currentIndex: number, shiftKey: boolean): TabTrapAction {
  if (focusableCount <= 0) return 'container'
  if (currentIndex < 0 || currentIndex >= focusableCount) return 'wrap'
  if (focusableCount === 1) return 'wrap'
  if (shiftKey && currentIndex === 0) return 'wrap'
  if (!shiftKey && currentIndex === focusableCount - 1) return 'wrap'
  return 'native'
}

export function tabFocusIndex(focusableCount: number, currentIndex: number, shiftKey: boolean): number {
  if (focusableCount <= 0) return -1
  if (currentIndex < 0 || currentIndex >= focusableCount) {
    return shiftKey ? focusableCount - 1 : 0
  }
  if (shiftKey) return (currentIndex - 1 + focusableCount) % focusableCount
  return (currentIndex + 1) % focusableCount
}

function isRadioInput(element: HTMLElement): element is HTMLInputElement {
  return element.tagName === 'INPUT' && (element as HTMLInputElement).type === 'radio'
}

/** Mirrors native Tab behaviour: a named radio group is one tab stop, at its checked radio. */
function keepReachableRadios(elements: HTMLElement[]): HTMLElement[] {
  const chosen = new Set<HTMLInputElement>()
  const seen = new Set<HTMLInputElement>()
  for (const element of elements) {
    if (!isRadioInput(element) || !element.name || seen.has(element)) continue
    seen.add(element)
    const group = elements.filter(
      (candidate): candidate is HTMLInputElement =>
        isRadioInput(candidate) && candidate.name === element.name && candidate.form === element.form,
    )
    chosen.add(group.find((radio) => radio.checked) ?? group[0])
  }
  return elements.filter((element) => !isRadioInput(element) || !element.name || chosen.has(element))
}

export function focusableElements(root: HTMLElement): HTMLElement[] {
  const candidates = Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter((element) => {
    if (element.hasAttribute('disabled') || element.getAttribute('aria-disabled') === 'true') return false
    if (element.hasAttribute('hidden')) return false
    if (element.tabIndex < 0) return false
    if (element.closest('[inert]')) return false
    if (element.getClientRects().length === 0) return false
    const style = window.getComputedStyle(element)
    return style.display !== 'none' && style.visibility !== 'hidden'
  })
  const reachable = keepReachableRadios(candidates)
  const positive = reachable.filter((element) => element.tabIndex > 0)
    .sort((a, b) => a.tabIndex - b.tabIndex)
  const natural = reachable.filter((element) => element.tabIndex === 0)
  return [...positive, ...natural]
}

// Shared by every Modal instance. Modals are teleported outside #app, so #app is made
// inert while at least one dialog is open and restored once the last one closes.
const openModals: symbol[] = []
let backgroundLocked = false
let appHadInert = false

function lockBackground(): void {
  if (backgroundLocked) return
  const app = document.getElementById('app')
  if (!app) return
  appHadInert = app.hasAttribute('inert')
  app.setAttribute('inert', '')
  backgroundLocked = true
}

function unlockBackground(): void {
  if (openModals.length > 0 || !backgroundLocked) return
  const app = document.getElementById('app')
  if (app && !appHadInert) app.removeAttribute('inert')
  backgroundLocked = false
}

export function registerModal(id: symbol): void {
  openModals.push(id)
  lockBackground()
}

export function unregisterModal(id: symbol): void {
  const index = openModals.lastIndexOf(id)
  if (index >= 0) openModals.splice(index, 1)
  unlockBackground()
}

export function isTopmostModal(id: symbol): boolean {
  return openModals[openModals.length - 1] === id
}
