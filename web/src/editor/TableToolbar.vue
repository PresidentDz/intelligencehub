<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import AppIcon from '../components/AppIcon.vue'
import TableToolIcon from './TableToolIcon.vue'
import BlockCursorIcon from './BlockCursorIcon.vue'
import { FEISHU_CELL_BG_COLOR_NAMES, FEISHU_CELL_BG_ROWS, type TableToolbarInfo, type TableToolbarState } from './tableInteractions'
import type { CellTextAlign, CellVerticalAlign } from './tableModel'
import { CELL_BLOCK_TARGETS, cellBlockTypeLabel, type CellBlockType } from './tableTextBlocks'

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

type Panel = 'bg' | 'align' | 'more' | 'style' | null
const root = ref<HTMLElement>()
const styleMenu = ref<HTMLElement>()
const openPanel = ref<Panel>(null)
const styleMenuAbove = ref(false)
const styleMenuStyle = ref<{ maxHeight?: string }>({})
const STYLE_MENU_ESTIMATE = 380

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

const resetActive = computed(() =>
  !props.state.backgroundColorMixed && props.state.backgroundColor == null,
)
const textAlignActive = (value: CellTextAlign): boolean =>
  !props.state.textAlignMixed && props.state.textAlign === value
const valignActive = (value: CellVerticalAlign): boolean =>
  !props.state.verticalAlignMixed && props.state.verticalAlign === value

const showTextTools = computed(() => props.info.hasTextSelection)
const showRegionTools = computed(() => props.info.mode !== 'text')
const showLinkTool = computed(() => props.info.hasTextSelection || props.state.link)

function togglePanel(panel: Exclude<Panel, null>): void {
  openPanel.value = openPanel.value === panel ? null : panel
  if (openPanel.value === 'style') {
    placeStyleMenu()
    void nextTick(() => focusStyleMenu())
  }
}

/** Keep the 10-item paragraph style menu inside the viewport (F-13). */
function placeStyleMenu(): void {
  const rect = root.value?.getBoundingClientRect()
  if (!rect) return
  const gap = 16
  const spaceBelow = window.innerHeight - rect.bottom - gap
  const spaceAbove = rect.top - gap
  styleMenuAbove.value = spaceBelow < STYLE_MENU_ESTIMATE && spaceAbove > spaceBelow
  const available = Math.max(160, styleMenuAbove.value ? spaceAbove : spaceBelow)
  styleMenuStyle.value = { maxHeight: `${Math.min(STYLE_MENU_ESTIMATE, available)}px` }
}

function styleMenuItems(): HTMLButtonElement[] {
  return Array.from(styleMenu.value?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)') ?? [])
}

function focusStyleMenu(): void {
  const items = styleMenuItems()
  if (!items.length) return
  const current = props.info.textBlockStyle?.current
  const preferred = items.find((item) => item.dataset.blockType === current) ?? items[0]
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

onMounted(() => {
  document.addEventListener('pointerdown', onOutsidePointerDown, true)
  window.addEventListener('keydown', onDocumentKeyDown, true)
})

onBeforeUnmount(() => {
  document.removeEventListener('pointerdown', onOutsidePointerDown, true)
  window.removeEventListener('keydown', onDocumentKeyDown, true)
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
    </template>

    <div class="table-tool-wrap">
      <button type="button" class="table-tool-btn" :class="{ on: openPanel === 'bg' }"
              aria-label="单元格背景色" title="单元格背景色" aria-haspopup="true"
              :aria-expanded="openPanel === 'bg'"
              @mousedown.prevent @click="togglePanel('bg')">
        <TableToolIcon name="brush" />
        <TableToolIcon name="chevron" :size="9" />
      </button>
      <div v-if="openPanel === 'bg'" class="table-tools-popover table-tools-palette"
           role="group" aria-label="单元格背景颜色">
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
        <button type="button" class="table-tools-palette-reset" :class="{ on: resetActive }"
                aria-label="恢复默认背景" title="恢复默认背景"
                :aria-pressed="resetActive" @mousedown.prevent @click="chooseBg(null)">
          恢复默认
        </button>
      </div>
    </div>

    <div class="table-tool-wrap">
      <button type="button" class="table-tool-btn" :class="{ on: openPanel === 'align' }"
              aria-label="对齐方式" title="对齐方式" aria-haspopup="true"
              :aria-expanded="openPanel === 'align'"
              @mousedown.prevent @click="togglePanel('align')">
        <TableToolIcon name="align" />
        <TableToolIcon name="chevron" :size="9" />
      </button>
      <div v-if="openPanel === 'align'" class="table-tools-popover table-tools-align"
           role="group" aria-label="对齐方式">
        <div class="table-tools-align-title">水平对齐</div>
        <button type="button" class="table-tools-align-btn" :class="{ on: textAlignActive('left') }"
                title="左对齐" aria-label="左对齐" :aria-pressed="textAlignActive('left')"
                @mousedown.prevent @click="chooseTextAlign('left')">
          <span class="table-tools-align-glyph" aria-hidden="true" />左对齐
        </button>
        <button type="button" class="table-tools-align-btn" :class="{ on: textAlignActive('center') }"
                title="居中对齐" aria-label="居中对齐" :aria-pressed="textAlignActive('center')"
                @mousedown.prevent @click="chooseTextAlign('center')">
          <span class="table-tools-align-glyph table-tools-align-glyph--center" aria-hidden="true" />居中对齐
        </button>
        <button type="button" class="table-tools-align-btn" :class="{ on: textAlignActive('right') }"
                title="右对齐" aria-label="右对齐" :aria-pressed="textAlignActive('right')"
                @mousedown.prevent @click="chooseTextAlign('right')">
          <span class="table-tools-align-glyph table-tools-align-glyph--right" aria-hidden="true" />右对齐
        </button>
        <div class="table-tools-align-title">垂直对齐</div>
        <button type="button" class="table-tools-align-btn" :class="{ on: valignActive('top') }"
                title="顶部对齐" aria-label="顶部对齐" :aria-pressed="valignActive('top')"
                @mousedown.prevent @click="chooseValign('top')">
          <span class="table-tools-valign-glyph table-tools-valign-glyph--top" aria-hidden="true" />顶部对齐
        </button>
        <button type="button" class="table-tools-align-btn" :class="{ on: valignActive('middle') }"
                title="垂直居中" aria-label="垂直居中" :aria-pressed="valignActive('middle')"
                @mousedown.prevent @click="chooseValign('middle')">
          <span class="table-tools-valign-glyph table-tools-valign-glyph--middle" aria-hidden="true" />垂直居中
        </button>
        <button type="button" class="table-tools-align-btn" :class="{ on: valignActive('bottom') }"
                title="底部对齐" aria-label="底部对齐" :aria-pressed="valignActive('bottom')"
                @mousedown.prevent @click="chooseValign('bottom')">
          <span class="table-tools-valign-glyph table-tools-valign-glyph--bottom" aria-hidden="true" />底部对齐
        </button>
      </div>
    </div>

    <div v-if="showTextTools && info.textBlockStyle" class="table-tool-wrap">
      <button type="button" class="table-tool-btn table-tool-btn--style"
              :class="{ on: openPanel === 'style', 'is-muted': !info.textBlockStyle.available }"
              aria-label="段落样式"
              :title="info.textBlockStyle.available
                ? `段落样式，当前：${cellBlockTypeLabel(info.textBlockStyle.current)}`
                : info.textBlockStyle.reason ?? '段落样式'"
              aria-haspopup="menu" :aria-expanded="openPanel === 'style'"
              @mousedown.prevent @click="togglePanel('style')">
        <BlockCursorIcon :type="info.textBlockStyle.current" :size="14" />
        <span class="table-tool-style-label">段落样式</span>
        <TableToolIcon name="chevron" :size="9" />
      </button>
      <div v-if="openPanel === 'style'" ref="styleMenu" class="table-tools-popover table-tools-style"
           :class="{ 'table-tools-popover--up': styleMenuAbove }" :style="styleMenuStyle"
           role="menu" aria-label="段落样式" @keydown="onStyleMenuKeyDown">
        <div class="table-tools-style-title">段落样式</div>
        <button v-for="item in CELL_BLOCK_TARGETS" :key="item.type" type="button"
                class="table-tools-style-item" :class="{ on: info.textBlockStyle.current === item.type }"
                role="menuitemradio" :aria-checked="info.textBlockStyle.current === item.type"
                :data-block-type="item.type" :disabled="!info.textBlockStyle.available"
                :title="info.textBlockStyle.available
                  ? item.label
                  : info.textBlockStyle.reason ?? undefined"
                @mousedown.prevent @click="chooseBlockStyle(item.type)">
          <BlockCursorIcon :type="item.type" :size="15" />
          <span>{{ item.label }}</span>
          <TableToolIcon v-if="info.textBlockStyle.current === item.type" name="check" :size="12" />
        </button>
        <div v-if="!info.textBlockStyle.available && info.textBlockStyle.reason" class="table-tools-style-reason" role="note">
          {{ info.textBlockStyle.reason }}
        </div>
      </div>
    </div>

    <span class="table-tool-sep" aria-hidden="true" />

    <button type="button" class="table-tool-btn table-tool-btn--glyph" :class="{ on: state.bold }"
            aria-label="加粗" title="加粗 (Ctrl+B)" :aria-pressed="state.bold"
            @mousedown.prevent @click="emit('toggle-bold')"><b>B</b></button>
    <button type="button" class="table-tool-btn table-tool-btn--glyph" :class="{ on: state.italic }"
            aria-label="斜体" title="斜体 (Ctrl+I)" :aria-pressed="state.italic"
            @mousedown.prevent @click="emit('toggle-italic')"><i>I</i></button>
    <button type="button" class="table-tool-btn table-tool-btn--glyph" :class="{ on: state.underline }"
            aria-label="下划线" title="下划线 (Ctrl+U)" :aria-pressed="state.underline"
            @mousedown.prevent @click="emit('toggle-underline')"><u>U</u></button>
    <button type="button" class="table-tool-btn table-tool-btn--glyph" :class="{ on: state.strike }"
            aria-label="删除线" title="删除线" :aria-pressed="state.strike"
            @mousedown.prevent @click="emit('toggle-strike')"><s>S</s></button>
    <button type="button" class="table-tool-btn table-tool-btn--glyph" :class="{ on: state.code }"
            aria-label="行内代码" title="行内代码" :aria-pressed="state.code"
            @mousedown.prevent @click="emit('toggle-code')"><span class="table-tool-code">&lt;/&gt;</span></button>

    <button v-if="showLinkTool" type="button" class="table-tool-btn" data-link-entry :class="{ on: state.link }"
            aria-label="链接" :title="state.link ? '编辑链接' : '链接'" :aria-pressed="state.link"
            @mousedown.prevent @click="emit('link')">
      <AppIcon name="link" :size="15" />
    </button>
    <template v-if="showTextTools">
      <button type="button" class="table-tool-btn" aria-label="评论选中内容" title="评论选中内容"
              @mousedown.prevent @click="emit('comment')">
        <AppIcon name="comment" :size="15" />
      </button>
    </template>

    <span class="table-tool-sep" aria-hidden="true" />

    <button type="button" class="table-tool-btn table-copy table-tool-btn-text"
            :class="{ on: state.copyState === 'copied' }"
            aria-label="复制" :title="state.copyState === 'failed' ? '复制失败' : '复制选中单元格；未选择范围时复制整张表格'"
            @mousedown.prevent.stop @click="emit('copy')">
      {{ state.copyState === 'copied' ? '已复制' : state.copyState === 'failed' ? '复制失败' : '复制' }}
    </button>

    <template v-if="info.rowsSelected">
      <button type="button" class="table-tool-btn table-tool-btn--text-danger"
              aria-label="删除行" title="删除行"
              @mousedown.prevent @click="emit('delete-row')">
        <TableToolIcon name="delete-row" /><span>删除行</span>
      </button>
    </template>
    <template v-if="info.columnsSelected">
      <button type="button" class="table-tool-btn table-tool-btn--text-danger"
              aria-label="删除列" title="删除列"
              @mousedown.prevent @click="emit('delete-column')">
        <TableToolIcon name="delete-column" /><span>删除列</span>
      </button>
    </template>

    <div class="table-tool-wrap">
      <button type="button" class="table-tool-btn" :class="{ on: openPanel === 'more' }"
              aria-label="更多" title="更多表格操作" aria-haspopup="menu"
              :aria-expanded="openPanel === 'more'"
              @mousedown.prevent @click="togglePanel('more')">
        <TableToolIcon name="more" />
      </button>
      <div v-if="openPanel === 'more'" class="table-tools-popover table-tools-popover--right table-tools-menu"
           role="menu" aria-label="更多表格操作">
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
                :class="{ on: state.link }" role="menuitem"
                :title="state.link ? '编辑链接' : '为选中文字设置链接'"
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
  </div>
</template>
