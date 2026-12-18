/**
 * Board display preferences kept in localStorage (PRD F-13 / F-21 / F-22 / F-40).
 *
 * Standalone helpers so the `···` settings menu, the shortcuts (`Shift+Q`, `Shift+G`,
 * `⌘\`) and the canvas read and write the same keys, and tests can pass a stub storage.
 * Defaults follow PRD F-13: quick create on, grid off, precise selection off, show size on,
 * show toolbar on.
 */
import {
  defaultBrushSettings,
  normalizeBrushSettings,
  type BrushSettings,
} from './boardBrush'

export const BOARD_PREF_KEYS = {
  quickCreate: 'zhixu.board.quickCreate',
  gridBackground: 'zhixu.board.gridBackground',
  preciseSelection: 'zhixu.board.preciseSelection',
  showSize: 'zhixu.board.showSize',
  showToolbar: 'zhixu.board.showToolbar',
} as const

export type BoardPrefKey = keyof typeof BOARD_PREF_KEYS

export const BOARD_PREF_DEFAULTS: Record<BoardPrefKey, boolean> = {
  quickCreate: true,
  gridBackground: false,
  preciseSelection: false,
  showSize: true,
  showToolbar: true,
}

type StorageLike = Pick<Storage, 'getItem' | 'setItem'>

function defaultStorage(): StorageLike | null {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null
  } catch {
    return null
  }
}

function parseBool(raw: string | null | undefined, fallback: boolean): boolean {
  if (raw === '0' || raw === 'false' || raw === 'off') return false
  if (raw === '1' || raw === 'true' || raw === 'on') return true
  return fallback
}

export function readBoardPref(key: BoardPrefKey, storage: StorageLike | null = defaultStorage()): boolean {
  try {
    return parseBool(storage?.getItem(BOARD_PREF_KEYS[key]), BOARD_PREF_DEFAULTS[key])
  } catch {
    return BOARD_PREF_DEFAULTS[key]
  }
}

export function writeBoardPref(key: BoardPrefKey, value: boolean, storage: StorageLike | null = defaultStorage()): void {
  try {
    storage?.setItem(BOARD_PREF_KEYS[key], value ? '1' : '0')
  } catch {
    /* localStorage may be unavailable in private mode */
  }
}

export function readQuickCreatePref(storage: StorageLike | null = defaultStorage()): boolean {
  return readBoardPref('quickCreate', storage)
}

export function writeQuickCreatePref(visible: boolean, storage: StorageLike | null = defaultStorage()): void {
  writeBoardPref('quickCreate', visible, storage)
}

export function readGridPref(storage: StorageLike | null = defaultStorage()): boolean {
  return readBoardPref('gridBackground', storage)
}

export function writeGridPref(visible: boolean, storage: StorageLike | null = defaultStorage()): void {
  writeBoardPref('gridBackground', visible, storage)
}

export function readPreciseSelectionPref(storage: StorageLike | null = defaultStorage()): boolean {
  return readBoardPref('preciseSelection', storage)
}

export function writePreciseSelectionPref(value: boolean, storage: StorageLike | null = defaultStorage()): void {
  writeBoardPref('preciseSelection', value, storage)
}

export function readShowSizePref(storage: StorageLike | null = defaultStorage()): boolean {
  return readBoardPref('showSize', storage)
}

export function writeShowSizePref(value: boolean, storage: StorageLike | null = defaultStorage()): void {
  writeBoardPref('showSize', value, storage)
}

export function readShowToolbarPref(storage: StorageLike | null = defaultStorage()): boolean {
  return readBoardPref('showToolbar', storage)
}

export function writeShowToolbarPref(value: boolean, storage: StorageLike | null = defaultStorage()): void {
  writeBoardPref('showToolbar', value, storage)
}

/** The brush sub-tool and its two pens' colour / thickness (PRD F-58, F-59). */
const BRUSH_PREF_KEY = 'zhixu.board.brush'

export function readBrushSettingsPref(storage: StorageLike | null = defaultStorage()): BrushSettings {
  try {
    const raw = storage?.getItem(BRUSH_PREF_KEY)
    return normalizeBrushSettings(raw ? JSON.parse(raw) : null)
  } catch {
    return defaultBrushSettings()
  }
}

export function writeBrushSettingsPref(value: BrushSettings, storage: StorageLike | null = defaultStorage()): void {
  try {
    storage?.setItem(BRUSH_PREF_KEY, JSON.stringify(normalizeBrushSettings(value)))
  } catch {
    /* localStorage may be unavailable in private mode */
  }
}
