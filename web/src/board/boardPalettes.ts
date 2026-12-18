/**
 * Palettes and style patches of the floating toolbars (PRD F-24, F-25, F-41, F-42, F-43).
 *
 * Pure data and pure functions: the toolbar components render these lists and the unit
 * tests check every colour, the border presets and the keys written to `style`.
 */
import {
  isNoColor,
  STICKY_COLORS,
  type BoardNode,
  type BoardStrokeStyle,
  type BoardTextAlign,
} from './boardModel'

/** The eight font sizes of PRD F-41 / F-25 (also shared by the font-size shortcuts). */
export const FONT_SIZE_OPTIONS = [12, 14, 18, 24, 36, 48, 72, 96] as const

/** F-24 ①: two rows of nine; the first cell is 「无」 (null). Row 1 then row 2. */
export const FILL_PALETTE: (string | null)[] = [
  null, '#FFFFFF', '#F5F5F5', '#EAE2FE', '#F0F4FC', '#D6DCF3', '#DFF5E5', '#FEF1CE', '#FEE3E2',
  '#000000', '#646A73', '#BBBFC4', '#8569CB', '#5178C6', '#5263A5', '#509863', '#D4B45B', '#D25D5A',
]
/** The 17 fill colours without 「无」 (also the connector colour palette of F-36). */
export const FILL_COLORS = FILL_PALETTE.filter((color): color is string => color != null)
export const CONNECTOR_COLORS = FILL_COLORS

/** F-24 ②: border colours — 无 + 11 colours. */
export const BORDER_PALETTE: (string | null)[] = [
  null, '#000000', '#646A73', '#DEE0E3', '#EFF0F1', '#FFFFFF', '#8569CB', '#5178C6',
  '#5263A5', '#509863', '#D4B45B', '#D25D5A',
]
export const BORDER_COLORS = BORDER_PALETTE.filter((color): color is string => color != null)

export interface BorderStyleOption {
  id: BoardStrokeStyle
  label: string
}

export const BORDER_STYLES: BorderStyleOption[] = [
  { id: 'none', label: '无' },
  { id: 'solid', label: '实线' },
  { id: 'dashed', label: '虚线' },
  { id: 'dotted', label: '点线' },
]

export interface BorderWidthOption {
  value: number
  label: string
  title: string
}

export const BORDER_WIDTHS: BorderWidthOption[] = [
  { value: 1, label: '极细', title: '极细 1px' },
  { value: 2, label: '细', title: '细 2px' },
  { value: 3, label: '中', title: '中 3px' },
  { value: 4, label: '粗', title: '粗 4px' },
]

/** F-24 ③: the nine text colours. */
export const TEXT_COLORS = [
  '#1F2329', '#8F959E', '#FFFFFF', '#8569CB', '#5178C6', '#509863', '#D4B45B', '#D48E5B', '#D25D5A',
]

/** F-24 ③ / B3 §7.2: 无 + 17 background colours (two rows of nine, row 1 then row 2). */
export const TEXT_BACKGROUND_PALETTE: (string | null)[] = [
  null, '#FFFFFF', '#F2F3F5', '#E0D9F2', '#C5D2EC', '#ABD3B6', '#F3EBD3', '#F3E2D3', '#F4D8D7',
  '#000000', '#BBBFC4', '#DEE0E3', '#6541BE', '#395FAD', '#3E754C', '#F0DA0F', '#C67134', '#C43936',
]
export const TEXT_BACKGROUND_COLORS = TEXT_BACKGROUND_PALETTE.filter((color): color is string => color != null)

/** F-43: the nine note colours in panel order. */
export const STICKY_PALETTE = STICKY_COLORS

export const TEXT_ALIGNS: { value: BoardTextAlign; label: string; shortcut: string }[] = [
  { value: 'left', label: '左对齐', shortcut: '⌘⇧L' },
  { value: 'center', label: '居中', shortcut: '⌘⇧E' },
  { value: 'right', label: '右对齐', shortcut: '⌘⇧R' },
]

/** Compares two colours, treating every spelling of "no colour" as equal. */
export function sameColor(a: unknown, b: unknown): boolean {
  if (isNoColor(a) && isNoColor(b)) return true
  if (isNoColor(a) || isNoColor(b)) return false
  return String(a).trim().toUpperCase() === String(b).trim().toUpperCase()
}

/** Clamps a percentage to the 10–100 range of the opacity slider (step 5). */
export function clampOpacityPercent(value: number): number {
  const number = Number.isFinite(value) ? Math.round(value / 5) * 5 : 100
  return Math.max(10, Math.min(100, number))
}

/** The opacity slider reads 0.1..1 as 10..100 %. */
export function opacityPercentOf(style: Record<string, unknown> | undefined): number {
  const raw = Number(style?.opacity)
  if (!Number.isFinite(raw) || raw <= 0) return 100
  return clampOpacityPercent(raw * 100)
}

export function fillPatch(color: string | null): Record<string, unknown> {
  return { fill: color ?? 'transparent' }
}

export function borderColorPatch(color: string | null): Record<string, unknown> {
  return { stroke: color ?? 'transparent' }
}

export function borderStylePatch(style: BoardStrokeStyle): Record<string, unknown> {
  return { strokeStyle: style }
}

export function borderWidthPatch(width: number): Record<string, unknown> {
  return { strokeWidth: width }
}

export function opacityPatch(percent: number): Record<string, unknown> {
  return { opacity: clampOpacityPercent(percent) / 100 }
}

export function textColorPatch(color: string): Record<string, unknown> {
  return { color }
}

export function textBackgroundPatch(color: string | null): Record<string, unknown> {
  return { textBackground: color ?? 'transparent' }
}

export function textColorOpacityPatch(percent: number): Record<string, unknown> {
  return { textColorOpacity: clampOpacityPercent(percent) / 100 }
}

/** The percentage shown by the text-colour opacity slider. */
export function textColorOpacityPercentOf(style: Record<string, unknown> | undefined): number {
  const raw = Number(style?.textColorOpacity)
  if (!Number.isFinite(raw) || raw <= 0) return 100
  return clampOpacityPercent(raw * 100)
}

/** The size the font-size button shows: 「自动」 for a note without a chosen size. */
export function fontSizeLabel(node: BoardNode): string {
  if (node.type === 'sticky') {
    const size = Number(node.style.fontSize)
    return Number.isFinite(size) && size > 0 ? String(size) : '自动'
  }
  const size = Number(node.style.fontSize)
  return Number.isFinite(size) && size > 0 ? String(size) : '14'
}

/** The font size a style patch writes; the text box height follows it (PRD F-25). */
export function fontSizePatch(size: number): Record<string, unknown> {
  return { fontSize: size }
}

/** The state the font-settings popover shows. */
export interface TextFormatState {
  bold: boolean
  italic: boolean
  underline: boolean
  strikethrough: boolean
  align: BoardTextAlign
}

export function textFormatOf(node: BoardNode): TextFormatState {
  const style = node.style ?? {}
  return {
    bold: style.bold === true,
    italic: style.italic === true,
    underline: style.underline === true,
    strikethrough: style.strikethrough === true || style.strike === true,
    align: style.textAlign === 'left' || style.textAlign === 'right' ? style.textAlign : 'center',
  }
}

export function toggleTextFormatPatch(state: TextFormatState, key: 'bold' | 'italic' | 'underline' | 'strikethrough'): Record<string, unknown> {
  const next = !state[key]
  return { [key]: next }
}

export function textAlignPatch(align: BoardTextAlign): Record<string, unknown> {
  return { textAlign: align }
}
