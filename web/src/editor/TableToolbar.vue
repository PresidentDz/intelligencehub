<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import TableToolIcon from './TableToolIcon.vue'
import BlockCursorIcon from './BlockCursorIcon.vue'
import { FEISHU_CELL_BG_COLOR_NAMES, FEISHU_CELL_BG_ROWS, type TableToolbarInfo, type TableToolbarState } from './tableInteractions'
import type { CellTextAlign, CellVerticalAlign } from './tableModel'
import { PARAGRAPH_STYLE_TARGETS, cellBlockTypeLabel, type CellBlockType } from './tableTextBlocks'
import {
  TEXT_COLOR_OPTIONS,
  TEXT_HIGHLIGHT_OPTIONS,
  textColorCss,
  textHighlightCss,
  type TextColorValue,
  type TextHighlightValue,
} from './textPalette'
import {
  placeToolbarPopover,
  type PlacementRect,
} from './tableToolbarPlacement'

const props = withDefaults(defineProps<{
  info: TableToolbarInfo
  state: TableToolbarState
  /** False while the caret/selection is outside a table: hides the toolbar and resets popovers. */
  active?: boolean
}>(), { active: true })

const emit = defineEmits<{
  merge: []
  split: []
  'set-bg': [color: string | null]
  'set-text-align': [align: CellTextAlign]
  'set-valign': [align: CellVerticalAlign]
  'toggle-bold': []
  'toggle-italic': []
  'toggle-underline': []
  'toggle-strike': []
  'toggle-code': []
  'set-text-color': [color: TextColorValue | null]
  'set-highlight': [color: TextHighlightValue | null]
  'clear-text-tone': []
  link: []
  comment: []
  copy: []
  'add-row': []
  'add-column': []
  'delete-row': []
  'delete-column': []
  'toggle-header-row': []
  'toggle-header-column': []
  'toggle-serial': []
  'toggle-sticky-row': []
  'toggle-sticky-column': []
  'clear-sticky': []
  equalize: []
  'delete-table': []
  'set-block-style': [type: CellBlockType]
  'focus-editor': []
}>()

type Panel = 'bg' | 'align' | 'more' | 'style' | 'color' | null
const root = ref<HTMLElement>()
const panelElement = ref<HTMLElement | null>(null)
const panelTrigger = ref<HTMLElement | null>(null)
const panelStyle = ref<Record<string, string>>({})
const openPanel = ref<Panel>(null)
const STYLE_MENU_ESTIMATE = 380
let panelFrame = 0

const paletteRows = computed(() =>
  FEISHU_CELL_BG_ROWS.map((colors, rowIndex) =>
    colors.map((color, columnIndex) => ({
      color,
      name: FEISHU_CELL_BG_COLOR_NAMES[rowIndex * 8 + columnIndex] ?? '',
    })),
  ),
)

const activeBgColor = computed<string | null | undefined>(() => {
  if (props.state.backgroundColorMixed) return undefined
  return props.state.backgroundColor ?? null
})

const resetBgActive = computed(() =>
  !props.state.backgroundColorMixed && props.state.backgroundColor == null,
)
const textAlignActive = (value: CellTextAlign): boolean =>
  !props.state.textAlignMixed && props.state.textAlign === value
const valignActive = (value: CellVerticalAlign): boolean =>
  !props.state.verticalAlignMixed && props.state.verticalAlign === value

const showTextTools = computed(() => props.info.hasTextSelection)
const showRegionTools = computed(() => props.info.mode !== 'text')
const showStyleTool = computed(() => !!props.info.textBlockStyle)
const showLinkTool = computed(() => props.info.hasTextSelection || props.state.link || showRegionTools.value)
const linkDisabled = computed(() => showRegionTools.value)

const colorActive = (value: TextColorValue): boolean => {
  if (props.state.textColorMixed) return false
  if (value === 'default') return props.state.textColor == null || props.state.textColor === 'default'
  return props.state.textColor === value
}
const highlightActive = (value: TextHighlightValue): boolean =>
  !props.state.textHighlightMixed && props.state.textHighlight === value

const colorBarStyle = computed(() => {
  if (props.state.textColorMixed || props.state.textHighlightMixed) {
    return { background: 'linear-gradient(90deg, #f54a45 0 33%, #ffb800 33% 66%, #3370ff 66%)' }
  }
  return { backgroundColor: textColorCss(props.state.textColor) ?? '#1f2329' }
})
const highlightIndicator = computed(() => {
  if (props.state.textHighlightMixed) {
    return 'linear-gradient(90deg, #fbbfbc 0 33%, #fffca3 33% 66%, #bacefd 66%)'
  }
  return textHighlightCss(props.state.textHighlight)
})

function togglePanel(panel: Exclude<Panel, null>, event?: MouseEvent): void {
  const next = openPanel.value === panel ? null : panel
  openPanel.value = next
  panelTrigger.value = next && event?.currentTarget instanceof HTMLElement
    ? event.currentTarget
    : null
  if (!next) {
    panelStyle.value = {}
    return
  }
  // Keep the first frame hidden until the popover has real dimensions and a viewport
  // placement; this prevents a visible jump/flicker near an edge.
  panelStyle.value = { visibility: 'hidden' }
  void nextTick(() => {
    placePanel()
    if (openPanel.value === 'style') {
      // Focusing a visibility:hidden button is a no-op; wait until the placement style
      // above has been applied to the DOM before moving keyboard focus into the menu.
      void nextTick(() => {
        if (openPanel.value === 'style') focusStyleMenu()
      })
    }
    if (!panelFrame) {
      panelFrame = requestAnimationFrame(() => {
        panelFrame = 0
        placePanel()
      })
    }
  })
}

function rectFromDom(rect: DOMRect | DOMRectReadOnly): PlacementRect {
  return { top: rect.top, bottom: rect.bottom, left: rect.left, right: rect.right }
}

/** Visible reading viewport (below the fixed page header when PageView owns the scroll). */
function toolbarViewportRect(): PlacementRect {
  const scroller = root.value?.closest<HTMLElement>('.page-scroll') ??
    document.querySelector<HTMLElement>('.page-scroll')
  const rect = scroller?.getBoundingClientRect()
  return {
    top: Math.max(0, rect?.top ?? 0),
    bottom: Math.min(window.innerHeight, rect?.bottom ?? window.innerHeight),
    left: Math.max(0, rect?.left ?? 0),
    right: Math.min(window.innerWidth, rect?.right ?? window.innerWidth),
  }
}

/** Selection rectangle used only to choose the popover side away from selected content. */
function currentSelectionRect(): PlacementRect | null {
  const native = window.getSelection()
  if (native && native.rangeCount > 0 && !native.isCollapsed) {
    const rect = native.getRangeAt(0).getBoundingClientRect()
    if (rect.width > 0 && rect.height > 0) return rectFromDom(rect)
  }
  const scope = root.value?.closest<HTMLElement>('.block-editor') ?? document
  const cells = Array.from(scope.querySelectorAll<HTMLElement>('td.selectedCell, th.selectedCell'))
    .map((cell) => cell.getBoundingClientRect())
    .filter((rect) => rect.width > 0 && rect.height > 0)
  if (!cells.length) return null
  return {
    top: Math.min(...cells.map((rect) => rect.top)),
    bottom: Math.max(...cells.map((rect) => rect.bottom)),
    left: Math.min(...cells.map((rect) => rect.left)),
    right: Math.max(...cells.map((rect) => rect.right)),
  }
}

function placePanel(): void {
  const panel = panelElement.value
  const trigger = panelTrigger.value
  if (!panel || !trigger || !openPanel.value) return
  const viewport = toolbarViewportRect()
  const placement = placeToolbarPopover({
    trigger: rectFromDom(trigger.getBoundingClientRect()),
    panel: {
      width: panel.offsetWidth,
      height: Math.min(
        panel.scrollHeight,
        openPanel.value === 'style' ? STYLE_MENU_ESTIMATE : Number.POSITIVE_INFINITY,
      ),
    },
    viewport,
    selection: currentSelectionRect(),
    align: openPanel.value === 'more' ? 'right' : 'left',
    margin: 8,
    gap: 8,
  })
  panelStyle.value = {
    top: `${placement.top}px`,
    left: `${placement.left}px`,
    maxHeight: `${placement.maxHeight}px`,
    maxWidth: `${placement.maxWidth}px`,
    visibility: 'visible',
  }
}

function onToolbarViewportChange(): void {
  if (openPanel.value) placePanel()
}

function styleMenuItems(): HTMLButtonElement[] {
  return Array.from(panelElement.value?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)') ?? [])
}

function focusStyleMenu(): void {
  const items = styleMenuItems()
  if (!items.length) return
  const current = props.info.textBlockStyle?.current
  const preferred = props.info.textBlockStyle?.mixed
    ? items[0]
    : items.find((item) => item.dataset.blockType === current) ?? items[0]
  preferred?.focus()
}

function onStyleMenuKeyDown(event: KeyboardEvent): void {
  if (event.key === 'Escape') {
    event.preventDefault()
    event.stopPropagation()
    openPanel.value = null
    emit('focus-editor')
    return
  }
  if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp' && event.key !== 'Home' && event.key !== 'End') return
  const items = styleMenuItems()
  if (!items.length) return
  event.preventDefault()
  const current = items.indexOf(document.activeElement as HTMLButtonElement)
  if (event.key === 'Home') { items[0]?.focus(); return }
  if (event.key === 'End') { items[items.length - 1]?.focus(); return }
  const step = event.key === 'ArrowUp' ? -1 : 1
  const next = current < 0
    ? (step > 0 ? 0 : items.length - 1)
    : (current + step + items.length) % items.length
  items[next]?.focus()
}

function chooseBlockStyle(type: CellBlockType): void {
  if (!props.info.textBlockStyle?.available) return
  openPanel.value = null
  emit('set-block-style', type)
}

function chooseBg(color: string | null): void {
  emit('set-bg', color)
}

function chooseTextAlign(align: CellTextAlign): void {
  emit('set-text-align', align)
}

function chooseValign(align: CellVerticalAlign): void {
  emit('set-valign', align)
}

function chooseTextColor(value: TextColorValue): void {
  if (value === 'default') {
    emit('set-text-color', null)
    return
  }
  if (colorActive(value)) emit('set-text-color', null)
  else emit('set-text-color', value)
}

function chooseHighlight(value: TextHighlightValue): void {
  if (highlightActive(value)) emit('set-highlight', null)
  else emit('set-highlight', value)
}

function restoreTextTone(): void {
  emit('clear-text-tone')
}

function runMenu(handler: () => void): void {
  openPanel.value = null
  handler()
}

function onOutsidePointerDown(event: PointerEvent): void {
  if (!openPanel.value) return
  const target = event.target instanceof Node ? event.target : null
  if (target && root.value?.contains(target)) return
  openPanel.value = null
}

function onDocumentKeyDown(event: KeyboardEvent): void {
  if (event.key !== 'Escape' || !openPanel.value) return
  event.preventDefault()
  event.stopPropagation()
  const wasStyle = openPanel.value === 'style'
  openPanel.value = null
  if (wasStyle) emit('focus-editor')
}

watch(() => props.active, (active) => {
  if (!active) openPanel.value = null
})
watch(() => props.info.textBlockStyle, (style) => {
  if (!style && openPanel.value === 'style') openPanel.value = null
})
watch(openPanel, (panel) => {
  if (panel) return
  panelTrigger.value = null
  panelStyle.value = {}
})
watch([() => props.info, () => props.state], () => {
  if (openPanel.value) void nextTick(placePanel)
})

onMounted(() => {
  document.addEventListener('pointerdown', onOutsidePointerDown, true)
  window.addEventListener('keydown', onDocumentKeyDown, true)
  window.addEventListener('resize', onToolbarViewportChange)
  // Scroll does not bubble: capture catches the page scroller and the table's own
  // horizontal wrapper so the fixed popover follows the toolbar everywhere.
  window.addEventListener('scroll', onToolbarViewportChange, true)
})

onBeforeUnmount(() => {
  document.removeEventListener('pointerdown', onOutsidePointerDown, true)
  window.removeEventListener('keydown', onDocumentKeyDown, true)
  window.removeEventListener('resize', onToolbarViewportChange)
  window.removeEventListener('scroll', onToolbarViewportChange, true)
  if (panelFrame) {
    cancelAnimationFrame(panelFrame)
    panelFrame = 0
  }
})
</script>

<template>
  <div ref="root" class="table-toolbar">
    <template v-if="showRegionTools">
      <button type="button" class="table-tool-btn" aria-label="合并单元格" title="合并单元格"
              :disabled="!info.canMerge" @mousedown.prevent @click="emit('merge')">
        <TableToolIcon name="merge" />
      </button>
      <button type="button" class="table-tool-btn" aria-label="拆分单元格" title="拆分单元格"
              :disabled="!info.canSplit" @mousedown.prevent @click="emit('split')">
        <TableToolIcon name="split" />
      </button>
      <span class="table-tool-sep" aria-hidden="true" />
      <div class="table-tool-wrap">
        <button type="button" class="table-tool-btn" :class="{ on: openPanel === 'bg' }"
                aria-label="单元格背景色" title="单元格背景色" aria-haspopup="true"
                :aria-expanded="openPanel === 'bg'"
                @mousedown.prevent @click="togglePanel('bg', $event)">
          <TableToolIcon name="brush" />
          <TableToolIcon name="chevron" :size="9" />
        </button>
        <div v-if="openPanel === 'bg'" ref="panelElement" class="table-tools-popover table-tools-palette"
             :style="panelStyle" role="group" aria-label="单元格背景颜色">
          <div class="table-tools-palette-title">单元格背景颜色</div>
          <div class="table-tools-palette-grid">
            <button v-for="swatch in paletteRows.flat()" :key="swatch.color" type="button"
                    class="table-bg-swatch" :class="{ on: activeBgColor === swatch.color }"
                    :style="{ backgroundColor: swatch.color }"
                    :data-bg-color="swatch.color"
                    :aria-label="`背景色：${swatch.name}`" :title="`背景色：${swatch.name}`"
                    :aria-pressed="activeBgColor === swatch.color"
                    @mousedown.prevent @click="chooseBg(swatch.color)" />
          </div>
          <button type="button" class="table-tools-palette-reset" :class="{ on: resetBgActive }"
                  aria-label="恢复默认背景" title="恢复默认背景"
                  :aria-pressed="resetBgActive" @mousedown.prevent @click="chooseBg(null)">
            恢复默认
          </button>
        </div>
      </div>
    </template>

    <div v-if="showStyleTool" class="table-tool-wrap">
      <button type="button" class="table-tool-btn table-tool-btn--style"
              :class="{ on: openPanel === 'style', 'is-muted': !info.textBlockStyle?.available }"
              :aria-label="`段落样式，当前：${cellBlockTypeLabel(info.textBlockStyle?.current ?? 'paragraph')}`"
              :title="info.textBlockStyle?.available
                ? `段落样式，当前：${cellBlockTypeLabel(info.textBlockStyle.current)}`
                : info.textBlockStyle?.reason ?? '段落样式'"
              aria-haspopup="menu" :aria-expanded="openPanel === 'style'"
              @mousedown.prevent @click="togglePanel('style', $event)">
        <BlockCursorIcon :type="info.textBlockStyle?.current ?? 'paragraph'" :size="16" />
        <TableToolIcon name="chevron" :size="9" />
      </button>
      <div v-if="openPanel === 'style'" ref="panelElement" class="table-tools-popover table-tools-style"
           :style="panelStyle"
           role="menu" aria-label="段落样式" @keydown="onStyleMenuKeyDown">
        <div class="table-tools-style-title">段落样式<span v-if="info.textBlockStyle?.mixed" class="table-tools-mixed">混合</span></div>
        <button v-for="item in PARAGRAPH_STYLE_TARGETS" :key="item.type" type="button"
                class="table-tools-style-item"
                :class="{ on: !info.textBlockStyle?.mixed && info.textBlockStyle?.current === item.type }"
                role="menuitemradio"
                :aria-checked="!info.textBlockStyle?.mixed && info.textBlockStyle?.current === item.type"
                :data-block-type="item.type" :disabled="!info.textBlockStyle?.available"
                :title="info.textBlockStyle?.available
                  ? item.label
                  : info.textBlockStyle?.reason ?? undefined"
                @mousedown.prevent @click="chooseBlockStyle(item.type)">
          <BlockCursorIcon :type="item.type" :size="16" />
          <span>{{ item.label }}</span>
          <TableToolIcon v-if="!info.textBlockStyle?.mixed && info.textBlockStyle?.current === item.type"
                         name="check" :size="12" />
        </button>
        <div v-if="!info.textBlockStyle?.available && info.textBlockStyle?.reason"
             class="table-tools-style-reason" role="note">
          {{ info.textBlockStyle.reason }}
        </div>
      </div>
    </div>

    <div class="table-tool-wrap">
      <button type="button" class="table-tool-btn" :class="{ on: openPanel === 'align' }"
              aria-label="对齐方式" title="对齐方式" aria-haspopup="true"
              :aria-expanded="openPanel === 'align'"
              @mousedown.prevent @click="togglePanel('align', $event)">
        <TableToolIcon name="align" />
        <TableToolIcon name="chevron" :size="9" />
      </button>
      <div v-if="openPanel === 'align'" ref="panelElement" class="table-tools-popover table-tools-align"
           :style="panelStyle" role="group" aria-label="对齐方式">
        <div class="table-tools-align-title">水平对齐<span v-if="state.textAlignMixed" class="table-tools-mixed">混合</span></div>
        <button type="button" class="table-tools-align-btn" :class="{ on: textAlignActive('left') }"
                title="左对齐" aria-label="左对齐" :aria-pressed="textAlignActive('left')"
                @mousedown.prevent @click="chooseTextAlign('left')">
          <TableToolIcon name="align-left" :size="16" /><span>左对齐</span>
        </button>
        <button type="button" class="table-tools-align-btn" :class="{ on: textAlignActive('center') }"
                title="居中对齐" aria-label="居中对齐" :aria-pressed="textAlignActive('center')"
                @mousedown.prevent @click="chooseTextAlign('center')">
          <TableToolIcon name="align-center" :size="16" /><span>居中对齐</span>
        </button>
        <button type="button" class="table-tools-align-btn" :class="{ on: textAlignActive('right') }"
                title="右对齐" aria-label="右对齐" :aria-pressed="textAlignActive('right')"
                @mousedown.prevent @click="chooseTextAlign('right')">
          <TableToolIcon name="align-right" :size="16" /><span>右对齐</span>
        </button>
        <div class="table-tools-align-title">垂直对齐<span v-if="state.verticalAlignMixed" class="table-tools-mixed">混合</span></div>
        <button type="button" class="table-tools-align-btn" :class="{ on: valignActive('top') }"
                title="顶部对齐" aria-label="顶部对齐" :aria-pressed="valignActive('top')"
                @mousedown.prevent @click="chooseValign('top')">
          <TableToolIcon name="align-top" :size="16" /><span>顶部对齐</span>
        </button>
        <button type="button" class="table-tools-align-btn" :class="{ on: valignActive('middle') }"
                title="垂直居中" aria-label="垂直居中" :aria-pressed="valignActive('middle')"
                @mousedown.prevent @click="chooseValign('middle')">
          <TableToolIcon name="align-middle" :size="16" /><span>垂直居中</span>
        </button>
        <button type="button" class="table-tools-align-btn" :class="{ on: valignActive('bottom') }"
                title="底部对齐" aria-label="底部对齐" :aria-pressed="valignActive('bottom')"
                @mousedown.prevent @click="chooseValign('bottom')">
          <TableToolIcon name="align-bottom" :size="16" /><span>底部对齐</span>
        </button>
      </div>
    </div>

    <button type="button" class="table-tool-btn" :class="{ on: state.bold }"
            aria-label="加粗" title="加粗 (Ctrl+B)" :aria-pressed="state.bold"
            @mousedown.prevent @click="emit('toggle-bold')"><TableToolIcon name="bold" /></button>
    <button type="button" class="table-tool-btn" :class="{ on: state.strike }"
            aria-label="删除线" title="删除线" :aria-pressed="state.strike"
            @mousedown.prevent @click="emit('toggle-strike')"><TableToolIcon name="strike" /></button>
    <button type="button" class="table-tool-btn" :class="{ on: state.italic }"
            aria-label="斜体" title="斜体 (Ctrl+I)" :aria-pressed="state.italic"
            @mousedown.prevent @click="emit('toggle-italic')"><TableToolIcon name="italic" /></button>
    <button type="button" class="table-tool-btn" :class="{ on: state.underline }"
            aria-label="下划线" title="下划线 (Ctrl+U)" :aria-pressed="state.underline"
            @mousedown.prevent @click="emit('toggle-underline')"><TableToolIcon name="underline" /></button>

    <button v-if="showLinkTool" type="button" class="table-tool-btn" data-link-entry :class="{ on: state.link }"
            aria-label="链接" :title="linkDisabled ? '请选中单元格内文字设置链接' : state.link ? '编辑链接' : '链接'"
            :aria-pressed="state.link" :disabled="linkDisabled"
            @mousedown.prevent @click="emit('link')">
      <TableToolIcon name="link" />
    </button>
    <button type="button" class="table-tool-btn" :class="{ on: state.code }"
            aria-label="行内代码" title="行内代码" :aria-pressed="state.code"
            @mousedown.prevent @click="emit('toggle-code')"><TableToolIcon name="code" /></button>

    <div class="table-tool-wrap">
      <button type="button" class="table-tool-btn table-tool-btn--color"
              :class="{ on: openPanel === 'color' || state.textColor != null || state.textHighlight != null || state.textColorMixed || state.textHighlightMixed }"
              aria-label="文字颜色与背景高亮" title="文字颜色与背景高亮" aria-haspopup="true"
              :aria-expanded="openPanel === 'color'"
              @mousedown.prevent @click="togglePanel('color', $event)">
        <span class="table-tool-fontcolor">
          <TableToolIcon name="fontcolor" />
          <span class="table-tool-fontcolor-bar" :style="colorBarStyle" aria-hidden="true" />
        </span>
        <span v-if="highlightIndicator" class="table-tool-highlight-dot"
              :style="{ background: highlightIndicator }" aria-hidden="true" />
        <TableToolIcon name="chevron" :size="9" />
      </button>
      <div v-if="openPanel === 'color'" ref="panelElement" class="table-tools-popover table-tools-tone"
           :style="panelStyle" role="group" aria-label="文字颜色与背景高亮">
        <div class="table-tools-tone-title">字体颜色<span v-if="state.textColorMixed" class="table-tools-mixed">混合</span></div>
        <div class="table-tools-tone-grid table-tools-tone-grid--color">
          <button v-for="option in TEXT_COLOR_OPTIONS" :key="option.value" type="button"
                  class="table-tone-swatch" :class="{ on: colorActive(option.value) }"
                  :aria-label="`字体颜色：${option.label}`" :title="`字体颜色：${option.label}`"
                  :aria-pressed="colorActive(option.value)"
                  :data-text-tone="option.value"
                  @mousedown.prevent @click="chooseTextColor(option.value)">
            <span class="table-tone-color-dot" :style="{ backgroundColor: option.css }" />
          </button>
        </div>
        <div class="table-tools-tone-title">背景高亮<span v-if="state.textHighlightMixed" class="table-tools-mixed">混合</span></div>
        <div class="table-tools-tone-grid table-tools-tone-grid--highlight">
          <button v-for="option in TEXT_HIGHLIGHT_OPTIONS" :key="option.value" type="button"
                  class="table-tone-swatch" :class="{ on: highlightActive(option.value) }"
                  :aria-label="`背景高亮：${option.label}`" :title="`背景高亮：${option.label}`"
                  :aria-pressed="highlightActive(option.value)"
                  :data-text-tone="option.value"
                  @mousedown.prevent @click="chooseHighlight(option.value)">
            <span class="table-tone-highlight-dot" :style="{ backgroundColor: option.css }" />
          </button>
        </div>
        <button type="button" class="table-tools-palette-reset"
                aria-label="恢复默认文字颜色和背景高亮" title="恢复默认文字颜色和背景高亮"
                @mousedown.prevent @click="restoreTextTone">
          恢复默认
        </button>
      </div>
    </div>

    <div class="table-tool-wrap">
      <button type="button" class="table-tool-btn" :class="{ on: openPanel === 'more' }"
              aria-label="更多" title="更多表格操作" aria-haspopup="menu"
              :aria-expanded="openPanel === 'more'"
              @mousedown.prevent @click="togglePanel('more', $event)">
        <TableToolIcon name="more" />
      </button>
      <div v-if="openPanel === 'more'" ref="panelElement" class="table-tools-popover table-tools-menu"
           :style="panelStyle" role="menu" aria-label="更多表格操作">
        <button type="button" class="table-tools-menu-item" role="menuitem"
                title="复制选中的单元格或整张表格"
                @mousedown.prevent @click="runMenu(() => emit('copy'))">
          {{ state.copyState === 'copied' ? '已复制' : state.copyState === 'failed' ? '复制失败' : '复制' }}
        </button>
        <div class="table-tools-menu-sep" role="separator" />
        <button type="button" class="table-tools-menu-item" role="menuitem"
                title="在上方插入行" aria-label="添加行" @mousedown.prevent @click="runMenu(() => emit('add-row'))">添加行</button>
        <button type="button" class="table-tools-menu-item" role="menuitem"
                title="在右侧插入列" aria-label="添加列" @mousedown.prevent @click="runMenu(() => emit('add-column'))">添加列</button>
        <button type="button" class="table-tools-menu-item" role="menuitem"
                title="删除当前行或选中的行" aria-label="删除行（更多）" @mousedown.prevent @click="runMenu(() => emit('delete-row'))">删除行</button>
        <button type="button" class="table-tools-menu-item" role="menuitem"
                title="删除当前列或选中的列" aria-label="删除列（更多）" @mousedown.prevent @click="runMenu(() => emit('delete-column'))">删除列</button>
        <div class="table-tools-menu-sep" role="separator" />
        <button type="button" class="table-tools-menu-item" :class="{ on: state.headerRow }"
                role="menuitemcheckbox" :aria-checked="state.headerRow" :aria-pressed="state.headerRow"
                title="把首行设为表头，再点一次取消" @mousedown.prevent @click="runMenu(() => emit('toggle-header-row'))">
          <span>表头行</span><TableToolIcon v-if="state.headerRow" name="check" :size="12" />
        </button>
        <button type="button" class="table-tools-menu-item" :class="{ on: state.headerColumn }"
                role="menuitemcheckbox" :aria-checked="state.headerColumn" :aria-pressed="state.headerColumn"
                title="把首列设为表头，再点一次取消" @mousedown.prevent @click="runMenu(() => emit('toggle-header-column'))">
          <span>表头列</span><TableToolIcon v-if="state.headerColumn" name="check" :size="12" />
        </button>
        <button type="button" class="table-tools-menu-item" :class="{ on: state.serial }"
                role="menuitemcheckbox" :aria-checked="state.serial" :aria-pressed="state.serial"
                title="在最左侧添加自动序号列，再点一次取消" @mousedown.prevent @click="runMenu(() => emit('toggle-serial'))">
          <span>序号</span><TableToolIcon v-if="state.serial" name="check" :size="12" />
        </button>
        <button type="button" class="table-tools-menu-item" :class="{ on: state.stickyRow }"
                role="menuitemcheckbox" :aria-checked="state.stickyRow" :aria-pressed="state.stickyRow"
                title="让光标所在行吸顶，再点一次取消" @mousedown.prevent @click="runMenu(() => emit('toggle-sticky-row'))">
          <span>行吸顶</span><TableToolIcon v-if="state.stickyRow" name="check" :size="12" />
        </button>
        <button type="button" class="table-tools-menu-item" :class="{ on: state.stickyColumn }"
                role="menuitemcheckbox" :aria-checked="state.stickyColumn" :aria-pressed="state.stickyColumn"
                title="让光标所在列吸顶，再点一次取消" @mousedown.prevent @click="runMenu(() => emit('toggle-sticky-column'))">
          <span>列吸顶</span><TableToolIcon v-if="state.stickyColumn" name="check" :size="12" />
        </button>
        <button type="button" class="table-tools-menu-item" :class="{ on: state.stickyActive }"
                role="menuitem" title="取消当前表格的行列吸顶"
                @mousedown.prevent @click="runMenu(() => emit('clear-sticky'))">取消吸顶</button>
        <div class="table-tools-menu-sep" role="separator" />
        <button type="button" class="table-tools-menu-item" role="menuitem"
                title="按当前表格总宽均分数据列" @mousedown.prevent @click="runMenu(() => emit('equalize'))">均分列宽</button>
        <button v-if="showLinkTool" type="button" class="table-tools-menu-item" data-link-entry
                :class="{ on: state.link }" role="menuitem" :disabled="linkDisabled"
                :title="linkDisabled ? '请选中单元格内文字设置链接' : state.link ? '编辑链接' : '为选中文字设置链接'"
                @mousedown.prevent @click="runMenu(() => emit('link'))">链接</button>
        <template v-if="showTextTools">
          <button type="button" class="table-tools-menu-item" role="menuitem"
                  title="评论选中内容"
                  @mousedown.prevent @click="runMenu(() => emit('comment'))">评论</button>
        </template>
        <div class="table-tools-menu-sep" role="separator" />
        <button type="button" class="table-tools-menu-item table-tools-menu-item--danger" role="menuitem"
                title="删除整张表格（可撤销）" @mousedown.prevent @click="runMenu(() => emit('delete-table'))">删除表格</button>
      </div>
    </div>

    <template v-if="showRegionTools && info.rowsSelected">
      <button type="button" class="table-tool-btn table-tool-btn--text-danger"
              aria-label="删除行" title="删除行"
              @mousedown.prevent @click="emit('delete-row')">
        <TableToolIcon name="delete-row" /><span>删除行</span>
      </button>
    </template>
    <template v-if="showRegionTools && info.columnsSelected">
      <button type="button" class="table-tool-btn table-tool-btn--text-danger"
              aria-label="删除列" title="删除列"
              @mousedown.prevent @click="emit('delete-column')">
        <TableToolIcon name="delete-column" /><span>删除列</span>
      </button>
    </template>

    <button v-if="showTextTools || showRegionTools" type="button" class="table-tool-btn"
            aria-label="评论选中内容" title="评论选中内容"
            @mousedown.prevent @click="emit('comment')">
      <TableToolIcon name="comment" />
    </button>
  </div>
</template>
