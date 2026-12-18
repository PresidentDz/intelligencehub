/**
 * Loads the canvas engine.
 *
 * Konva and vue-konva are only needed when a board is actually shown, so they are pulled in
 * with `await import()` and land in their own chunk instead of the main one (PRD §6.7
 * risk ①, acceptance SC-7). The module is written so a type-only import never pulls the
 * engine into the main chunk.
 */

import type { Component } from 'vue'

export interface BoardEngine {
  konva: typeof import('konva')
  Stage: Component
  Layer: Component
  Group: Component
  Rect: Component
  Ellipse: Component
  Line: Component
  Text: Component
  Circle: Component
  RegularPolygon: Component
}

let enginePromise: Promise<BoardEngine> | null = null

/** Loads the engine once and reuses it afterwards. */
export function loadEngine(): Promise<BoardEngine> {
  enginePromise ??= (async () => {
    const [konvaModule, vueKonva] = await Promise.all([
      // The same instance vue-konva itself imports: a second instance of Konva would keep
      // its own stage list and its own pointer state.
      import('konva/lib/Core'),
      import('vue-konva'),
    ])
    const konva = ((konvaModule as unknown as { default?: typeof import('konva') }).default
      ?? konvaModule) as typeof import('konva')
    return {
      konva,
      Stage: vueKonva.Stage,
      Layer: vueKonva.Layer,
      Group: vueKonva.Group,
      Rect: vueKonva.Rect,
      Ellipse: vueKonva.Ellipse,
      Line: vueKonva.Line,
      Text: vueKonva.Text,
      Circle: vueKonva.Circle,
      RegularPolygon: vueKonva.RegularPolygon,
    }
  })()
  return enginePromise
}

/** True once the engine chunk has been fetched. */
export function engineLoaded(): boolean {
  return enginePromise != null
}
