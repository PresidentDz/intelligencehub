/**
 * The central keyboard registry of the board editor (PRD F-16, §3.5 migration table).
 *
 * Pure routing: the editor reads the browser event and its current context (edit / read,
 * typing, IME composition, how many overlays are open) and gets one action back. The same
 * table drives the shortcuts drawer (F-17) so the drawer can only list keys this module
 * really handles.
 */
export type BoardShortcutAction =
  | 'escape'
  | 'close-overlay'
  | 'tool-select'
  | 'tool-hand'
  | 'tool-rect'
  | 'tool-roundRect'
  | 'tool-ellipse'
  | 'tool-diamond'
  | 'tool-text'
  | 'tool-sticky'
  | 'tool-line'
  | 'tool-connector-polyline'
  | 'tool-brush'
  | 'tool-section'
  | 'toggle-shape-panel'
  | 'toggle-comments'
  | 'toggle-quick-create'
  | 'toggle-grid'
  | 'toggle-toolbar'
  | 'zoom-100'
  | 'zoom-fit'
  | 'zoom-selection'
  | 'search'
  | 'undo'
  | 'redo'
  | 'select-all'
  | 'copy'
  | 'copy-image'
  | 'cut'
  | 'paste'
  | 'duplicate'
  | 'delete'
  | 'copy-style'
  | 'paste-style'
  | 'flip-h'
  | 'flip-v'
  | 'lock'
  | 'group'
  | 'ungroup'
  | 'enter'
  | 'leave-group'
  | 'layer-up'
  | 'layer-down'
  | 'layer-top'
  | 'layer-bottom'
  | 'align-left'
  | 'align-center'
  | 'align-right'
  | 'align-top'
  | 'align-middle'
  | 'align-bottom'
  | 'distribute-h'
  | 'distribute-v'
  | 'bold'
  | 'italic'
  | 'underline'
  | 'strikethrough'
  | 'font-size-up'
  | 'font-size-down'
  | 'text-align-left'
  | 'text-align-center'
  | 'text-align-right'

export type LegacyShortcutKey = 'a' | 'c' | 'mod+l' | 'mod+shift+]' | 'mod+shift+['

export const LEGACY_SHORTCUT_MESSAGES: Record<LegacyShortcutKey, string> = {
  a: '全选已改为 ⌘A；A 现为折线连接线',
  c: 'C 现为评论快捷键；连接线请使用 A（折线）或 L（直线）',
  'mod+l': '锁定 / 解锁已改为 ⌘⌥L',
  'mod+shift+]': '置于顶层已改为 ⌘]',
  'mod+shift+[': '置于底层已改为 ⌘[',
}

export interface BoardKeyEvent {
  key: string
  code?: string
  /** ⌘ on macOS, Ctrl elsewhere (the primary modifier). */
  mod: boolean
  /** Raw Control key (for Ctrl+Alt distribution on every platform). */
  ctrl: boolean
  meta: boolean
  alt: boolean
  shift: boolean
}

export interface ShortcutContext {
  mode: 'edit' | 'read'
  /** Whether the account/page may edit at all (read-only accounts cannot switch to edit). */
  editable: boolean
  typing: boolean
  composing: boolean
  /** Number of overlays (menus, panels, drawers) open above the canvas. */
  overlays?: number
}

export interface ShortcutRoute {
  action: BoardShortcutAction | null
  preventDefault: boolean
  legacy?: LegacyShortcutKey
}

export function normalizeKeyEvent(event: Pick<KeyboardEvent, 'key' | 'code' | 'metaKey' | 'ctrlKey' | 'altKey' | 'shiftKey'>): BoardKeyEvent {
  return {
    key: event.key,
    code: event.code,
    mod: event.metaKey || event.ctrlKey,
    ctrl: event.ctrlKey,
    meta: event.metaKey,
    alt: event.altKey,
    shift: event.shiftKey,
  }
}

const CODE_KEYS: Record<string, string> = {
  KeyA: 'a', KeyB: 'b', KeyC: 'c', KeyD: 'd', KeyE: 'e', KeyF: 'f', KeyG: 'g', KeyH: 'h',
  KeyI: 'i', KeyJ: 'j', KeyK: 'k', KeyL: 'l', KeyM: 'm', KeyN: 'n', KeyO: 'o', KeyP: 'p',
  KeyQ: 'q', KeyR: 'r', KeyS: 's', KeyT: 't', KeyU: 'u', KeyV: 'v', KeyW: 'w', KeyX: 'x',
  KeyY: 'y', KeyZ: 'z',
  Digit0: '0', Digit1: '1', Digit2: '2', Digit3: '3', Digit4: '4', Digit5: '5', Digit6: '6',
  Digit7: '7', Digit8: '8', Digit9: '9',
  BracketLeft: '[', BracketRight: ']', Backslash: '\\', Comma: ',', Period: '.', Slash: '/',
  Enter: 'enter', NumpadEnter: 'enter', Escape: 'escape', Delete: 'delete', Backspace: 'backspace',
}

/** The physical key as a lower-case character when the layout or Option changes `key`. */
const SHIFTED_KEYS: Record<string, string> = {
  '!': '1', '@': '2', '#': '3', '$': '4', '%': '5', '^': '6', '&': '7', '*': '8', '(': '9', ')': '0',
  '}': ']', '{': '[', '+': '=', '_': '-', ':': ';', '"': "'", '<': ',', '>': '.', '?': '/', '|': '\\',
}

function baseKey(event: BoardKeyEvent): string {
  if (event.code && CODE_KEYS[event.code]) return CODE_KEYS[event.code]
  let key = event.key.toLowerCase()
  if (key === 'esc') return 'escape'
  if (key === 'del') return 'delete'
  key = SHIFTED_KEYS[key] ?? key
  return key
}

const READ_ALLOWED: ReadonlySet<BoardShortcutAction> = new Set([
  'tool-select', 'tool-hand', 'toggle-comments', 'toggle-quick-create', 'toggle-grid',
  'toggle-toolbar', 'zoom-100', 'zoom-fit', 'zoom-selection', 'search', 'select-all',
  'copy', 'copy-image',
])

const promptedLegacy = new Set<LegacyShortcutKey>()

/** One-time migration toast: the first time a legacy key is pressed returns its message. */
export function consumeLegacyPrompt(key: LegacyShortcutKey): string | null {
  if (promptedLegacy.has(key)) return null
  promptedLegacy.add(key)
  return LEGACY_SHORTCUT_MESSAGES[key]
}

/** Test helper: forgets the prompts already shown. */
export function resetLegacyPrompts(): void {
  promptedLegacy.clear()
}

function result(action: BoardShortcutAction | null, legacy?: LegacyShortcutKey): ShortcutRoute {
  if (action == null && legacy == null) return { action: null, preventDefault: false }
  return legacy ? { action, preventDefault: true, legacy } : { action, preventDefault: true }
}

export function routeBoardShortcut(event: BoardKeyEvent, context: ShortcutContext): ShortcutRoute {
  if (context.typing || context.composing) return { action: null, preventDefault: false }
  const key = baseKey(event)
  const mod = event.mod
  const alt = event.alt
  const shift = event.shift
  const rawCtrlAlt = event.ctrl && alt
  const canEdit = context.mode === 'edit' && context.editable

  if (key === 'escape') {
    if ((context.overlays ?? 0) > 0) return result('close-overlay')
    return result('escape')
  }

  const route = (action: BoardShortcutAction | null, legacy?: LegacyShortcutKey): ShortcutRoute => {
    if (action == null && !legacy) return { action: null, preventDefault: false }
    if (!canEdit) {
      if (action && READ_ALLOWED.has(action)) return result(action)
      return { action: null, preventDefault: false }
    }
    return result(action, legacy)
  }

  // Ctrl+Alt (Option on macOS) is checked before Cmd/Ctrl+Option: on Windows Ctrl is also
  // the mod key, and ⌘⌥C / ⌘⌥V must stay the style shortcuts there.
  if (rawCtrlAlt && !event.meta && !shift) {
    if (key === 'h') return route('distribute-h')
    if (key === 'v') return route('distribute-v')
  }

  // Shift+Alt+> / < : font size up / down (the physical key may be ',' / '.' with Shift).
  if (alt && shift && !mod) {
    if (key === '>' || key === '.' || key === 'period') return route('font-size-up')
    if (key === '<' || key === ',' || key === 'comma') return route('font-size-down')
  }

  // Option-only alignments.
  if (alt && !mod && !shift) {
    if (key === 'a') return route('align-left')
    if (key === 'h') return route('align-center')
    if (key === 'd') return route('align-right')
    if (key === 'w') return route('align-top')
    if (key === 'v') return route('align-middle')
    if (key === 's') return route('align-bottom')
    return { action: null, preventDefault: false }
  }

  if (mod && alt && !shift) {
    if (key === 'l') return route('lock')
    if (key === 'c') return route('copy-style')
    if (key === 'v') return route('paste-style')
    if (key === ']') return route('layer-up')
    if (key === '[') return route('layer-down')
    if (key === '\\') return { action: null, preventDefault: false }
    return { action: null, preventDefault: false }
  }

  if (mod && shift && !alt) {
    if (key === 'z') return route('redo')
    if (key === 'c') return route('copy-image')
    if (key === 'x') return route('strikethrough')
    if (key === 'l') return route('text-align-left')
    if (key === 'e') return route('text-align-center')
    if (key === 'r') return route('text-align-right')
    if (key === 'g') return route('ungroup')
    if (key === ']') return route(null, 'mod+shift+]')
    if (key === '[') return route(null, 'mod+shift+[')
    return { action: null, preventDefault: false }
  }

  if (mod && !alt && !shift) {
    if (key === 'z') return route('undo')
    if (key === 'y') return route('redo') // compat alias (drawer does not list it)
    if (key === 'a') return route('select-all')
    if (key === 'c') return route('copy')
    if (key === 'v') return route('paste')
    if (key === 'x') return route('cut')
    if (key === 'd') return route('duplicate')
    if (key === 'g') return route('group')
    if (key === 'b') return route('bold')
    if (key === 'i') return route('italic')
    if (key === 'u') return route('underline')
    if (key === 'l') return route(null, 'mod+l')
    if (key === ']') return route('layer-top')
    if (key === '[') return route('layer-bottom')
    if (key === '0') return route('zoom-100')
    if (key === 'f') return route('search')
    if (key === '\\') return route('toggle-toolbar')
    return { action: null, preventDefault: false }
  }

  if (mod || alt) return { action: null, preventDefault: false }

  if (shift) {
    if (key === 's') return route('tool-section')
    if (key === 'q') return route('toggle-quick-create')
    if (key === 'g') return route('toggle-grid')
    if (key === 'c') return route('toggle-comments')
    if (key === 'h') return route('flip-h')
    if (key === 'v') return route('flip-v')
    if (key === '1') return route('zoom-fit')
    if (key === '2') return route('zoom-selection')
    if (key === 'enter') return route('leave-group')
    return { action: null, preventDefault: false }
  }

  if (key === 'delete' || key === 'backspace') return route('delete')
  if (key === 'enter') return route('enter')
  if (key === 'v') return route('tool-select')
  if (key === 'h') return route('tool-hand')
  if (key === 's') return route('tool-rect')
  if (key === 'r') return route('tool-roundRect')
  if (key === 'o') return route('tool-ellipse')
  if (key === 'd') return route('tool-diamond')
  if (key === 't') return route('tool-text')
  if (key === 'n') return route('tool-sticky')
  if (key === 'l') return route('tool-line')
  if (key === 'a') return route('tool-connector-polyline', 'a')
  if (key === 'p') return route('tool-brush')
  if (key === 'm') return route('toggle-shape-panel')
  if (key === 'c') return route('toggle-comments', 'c')
  return { action: null, preventDefault: false }
}

// ---------------------------------------------------------------------------------------
// The shortcuts drawer (PRD F-17): only the keys this build handles are listed.
// ---------------------------------------------------------------------------------------
export interface ShortcutRow {
  label: string
  keys: string
}

export interface ShortcutGroup {
  title: string
  rows: ShortcutRow[]
}

export const SHORTCUT_GROUPS: ShortcutGroup[] = [
  {
    title: '插入图形',
    rows: [
      { label: '展开图形列表', keys: 'M' },
      { label: '圆角矩形', keys: 'R' },
      { label: '矩形', keys: 'S' },
      { label: '圆形', keys: 'O' },
      { label: '菱形', keys: 'D' },
      { label: '文本', keys: 'T' },
      { label: '折线连接线', keys: 'A' },
      { label: '直线', keys: 'L' },
      { label: '便签', keys: 'N' },
      { label: '画笔', keys: 'P' },
      { label: '分区', keys: 'Shift + S' },
    ],
  },
  {
    title: '画布导航',
    rows: [
      { label: '放大/缩小', keys: '⌘ + 鼠标滚轮' },
      { label: '缩放至 100%', keys: '⌘ + 0' },
      { label: '缩放到选中', keys: 'Shift + 2' },
      { label: '全览', keys: 'Shift + 1' },
      { label: '手型平移', keys: 'H' },
      { label: '退出全屏', keys: 'Esc' },
    ],
  },
  {
    title: '选择图形',
    rows: [
      { label: '全选', keys: '⌘ + A' },
      { label: '多选/反选', keys: '⌘/Shift + 点击' },
      { label: '反框选', keys: 'Shift + 拖拽框选' },
      { label: '精准框选', keys: '⌘ + 拖拽框选' },
      { label: '穿透选择', keys: '⌘ + 点击' },
    ],
  },
  {
    title: '编辑图形',
    rows: [
      { label: '复制', keys: '⌘ + C' },
      { label: '复制为图片', keys: '⌘ + Shift + C' },
      { label: '粘贴', keys: '⌘ + V' },
      { label: '剪切', keys: '⌘ + X' },
      { label: '创建副本', keys: '⌘ + D' },
      { label: '等比拉伸', keys: 'Shift + 拖拽拉伸' },
      { label: '复制样式', keys: '⌘ + ⌥ + C' },
      { label: '粘贴样式', keys: '⌘ + ⌥ + V' },
      { label: '水平翻转', keys: 'Shift + H' },
      { label: '垂直翻转', keys: 'Shift + V' },
      { label: '锁定 / 解锁', keys: '⌘ + ⌥ + L' },
      { label: '撤销', keys: '⌘ + Z' },
      { label: '恢复', keys: '⌘ + Shift + Z' },
      { label: '隐藏/显示快捷创建', keys: 'Shift + Q' },
      { label: '隐藏/显示网格', keys: 'Shift + G' },
      { label: '隐藏/显示工具栏', keys: '⌘ + \\' },
      { label: '删除', keys: 'Delete/Backspace' },
    ],
  },
  {
    title: '组合图形',
    rows: [
      { label: '组合', keys: '⌘ + G' },
      { label: '取消组合', keys: '⌘ + Shift + G' },
      { label: '选择上一级组合', keys: 'Shift + Enter' },
      { label: '选择图形', keys: 'Enter' },
    ],
  },
  {
    title: '排版操作',
    rows: [
      { label: '置于顶层', keys: '⌘ + ]' },
      { label: '置于底层', keys: '⌘ + [' },
      { label: '上移一层', keys: '⌘ + ⌥ + ]' },
      { label: '下移一层', keys: '⌘ + ⌥ + [' },
      { label: '向左对齐', keys: '⌥ + A' },
      { label: '居中对齐', keys: '⌥ + H' },
      { label: '向右对齐', keys: '⌥ + D' },
      { label: '顶部对齐', keys: '⌥ + W' },
      { label: '垂直居中', keys: '⌥ + V' },
      { label: '底部对齐', keys: '⌥ + S' },
      { label: '水平均匀分布', keys: '^ + ⌥ + H' },
      { label: '垂直均匀分布', keys: '^ + ⌥ + V' },
    ],
  },
  {
    title: '字体设置',
    rows: [
      { label: '增大字号', keys: 'Shift + ⌥ + >' },
      { label: '缩小字号', keys: 'Shift + ⌥ + <' },
      { label: '粗体', keys: '⌘ + B' },
      { label: '斜体', keys: '⌘ + I' },
      { label: '下划线', keys: '⌘ + U' },
      { label: '删除线', keys: '⌘ + Shift + X' },
      { label: '向左对齐', keys: '⌘ + Shift + L' },
      { label: '居中对齐', keys: '⌘ + Shift + E' },
      { label: '向右对齐', keys: '⌘ + Shift + R' },
    ],
  },
  {
    title: '评论',
    rows: [
      { label: '评论', keys: 'C' },
    ],
  },
]
