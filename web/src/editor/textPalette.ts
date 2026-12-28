/**
 * Fixed text colour / highlight palettes for Feishu parity (PRD
 * table-text-editing-feishu-parity AC-4/AC-5).
 *
 * Only these symbolic values are ever stored, in `data-text-color` /
 * `data-text-highlight` attributes. CSS in editor.css and the PDF export style
 * maps the symbols to concrete colours, so arbitrary CSS cannot reach storage.
 */

export interface TextToneOption<T extends string> {
  value: T
  label: string
  css: string
  /** Solid fill used by Word (.docx) shading, which cannot express rgba. */
  wordFill: string
}

export const TEXT_COLOR_VALUES = [
  'default',
  'gray',
  'red',
  'orange',
  'yellow',
  'green',
  'blue',
  'purple',
] as const
export type TextColorValue = (typeof TEXT_COLOR_VALUES)[number]

export const TEXT_COLOR_OPTIONS: readonly TextToneOption<TextColorValue>[] = [
  { value: 'default', label: '默认（黑）', css: '#1f2329', wordFill: '1F2329' },
  { value: 'gray', label: '灰色', css: '#646a73', wordFill: '646A73' },
  { value: 'red', label: '红色', css: '#f54a45', wordFill: 'F54A45' },
  { value: 'orange', label: '橙色', css: '#ff8800', wordFill: 'FF8800' },
  { value: 'yellow', label: '黄色', css: '#ffb800', wordFill: 'FFB800' },
  { value: 'green', label: '绿色', css: '#34c724', wordFill: '34C724' },
  { value: 'blue', label: '蓝色', css: '#3370ff', wordFill: '3370FF' },
  { value: 'purple', label: '紫色', css: '#7f3bf5', wordFill: '7F3BF5' },
]

export const TEXT_HIGHLIGHT_VALUES = [
  'white',
  'light-gray',
  'light-red',
  'light-orange',
  'light-yellow',
  'light-green',
  'light-blue',
  'light-purple',
  'dark-gray',
  'gray-blue',
  'red',
  'orange',
  'yellow',
  'green',
  'blue',
  'purple',
] as const
export type TextHighlightValue = (typeof TEXT_HIGHLIGHT_VALUES)[number]

export const TEXT_HIGHLIGHT_OPTIONS: readonly TextToneOption<TextHighlightValue>[] = [
  { value: 'white', label: '白色', css: '#ffffff', wordFill: 'FFFFFF' },
  { value: 'light-gray', label: '浅灰', css: 'rgba(239, 240, 241, .6)', wordFill: 'EFF0F1' },
  { value: 'light-red', label: '浅红', css: '#fde2e2', wordFill: 'FDE2E2' },
  { value: 'light-orange', label: '浅橙', css: '#feead2', wordFill: 'FEEAD2' },
  { value: 'light-yellow', label: '浅黄', css: '#ffffcc', wordFill: 'FFFFCC' },
  { value: 'light-green', label: '浅绿', css: '#d9f5d6', wordFill: 'D9F5D6' },
  { value: 'light-blue', label: '浅蓝', css: '#e1eaff', wordFill: 'E1EAFF' },
  { value: 'light-purple', label: '浅紫', css: '#ece2fe', wordFill: 'ECE2FE' },
  { value: 'dark-gray', label: '深灰', css: 'rgba(222, 224, 227, .7)', wordFill: 'DEE0E3' },
  { value: 'gray-blue', label: '灰蓝', css: 'rgba(187, 191, 196, .5)', wordFill: 'BBBFC4' },
  { value: 'red', label: '红色', css: '#fbbfbc', wordFill: 'FBBFBC' },
  { value: 'orange', label: '橙色', css: '#fed4a4', wordFill: 'FED4A4' },
  { value: 'yellow', label: '黄色', css: '#fffca3', wordFill: 'FFFCA3' },
  { value: 'green', label: '绿色', css: '#b7edb1', wordFill: 'B7EDB1' },
  { value: 'blue', label: '蓝色', css: '#bacefd', wordFill: 'BACEFD' },
  { value: 'purple', label: '紫色', css: '#cdb2fa', wordFill: 'CDB2FA' },
]

const TEXT_COLOR_SET = new Set<string>(TEXT_COLOR_VALUES)
const TEXT_HIGHLIGHT_SET = new Set<string>(TEXT_HIGHLIGHT_VALUES)

export function normalizeTextColor(value: unknown): TextColorValue | null {
  if (typeof value !== 'string') return null
  const token = value.trim().toLowerCase()
  return TEXT_COLOR_SET.has(token) ? (token as TextColorValue) : null
}

export function normalizeTextHighlight(value: unknown): TextHighlightValue | null {
  if (typeof value !== 'string') return null
  const token = value.trim().toLowerCase()
  return TEXT_HIGHLIGHT_SET.has(token) ? (token as TextHighlightValue) : null
}

const COLOR_BY_VALUE = new Map(TEXT_COLOR_OPTIONS.map((option) => [option.value, option]))
const HIGHLIGHT_BY_VALUE = new Map(TEXT_HIGHLIGHT_OPTIONS.map((option) => [option.value, option]))

export function textColorOption(value: unknown): TextToneOption<TextColorValue> | null {
  const token = normalizeTextColor(value)
  return token ? COLOR_BY_VALUE.get(token) ?? null : null
}

export function textHighlightOption(value: unknown): TextToneOption<TextHighlightValue> | null {
  const token = normalizeTextHighlight(value)
  return token ? HIGHLIGHT_BY_VALUE.get(token) ?? null : null
}

export function textColorCss(value: unknown): string | null {
  return textColorOption(value)?.css ?? null
}

export function textHighlightCss(value: unknown): string | null {
  return textHighlightOption(value)?.css ?? null
}

/** CSS rules shared by the PDF export host and tests. */
export function textToneCss(scope = ''): string {
  const prefix = scope ? `${scope} ` : ''
  const colorRules = TEXT_COLOR_OPTIONS.map(
    (option) => `${prefix}[data-text-color='${option.value}'] { color: ${option.css}; }`,
  )
  const highlightRules = TEXT_HIGHLIGHT_OPTIONS.map(
    (option) => `${prefix}[data-text-highlight='${option.value}'] { background-color: ${option.css}; border-radius: 2px; }`,
  )
  return [...colorRules, ...highlightRules].join('\n    ')
}
