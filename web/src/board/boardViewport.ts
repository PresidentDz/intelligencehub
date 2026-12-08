/**
 * One pointer state for the canvas and the Konva engine.
 *
 * Konva only gives `getPointerPosition` to a mouse move it delivers itself, and it delivers
 * moves only to the Konva node under the pointer. While a drag leaves the object (a marquee,
 * a connection end, a resize handle) that is not enough. The canvas keeps the last screen
 * point from a native `mousemove` of the window here, and the engine reads it for hit tests,
 * presses and moves. Kept outside the `.vue` files of the board on purpose, see
 * `boardInteraction.ts`.
 */
import type { Point } from './boardModel'

let point: Point | null = null
/** The native client coordinates of the last event over a board canvas. */
let client: Point | null = null
let isDown = false

export function setPointerScreen(next: Point | null): void {
  point = next
}

export function pointerScreen(): Point | null {
  return point
}

export function setPointerClient(next: Point | null): void {
  client = next
}

export function pointerClient(): Point | null {
  return client
}

/** Rewrites a point of the stage container into Konva's pointer event shape. */
export function pointerEventFor(point: Point): MouseEvent {
  return {
    type: 'mousemove',
    clientX: point.x,
    clientY: point.y,
    touches: undefined,
    pointerId: undefined,
  } as unknown as MouseEvent
}

export function setPointerDown(value: boolean): void {
  isDown = value
}

export function pointerDown(): boolean {
  return isDown
}
