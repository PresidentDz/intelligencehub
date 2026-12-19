<script setup lang="ts">
/**
 * The connector floating toolbar (PRD F-26 / F-34 / F-35 / F-36 / F-37).
 *
 * It is built on the reusable `BoardFloatingToolbar` shell. Every popover reads the real
 * values of the selected connector and writes one style patch (or a swap action, or the
 * label edit) through its emits, so the editor keeps history in one place.
 */
import { computed, ref, watch } from 'vue'
import BoardFloatingToolbar, { type ToolbarAnchor } from './BoardFloatingToolbar.vue'
import {
  CONNECTOR_CAPS,
  CONNECTOR_LABEL_FONT_SIZES,
  connectorCaps,
  connectorLabelStyle,
  connectorLabelText,
  connectorLineShape,
  connectorLineStyle,
  type BoardNode,
  type BoardTextAlign,
  type ConnectorCap,
  type ConnectorLineStyle,
  type ConnectorRoute,
} from './boardModel'

const props = defineProps<{
  node: BoardNode
  anchor: ToolbarAnchor | null
  open: boolean
  editable?: boolean
  dismissOnEscape?: boolean
  canPaste?: boolean
  hasStyleClipboard?: boolean
}>()

const emit = defineEmits<{
  (e: 'close'): void
  (e: 'update-style', patch: Record<string, unknown>): void
  (e: 'swap'): void
  (e: 'edit-label'): void
  (e: 'action', action: string): void
}>()

type PopoverKind = 'start' | 'end' | 'color' | 'style' | 'labelStyle' | 'more' | null
const popover = ref<PopoverKind>(null)

watch(() => props.node.localId, () => { popover.value = null })
watch(() => props.open, (open) => { if (!open) popover.value = null })

const style = computed(() => (props.node.style ?? {}) as Record<string, unknown>)
const caps = computed(() => connectorCaps(props.node))
const route = computed<ConnectorRoute>(() => connectorLineShape(props.node))
const lineStyle = computed<ConnectorLineStyle>(() => connectorLineStyle(props.node))
const strokeColor = computed(() => String(style.value.stroke ?? '#5f6b7a'))
const strokeWidth = computed(() => Number(style.value.strokeWidth ?? 2))
const opacityPercent = computed(() => Math.round(Number(style.value.opacity ?? 1) * 100))
const labelText = computed(() => connectorLabelText(props.node))
const labelStyle = computed(() => connectorLabelStyle(props.node))
const locked = computed(() => Boolean(props.node.data?.locked))

/** The 17 connector colours of PRD F-24/F-36 (row 1, then row 2). */
const COLORS = [
  '#FFFFFF', '#F5F5F5', '#EAE2FE', '#F0F4FC', '#D6DCF3', '#DFF5E5', '#FEF1CE', '#FEE3E2',
  '#000000', '#646A73', '#BBBFC4', '#8569CB', '#5178C6', '#5263A5', '#509863', '#D4B45B', '#D25D5A',
]
const LABEL_COLORS = ['#1F2329', '#8F959E', '#FFFFFF', '#8569CB', '#5178C6', '#509863', '#D4B45B', '#D48E5B', '#D25D5A']
const ROUTES: { id: ConnectorRoute; label: string; title: string }[] = [
  { id: 'polyline', label: '折线', title: '折线' },
  { id: 'rightAngle', label: '直角折线', title: '直角折线' },
  { id: 'straight', label: '直线', title: '直线' },
  { id: 'curve', label: '曲线', title: '曲线' },
]
const LINE_STYLES: { id: ConnectorLineStyle; label: string; title: string }[] = [
  { id: 'solid', label: '实线', title: '实线' },
  { id: 'dashed', label: '虚线', title: '虚线' },
  { id: 'dotted', label: '点线', title: '点线' },
]
const WIDTHS: { value: number; label: string; title: string }[] = [
  { value: 1, label: '极细', title: '极细 1px' },
  { value: 2, label: '细', title: '细 2px' },
  { value: 3, label: '中', title: '中 3px' },
  { value: 4, label: '粗', title: '粗 4px' },
]
const ALIGNS: { value: BoardTextAlign; label: string; title: string }[] = [
  { value: 'left', label: '左对齐', title: '左对齐' },
  { value: 'center', label: '居中', title: '居中' },
  { value: 'right', label: '右对齐', title: '右对齐' },
]
interface ConnectorMenuItem {
  id: string
  label: string
  shortcut?: string
  dividerBefore?: boolean
  disabled?: boolean
}

/** The object menu of a connector (PRD F-26): the shared object actions without flips. */
const moreItems = computed<ConnectorMenuItem[]>(() => {
  const canPaste = props.canPaste !== false
  const hasStyleClipboard = props.hasStyleClipboard !== false
  return [
    { id: 'copy', label: '复制', shortcut: '⌘C' },
    { id: 'copy-image', label: '复制为图片', shortcut: '⌘⇧C' },
    { id: 'paste', label: '粘贴', shortcut: '⌘V', disabled: !canPaste },
    { id: 'duplicate', label: '创建副本', shortcut: '⌘D' },
    { id: 'layer-up', label: '上移一层', shortcut: '⌘⌥]', dividerBefore: true },
    { id: 'layer-down', label: '下移一层', shortcut: '⌘⌥[' },
    { id: 'layer-top', label: '置顶', shortcut: '⌘]' },
    { id: 'layer-bottom', label: '置底', shortcut: '⌘[' },
    { id: 'copy-style', label: '复制样式', shortcut: '⌘⌥C', dividerBefore: true },
    { id: 'paste-style', label: '粘贴样式', shortcut: '⌘⌥V', disabled: !hasStyleClipboard },
    { id: 'rotate-cw', label: '顺时针旋转 90°', dividerBefore: true },
    { id: 'rotate-ccw', label: '逆时针旋转 90°' },
    { id: 'rotate-180', label: '旋转 180°' },
    { id: 'lock', label: '锁定 / 解锁', shortcut: '⌘⌥L', dividerBefore: true },
    { id: 'delete', label: '删除', shortcut: '⌫' },
  ]
})

function toggle(kind: PopoverKind) {
  popover.value = popover.value === kind ? null : kind
}
function closePopover() { popover.value = null }

function legacyArrowFor(start: ConnectorCap, end: ConnectorCap): 'none' | 'end' | 'both' {
  if (start !== 'none' && end !== 'none') return 'both'
  if (end !== 'none') return 'end'
  if (start !== 'none') return 'both'
  return 'none'
}
function setCap(end: 'start' | 'end', cap: ConnectorCap) {
  const next = { start: caps.value.start, end: caps.value.end }
  next[end] = cap
  emit('update-style', {
    [end === 'start' ? 'startCap' : 'endCap']: cap,
    arrow: legacyArrowFor(next.start, next.end),
  })
  closePopover()
}
function setStroke(color: string) {
  emit('update-style', { stroke: color })
  closePopover()
}
function setOpacity(event: Event) {
  const value = Number((event.target as HTMLInputElement).value)
  emit('update-style', { opacity: value / 100 })
}
function setRoute(value: ConnectorRoute) {
  emit('update-style', { lineShape: value })
}
function setLineStyle(value: ConnectorLineStyle) {
  emit('update-style', { lineStyle: value, dash: value === 'dashed' })
}
function setWidth(value: number) {
  emit('update-style', { strokeWidth: value })
}
function setLabelStyle(patch: Record<string, unknown>) {
  emit('update-style', patch)
}
function runAction(action: string) {
  emit('action', action)
  closePopover()
}
</script>

<template>
  <BoardFloatingToolbar :open="open && !!anchor && editable !== false" :anchor="anchor" :dismiss-on-escape="dismissOnEscape !== false" @close="emit('close')">
    <div class="connector-toolbar" data-connector-toolbar :data-connector-id="node.localId">
      <div class="ctb-slot">
        <button type="button" class="ctb-btn" :class="{ 'is-active': popover === 'start' }"
                data-action="connector-start-cap" title="起点样式" aria-label="起点样式"
                :aria-expanded="popover === 'start'" @click="toggle('start')">
          <svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M20 12H9M13 8l-4 4 4 4M5 5v14" /></svg>
        </button>
        <div v-if="popover === 'start'" class="ctb-popover cap-popover" data-cap-popover="start" role="menu" aria-label="起点样式">
          <button v-for="cap in CONNECTOR_CAPS" :key="cap.id" type="button" class="cap-item"
                  :class="{ 'is-active': caps.start === cap.id }" role="menuitemradio"
                  :data-cap="cap.id" :title="cap.label" :aria-label="cap.label"
                  :aria-checked="caps.start === cap.id" :aria-pressed="caps.start === cap.id"
                  @click="setCap('start', cap.id)">
            <span class="cap-check" aria-hidden="true">
              <svg v-if="caps.start === cap.id" viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12.5l4.5 4.5L19 7.5" /></svg>
            </span>
            <span class="cap-label">{{ cap.label }}</span>
          </button>
        </div>
      </div>

      <button type="button" class="ctb-btn" data-action="connector-swap-direction"
              title="切换方向" aria-label="切换方向" @click="emit('swap'); closePopover()">
        <svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M4 8h16M16 4l4 4-4 4M20 16H4M8 12l-4 4 4 4" /></svg>
      </button>

      <div class="ctb-slot">
        <button type="button" class="ctb-btn" :class="{ 'is-active': popover === 'end' }"
                data-action="connector-end-cap" title="终点样式" aria-label="终点样式"
                :aria-expanded="popover === 'end'" @click="toggle('end')">
          <svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M4 12h11M11 8l4 4-4 4M19 5v14" /></svg>
        </button>
        <div v-if="popover === 'end'" class="ctb-popover cap-popover" data-cap-popover="end" role="menu" aria-label="终点样式">
          <button v-for="cap in CONNECTOR_CAPS" :key="cap.id" type="button" class="cap-item"
                  :class="{ 'is-active': caps.end === cap.id }" role="menuitemradio"
                  :data-cap="cap.id" :title="cap.label" :aria-label="cap.label"
                  :aria-checked="caps.end === cap.id" :aria-pressed="caps.end === cap.id"
                  @click="setCap('end', cap.id)">
            <span class="cap-check" aria-hidden="true">
              <svg v-if="caps.end === cap.id" viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12.5l4.5 4.5L19 7.5" /></svg>
            </span>
            <span class="cap-label">{{ cap.label }}</span>
          </button>
        </div>
      </div>

      <div class="ctb-slot">
        <button type="button" class="ctb-btn" :class="{ 'is-active': popover === 'color' }"
                data-action="connector-color" title="颜色" aria-label="颜色"
                :aria-expanded="popover === 'color'" @click="toggle('color')">
          <span class="color-dot" :style="{ background: strokeColor }" aria-hidden="true" />
        </button>
        <div v-if="popover === 'color'" class="ctb-popover color-popover" data-color-popover role="dialog" aria-label="连线颜色">
          <div class="color-grid">
            <button v-for="color in COLORS" :key="color" type="button" class="color-cell"
                    :class="{ 'is-active': strokeColor.toLowerCase() === color.toLowerCase() }"
                    :data-color="color" :title="color" :aria-label="color"
                    :style="{ background: color }" @click="setStroke(color)" />
          </div>
          <label class="custom-color" title="自定义">
            <span>自定义</span>
            <input type="color" :value="strokeColor" data-custom-color aria-label="自定义颜色"
                   @input="emit('update-style', { stroke: ($event.target as HTMLInputElement).value })" />
          </label>
          <label class="opacity-row" title="不透明度">
            <span>不透明度</span>
            <input type="range" min="10" max="100" step="5" :value="opacityPercent" data-connector-opacity
                   aria-label="不透明度" @input="setOpacity" />
            <span class="opacity-value">{{ opacityPercent }}%</span>
          </label>
        </div>
      </div>

      <div class="ctb-slot">
        <button type="button" class="ctb-btn" :class="{ 'is-active': popover === 'style' }"
                data-action="connector-style" title="连线样式" aria-label="连线样式"
                :aria-expanded="popover === 'style'" @click="toggle('style')">
          <svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M4 9h16M4 15.5h4M10 15.5h4M16 15.5h4" /></svg>
        </button>
        <div v-if="popover === 'style'" class="ctb-popover style-popover" data-connector-style-popover role="dialog" aria-label="连线样式">
          <div class="style-title">连线样式</div>
          <div class="style-row">
            <button v-for="item in ROUTES" :key="item.id" type="button" class="style-option"
                    :class="{ 'is-active': route === item.id }" :data-connector-type="item.id"
                    :title="item.title" :aria-label="item.title" :aria-pressed="route === item.id"
                    @click="setRoute(item.id)">{{ item.label }}</button>
          </div>
          <div class="style-row">
            <button v-for="item in LINE_STYLES" :key="item.id" type="button" class="style-option"
                    :class="{ 'is-active': lineStyle === item.id }" :data-line-style="item.id"
                    :title="item.title" :aria-label="item.title" :aria-pressed="lineStyle === item.id"
                    @click="setLineStyle(item.id)">{{ item.label }}</button>
          </div>
          <div class="style-row width-row">
            <button v-for="item in WIDTHS" :key="item.value" type="button" class="style-option width-option"
                    :class="{ 'is-active': strokeWidth === item.value }" :data-width="item.value"
                    :title="item.title" :aria-label="item.title" :aria-pressed="strokeWidth === item.value"
                    @click="setWidth(item.value)">
              <span class="width-line" :style="{ height: `${item.value}px` }" aria-hidden="true" />
              <span class="width-text">{{ item.label }}</span>
            </button>
          </div>
        </div>
      </div>

      <button type="button" class="ctb-btn add-label-btn" data-action="connector-add-label"
              title="添加连线说明" aria-label="添加连线说明" @click="closePopover(); emit('edit-label')">
        <svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M4 7h9M8.5 7v10M6 17h5M18 6v6M15 9h6" /></svg>
      </button>

      <div v-if="labelText.trim()" class="ctb-slot">
        <button type="button" class="ctb-btn" :class="{ 'is-active': popover === 'labelStyle' }"
                data-action="connector-label-style" title="标签样式" aria-label="标签样式"
                :aria-expanded="popover === 'labelStyle'" @click="toggle('labelStyle')">
          <svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M7 6.5h11M14 6.5l-3 11M7.5 17.5h7" /></svg>
        </button>
        <div v-if="popover === 'labelStyle'" class="ctb-popover label-style-popover" data-label-style-popover role="dialog" aria-label="标签样式">
          <div class="style-title">标签样式</div>
          <div class="style-row">
            <button v-for="color in LABEL_COLORS" :key="color" type="button" class="color-cell label-color-cell"
                    :class="{ 'is-active': labelStyle.color.toLowerCase() === color.toLowerCase() }"
                    :data-label-color="color" :title="color" :aria-label="color" :style="{ background: color }"
                    @click="setLabelStyle({ labelColor: color })" />
            <input type="color" :value="labelStyle.color" data-label-custom-color aria-label="自定义文字颜色"
                   @input="setLabelStyle({ labelColor: ($event.target as HTMLInputElement).value })" />
          </div>
          <div class="style-row">
            <button v-for="size in CONNECTOR_LABEL_FONT_SIZES" :key="size" type="button" class="style-option size-option"
                    :class="{ 'is-active': labelStyle.fontSize === size }" :data-label-size="size"
                    :title="`${size}`" :aria-label="`字号 ${size}`" :aria-pressed="labelStyle.fontSize === size"
                    @click="setLabelStyle({ labelFontSize: size })">{{ size }}</button>
          </div>
          <div class="style-row">
            <button type="button" class="style-option" :class="{ 'is-active': labelStyle.bold }"
                    data-label-bold title="加粗" aria-label="加粗" :aria-pressed="labelStyle.bold"
                    @click="setLabelStyle({ labelBold: !labelStyle.bold })"><strong>B</strong></button>
            <button v-for="item in ALIGNS" :key="item.value" type="button" class="style-option"
                    :class="{ 'is-active': labelStyle.align === item.value }" :data-label-align="item.value"
                    :title="item.title" :aria-label="item.title" :aria-pressed="labelStyle.align === item.value"
                    @click="setLabelStyle({ labelAlign: item.value })">{{ item.label }}</button>
          </div>
        </div>
      </div>

      <div class="ctb-slot">
        <button type="button" class="ctb-btn" :class="{ 'is-active': popover === 'more' }"
                data-action="connector-more" title="更多" aria-label="更多"
                :aria-expanded="popover === 'more'" @click="toggle('more')">
          <svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><circle cx="5" cy="12" r="0.9" /><circle cx="12" cy="12" r="0.9" /><circle cx="19" cy="12" r="0.9" /></svg>
        </button>
        <div v-if="popover === 'more'" class="ctb-popover more-popover" data-connector-more-menu role="menu" aria-label="更多">
          <template v-for="action in moreItems" :key="action.id">
            <div v-if="action.dividerBefore" class="more-divider" role="separator" />
            <button type="button" class="more-item" role="menuitem"
                    :class="{ 'is-disabled': action.disabled }" :disabled="action.disabled"
                    :data-action="`connector-more-${action.id}`" :title="action.label"
                    @click="runAction(action.id)">
              <span class="more-label">{{ action.id === 'lock' && locked ? '解锁' : action.label }}</span>
              <span v-if="action.shortcut" class="more-shortcut">{{ action.shortcut }}</span>
            </button>
          </template>
        </div>
      </div>
    </div>
  </BoardFloatingToolbar>
</template>

<style scoped>
.connector-toolbar { display: flex; align-items: center; gap: 2px; }
.ctb-slot { position: relative; }
.ctb-btn {
  width: 36px; height: 32px; padding: 0; border: 0; border-radius: 5px;
  background: transparent; color: #1f2329; font-size: 13px; font-weight: 600;
  display: flex; align-items: center; justify-content: center; cursor: pointer;
}
.ctb-btn:hover, .ctb-btn.is-active { background: #eff0f1; }
.ctb-btn svg { display: block; width: 20px; height: 20px; fill: none; stroke: currentColor; stroke-width: 1.6; stroke-linecap: round; stroke-linejoin: round; }
.add-label-btn { width: 34px; font-size: 13px; }
.color-dot { width: 18px; height: 18px; border-radius: 50%; border: 2px solid #fff; box-shadow: 0 0 0 1px #bbb; display: block; }
.ctb-popover {
  position: absolute; top: calc(100% + 9px); z-index: 2;
  padding: 8px; border: 1px solid #dee0e3; border-radius: 6px; background: #fff;
  box-shadow: 0 6px 16px rgba(31, 35, 41, 0.16); box-sizing: border-box;
}
.cap-popover { left: 0; width: 118px; padding: 6px; display: flex; flex-direction: column; gap: 2px; }
.cap-item { display: flex; align-items: center; gap: 4px; height: 30px; padding: 0 6px; border: 0; border-radius: 4px; background: transparent; font-size: 12px; color: #1f2329; text-align: left; cursor: pointer; white-space: nowrap; }
.cap-item:hover { background: #eff0f1; }
.cap-item.is-active { color: #1456f0; background: rgba(20, 86, 240, 0.08); }
.cap-check { display: inline-flex; align-items: center; justify-content: center; width: 12px; color: #1456f0; font-size: 12px; }
.color-popover { left: 50%; transform: translateX(-50%); width: 264px; }
.color-grid { display: grid; grid-template-columns: repeat(9, 22px); gap: 6px; justify-content: center; }
.color-cell { width: 22px; height: 22px; padding: 0; border: 1px solid #dee0e3; border-radius: 50%; cursor: pointer; }
.color-cell.is-active { outline: 2px solid #1456f0; outline-offset: 1px; }
.custom-color, .opacity-row { display: flex; align-items: center; gap: 8px; margin-top: 8px; font-size: 12px; color: #646a73; }
.custom-color input { width: 28px; height: 22px; padding: 0; border: 1px solid #dee0e3; border-radius: 4px; background: #fff; }
.opacity-row input { flex: 1; }
.opacity-value { width: 36px; text-align: right; color: #1f2329; }
.style-popover { left: 50%; transform: translateX(-50%); width: 184px; }
.style-title { font-size: 12px; color: #646a73; margin-bottom: 6px; }
.style-row { display: flex; flex-wrap: wrap; gap: 4px; margin-bottom: 6px; }
.style-option { padding: 4px 7px; border: 0; border-radius: 4px; background: transparent; font-size: 12px; color: #1f2329; cursor: pointer; }
.style-option:hover { background: #eff0f1; }
.style-option.is-active { background: rgba(20, 86, 240, 0.1); color: #1456f0; }
.width-option { display: inline-flex; flex-direction: column; align-items: center; gap: 2px; min-width: 36px; }
.width-line { display: block; width: 22px; background: currentColor; border-radius: 2px; }
.width-text { font-size: 10px; }
.label-style-popover { right: 0; width: 224px; }
.label-color-cell { width: 20px; height: 20px; }
.size-option { min-width: 28px; }
.more-popover { right: 0; width: 196px; padding: 6px 0; display: flex; flex-direction: column; }
.more-item { display: flex; align-items: center; justify-content: space-between; gap: 8px; height: 30px; margin: 0 6px; padding: 0 8px; border: 0; border-radius: 4px; background: transparent; text-align: left; font-size: 14px; color: #1f2329; cursor: pointer; }
.more-item:hover:not(:disabled) { background: #eff0f1; }
.more-item:disabled, .more-item.is-disabled { color: #bbbfc4; cursor: default; }
.more-label { flex: 1; white-space: nowrap; }
.more-shortcut { flex: none; font-size: 12px; color: #8f959e; }
.more-divider { height: 1px; margin: 4px 0; background: #dee0e3; }
</style>
