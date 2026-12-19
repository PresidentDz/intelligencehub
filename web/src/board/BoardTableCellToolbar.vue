<script setup lang="ts">
/**
 * The floating toolbar of a selected table cell or cell range (PRD F-56).
 *
 * It offers fill, text colour, font size, font settings (bold / italic / underline /
 * strikethrough / alignment) and the three alignment buttons. Every control reads the
 * resolved style of the top-left selected cell and writes one per-cell style patch.
 */
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import BoardFloatingToolbar, { type ToolbarAnchor } from './BoardFloatingToolbar.vue'
import BoardColorPopover from './BoardColorPopover.vue'
import BoardTextColorPopover from './BoardTextColorPopover.vue'
import BoardFontSizeMenu from './BoardFontSizeMenu.vue'
import BoardFontSettingsPopover from './BoardFontSettingsPopover.vue'
import {
  FILL_PALETTE,
  TEXT_ALIGNS,
  fillPatch,
  textBackgroundPatch,
  textColorOpacityPatch,
  textColorPatch,
} from './boardPalettes'
import {
  isNoColor,
  type BoardNode,
  type BoardTextAlign,
} from './boardModel'
import {
  canMergeRange,
  canSplitRange,
  selectionRangeOf,
  tableLayout,
  tableResolvedCellStyle,
  type TableSelection,
} from './boardTable'

const props = withDefaults(defineProps<{
  node: BoardNode
  selection: TableSelection
  anchor: ToolbarAnchor | null
  open: boolean
  editable?: boolean
  dismissOnEscape?: boolean
}>(), { editable: true, dismissOnEscape: true })

const emit = defineEmits<{
  (e: 'close'): void
  (e: 'update-style', patch: Record<string, unknown>): void
  (e: 'action', action: string): void
  (e: 'more', rect: { left: number; top: number; right: number; bottom: number }): void
}>()

type PopoverKind = 'fill' | 'textColor' | 'fontSize' | 'fontSetting' | null
const popover = ref<PopoverKind>(null)

watch(() => `${props.node.localId}:${props.selection.r1}:${props.selection.c1}:${props.selection.kind}`, () => { popover.value = null })
watch(() => props.open, (open) => { if (!open) popover.value = null })

const layout = computed(() => tableLayout(props.node))
const range = computed(() => selectionRangeOf(layout.value.data, props.selection))
const canMerge = computed(() => canMergeRange(layout.value.data, range.value))
const canSplit = computed(() => canSplitRange(layout.value.data, range.value))
const resolved = computed(() => tableResolvedCellStyle(props.node, layout.value, props.selection.r1, props.selection.c1))
const fillColor = computed<string | null>(() => (resolved.value.fill && !isNoColor(resolved.value.fill) ? resolved.value.fill : null))
const textColor = computed(() => resolved.value.color)
const textBackground = computed(() => resolved.value.textBackground)
const fontSize = computed(() => resolved.value.fontSize)
const formatNode = computed<BoardNode>(() => ({
  ...props.node,
  style: {
    ...(props.node.style ?? {}),
    bold: resolved.value.bold,
    italic: resolved.value.italic,
    underline: resolved.value.underline,
    strikethrough: resolved.value.strikethrough,
    textAlign: resolved.value.textAlign,
    color: resolved.value.color,
    fontSize: resolved.value.fontSize,
    textBackground: resolved.value.textBackground ?? 'transparent',
    textColorOpacity: resolved.value.textColorOpacity,
  },
}))
const textStyle = computed(() => ({
  textColorOpacity: resolved.value.textColorOpacity,
}))

function toggle(kind: PopoverKind) {
  popover.value = popover.value === kind ? null : kind
}
function closePopover() { popover.value = null }

const root = ref<HTMLElement | null>(null)
function onOutsidePointerDown(event: PointerEvent) {
  if (!popover.value) return
  const target = event.target as Node | null
  if (root.value && target && root.value.contains(target)) return
  popover.value = null
}
onMounted(() => document.addEventListener('pointerdown', onOutsidePointerDown, true))
onBeforeUnmount(() => document.removeEventListener('pointerdown', onOutsidePointerDown, true))

function onFillPick(color: string | null) {
  emit('update-style', fillPatch(color))
}
function onFontSize(size: number) {
  emit('update-style', { fontSize: size })
  closePopover()
}
function setAlign(align: BoardTextAlign) {
  emit('update-style', { textAlign: align })
}
function openMore(event: MouseEvent) {
  closePopover()
  const target = event.currentTarget as HTMLElement | null
  const rect = target?.getBoundingClientRect()
  if (!rect) return
  emit('more', { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom })
}
</script>

<template>
  <BoardFloatingToolbar :open="open && !!anchor && editable !== false" :anchor="anchor"
                        :dismiss-on-escape="dismissOnEscape !== false" :dismiss-on-outside="false"
                        @close="emit('close')">
    <div ref="root" class="cell-toolbar" data-table-cell-toolbar data-node-type="table" :data-object-id="node.localId">
      <button type="button" class="otb-btn otb-text" data-action="merge" title="合并单元格" aria-label="合并单元格"
              :disabled="!canMerge" :class="{ 'is-disabled': !canMerge }" @click="emit('action', 'merge')">合并</button>
      <button type="button" class="otb-btn otb-text" data-action="split" title="拆分单元格" aria-label="拆分单元格"
              :disabled="!canSplit" :class="{ 'is-disabled': !canSplit }" @click="emit('action', 'split')">拆分</button>
      <span class="otb-divider" role="separator" />
      <div class="otb-slot">
        <button type="button" class="otb-btn" :class="{ 'is-active': popover === 'fill' }"
                data-action="cell-fill" title="填充" aria-label="填充"
                :aria-expanded="popover === 'fill'" @click="toggle('fill')">
          <span class="otb-dot is-square" :class="{ 'is-none': fillColor == null }"
                :style="fillColor ? { background: fillColor } : undefined" aria-hidden="true" />
          <span class="otb-caret" aria-hidden="true">▾</span>
        </button>
        <div v-if="popover === 'fill'" class="otb-popover" data-cell-fill-popover>
          <div class="otb-pad">
            <BoardColorPopover :colors="FILL_PALETTE" :current="fillColor" :show-opacity="false"
                               :show-custom="true" :columns="9" kind="fill"
                               aria-label="单元格填充颜色" @pick="onFillPick" />
          </div>
        </div>
      </div>
      <div class="otb-slot">
        <button type="button" class="otb-btn" :class="{ 'is-active': popover === 'textColor' }"
                data-action="font-color" title="文字颜色" aria-label="文字颜色"
                :aria-expanded="popover === 'textColor'" @click="toggle('textColor')">
          <span class="otb-font-a" aria-hidden="true">A</span>
          <span class="otb-font-bar" :style="{ background: textColor }" aria-hidden="true" />
          <span class="otb-caret" aria-hidden="true">▾</span>
        </button>
        <div v-if="popover === 'textColor'" class="otb-popover" data-font-color-popover-host>
          <div class="otb-pad">
            <BoardTextColorPopover :color="textColor" :text-background="textBackground" :style="textStyle"
                                   @color="emit('update-style', textColorPatch($event))"
                                   @background="emit('update-style', textBackgroundPatch($event))"
                                   @opacity="emit('update-style', textColorOpacityPatch($event))" />
          </div>
        </div>
      </div>
      <div class="otb-slot">
        <button type="button" class="otb-btn otb-size-btn" :class="{ 'is-active': popover === 'fontSize' }"
                data-action="font-size" title="字号" aria-label="字号"
                :aria-expanded="popover === 'fontSize'" @click="toggle('fontSize')">
          <span class="otb-size-value" data-font-size-value>{{ fontSize }}</span>
          <span class="otb-caret" aria-hidden="true">▾</span>
        </button>
        <div v-if="popover === 'fontSize'" class="otb-popover is-plain otb-size-popover" data-font-size-popover>
          <BoardFontSizeMenu :current="fontSize" @select="onFontSize" />
        </div>
      </div>
      <div class="otb-slot">
        <button type="button" class="otb-btn" :class="{ 'is-active': popover === 'fontSetting' }"
                data-action="font-setting" title="字体设置" aria-label="字体设置"
                :aria-expanded="popover === 'fontSetting'" @click="toggle('fontSetting')">
          <svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M7 6.5h11M14 6.5l-3 11M7.5 17.5h7" /></svg>
          <span class="otb-caret" aria-hidden="true">▾</span>
        </button>
        <div v-if="popover === 'fontSetting'" class="otb-popover is-plain" data-font-setting-popover-host>
          <BoardFontSettingsPopover :node="formatNode" @patch="emit('update-style', $event)" />
        </div>
      </div>
      <span class="otb-divider" role="separator" />
      <button v-for="item in TEXT_ALIGNS" :key="item.value" type="button"
              class="otb-btn otb-align" :class="{ 'is-active': resolved.textAlign === item.value }"
              :data-action="`align-${item.value}`" :title="item.label" :aria-label="item.label"
              :aria-pressed="resolved.textAlign === item.value" @click="setAlign(item.value)">
        <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">
          <path v-if="item.value === 'left'" d="M4 6h16M4 12h10M4 18h14" />
          <path v-else-if="item.value === 'center'" d="M4 6h16M7 12h10M5 18h14" />
          <path v-else d="M4 6h16M10 12h10M6 18h14" />
        </svg>
      </button>
      <span class="otb-divider" role="separator" />
      <div class="otb-slot">
        <button type="button" class="otb-btn otb-more" data-action="object-more" title="更多" aria-label="更多"
                @click="openMore">
          <svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><circle cx="5" cy="12" r="0.9" /><circle cx="12" cy="12" r="0.9" /><circle cx="19" cy="12" r="0.9" /></svg>
        </button>
      </div>
    </div>
  </BoardFloatingToolbar>
</template>

<style scoped>
.cell-toolbar { display: flex; align-items: center; gap: 2px; }
.otb-slot { position: relative; }
.otb-btn {
  height: 32px;
  min-width: 32px;
  padding: 0 6px;
  border: 0;
  border-radius: 5px;
  background: transparent;
  color: #1f2329;
  font-size: 13px;
  font-weight: 500;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 2px;
  cursor: pointer;
}
.otb-btn:hover:not(:disabled), .otb-btn.is-active { background: #eff0f1; }
.otb-btn:disabled, .otb-btn.is-disabled { color: #bbbfc4; cursor: default; }
.otb-text { padding: 0 8px; white-space: nowrap; }
.otb-btn svg { display: block; width: 20px; height: 20px; fill: none; stroke: currentColor; stroke-width: 1.6; stroke-linecap: round; stroke-linejoin: round; }
.otb-caret { font-size: 9px; color: #646a73; line-height: 1; }
.otb-divider { width: 1px; height: 24px; margin: 0 3px; background: #dee0e3; flex: none; }
.otb-dot { width: 18px; height: 18px; border-radius: 50%; border: 2px solid #fff; box-shadow: 0 0 0 1px #bbb; display: block; }
.otb-dot.is-square { border-radius: 4px; }
.otb-dot.is-none {
  background: linear-gradient(to top right, transparent calc(50% - 1px), #d25d5a calc(50% - 1px),
    #d25d5a calc(50% + 1px), transparent calc(50% + 1px)), #fff;
}
.otb-font-a { font-size: 15px; font-weight: 600; line-height: 1; }
.otb-font-bar { width: 14px; height: 3px; border-radius: 1px; align-self: flex-end; margin-bottom: 7px; margin-left: -10px; }
.otb-size-btn { min-width: 48px; }
.otb-size-value { font-size: 13px; min-width: 16px; text-align: center; }
.otb-align { padding: 0 4px; min-width: 30px; }
.otb-more { font-size: 16px; font-weight: 600; width: 30px; min-width: 30px; padding: 0; }
.otb-popover { position: absolute; top: calc(100% + 9px); left: 0; z-index: 2; }
.otb-popover .otb-pad {
  padding: 12px;
  border: 1px solid #dee0e3;
  border-radius: 6px;
  background: #fff;
  box-shadow: 0 6px 16px rgba(31, 35, 41, 0.16);
}
.otb-popover.is-plain { background: transparent; border: 0; box-shadow: none; }
.otb-size-popover { left: 50%; transform: translateX(-50%); }
</style>
