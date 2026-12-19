<script setup lang="ts">
/**
 * The floating toolbar of a single shape, text box or note (PRD F-23, F-24, F-25, F-27).
 *
 * It is built on the reusable `BoardFloatingToolbar` shell and shows only the controls that
 * apply to the object kind: shapes get 更改图形 / 填充 / 边框, notes get 便签颜色, and all
 * three get 文字颜色 / 字号 / 字体设置 plus the `···` object menu. Every popover reads the
 * real value of the selected object and emits one style patch, so the editor keeps one undo
 * step for every change.
 */
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import BoardFloatingToolbar, { type ToolbarAnchor } from './BoardFloatingToolbar.vue'
import BoardColorPopover from './BoardColorPopover.vue'
import BoardBorderPopover from './BoardBorderPopover.vue'
import BoardTextColorPopover from './BoardTextColorPopover.vue'
import BoardFontSizeMenu from './BoardFontSizeMenu.vue'
import BoardFontSettingsPopover from './BoardFontSettingsPopover.vue'
import BoardShapePanel from './BoardShapePanel.vue'
import { isShapeId, type ShapeId } from './shapes'
import {
  BRUSH_COLORS,
  BRUSH_MAX_WIDTH,
  BRUSH_MIN_WIDTH,
  freehandEffectiveWidth,
  freehandStrokeColor,
  freehandUserWidth,
  isFreehandShape,
} from './boardBrush'
import {
  FILL_PALETTE,
  STICKY_PALETTE,
  fillPatch,
  fontSizeLabel,
  opacityPatch,
  opacityPercentOf,
  textBackgroundPatch,
  textColorOpacityPatch,
  textColorPatch,
} from './boardPalettes'
import {
  isNoColor,
  isStickyAutoFont,
  nodeStrokeStyle,
  nodeTextBackground,
  nodeTextColor,
  stickyColorOf,
  type BoardNode,
  type BoardStrokeStyle,
} from './boardModel'

const props = withDefaults(defineProps<{
  node: BoardNode
  anchor: ToolbarAnchor | null
  open: boolean
  /** Distance from the selection frame to the toolbar; the editor widens it to clear the
   *  quick create dots (Feishu parity). */
  gap?: number
  editable?: boolean
  dismissOnEscape?: boolean
}>(), { gap: 8, editable: true, dismissOnEscape: true })

const emit = defineEmits<{
  (e: 'close'): void
  (e: 'update-style', patch: Record<string, unknown>): void
  (e: 'change-shape', id: ShapeId): void
  (e: 'more', rect: { left: number; top: number; right: number; bottom: number }): void
}>()

type PopoverKind = 'changeShape' | 'fill' | 'border' | 'stickyColor' | 'textColor' | 'fontSize' | 'fontSetting' | 'brushColor' | 'brushWidth' | null
const popover = ref<PopoverKind>(null)

watch(() => props.node.localId, () => { popover.value = null })
watch(() => props.open, (open) => { if (!open) popover.value = null })

const isFreehand = computed(() => isFreehandShape(props.node))
const isShape = computed(() => props.node.type === 'shape' && !isFreehand.value)
const isSticky = computed(() => props.node.type === 'sticky')
const brushColor = computed(() => freehandStrokeColor(props.node))
const brushWidth = computed(() => freehandUserWidth(props.node))
const brushVisualWidth = computed(() => freehandEffectiveWidth(props.node))
const style = computed(() => (props.node.style ?? {}) as Record<string, unknown>)

const fillColor = computed<string | null>(() => {
  if (isSticky.value) return stickyColorOf(props.node.style)
  const raw = props.node.style?.fill
  return isNoColor(raw) ? null : String(raw)
})
const borderStyle = computed<BoardStrokeStyle>(() => nodeStrokeStyle(props.node))
const borderStroke = computed(() => String(props.node.style?.stroke ?? '#000000'))
const borderWidth = computed(() => {
  const value = Number(style.value.strokeWidth)
  return Number.isFinite(value) && value > 0 ? value : 2
})
const opacityPercent = computed(() => opacityPercentOf(style.value))
const textColor = computed(() => nodeTextColor(props.node))
const textBackground = computed(() => nodeTextBackground(props.node))
const fontSizeText = computed(() => fontSizeLabel(props.node))
const fontSizeAuto = computed(() => isStickyAutoFont(props.node))
const numericFontSize = computed<number | null>(() => {
  const value = Number(style.value.fontSize)
  return Number.isFinite(value) && value > 0 ? value : null
})
const shapeSubtype = computed<ShapeId | null>(() => (isShapeId(props.node.subtype) ? props.node.subtype : null))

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

function chooseShape(id: ShapeId) {
  emit('change-shape', id)
  closePopover()
}
function onBrushColor(color: string | null) {
  if (color) emit('update-style', { stroke: color })
}
function onBrushWidth(event: Event) {
  const value = Number((event.target as HTMLInputElement).value)
  if (!Number.isFinite(value)) return
  emit('update-style', { strokeWidth: Math.max(BRUSH_MIN_WIDTH, Math.min(BRUSH_MAX_WIDTH, Math.round(value))) })
}

function onFillPick(color: string | null) {
  emit('update-style', fillPatch(color))
}
function onStickyPick(color: string | null) {
  if (color) emit('update-style', fillPatch(color))
}
function onBorderPatch(patch: Record<string, unknown>) {
  emit('update-style', patch)
}
function onFontSize(size: number) {
  emit('update-style', { fontSize: size })
  closePopover()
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
  <BoardFloatingToolbar :open="open && !!anchor && editable !== false" :anchor="anchor" :gap="gap"
                        :dismiss-on-escape="dismissOnEscape !== false" :dismiss-on-outside="false"
                        @close="emit('close')">
    <div ref="root" class="object-toolbar" data-object-toolbar :data-node-type="node.type" :data-object-id="node.localId">
      <template v-if="isFreehand">
        <div class="otb-slot">
          <button type="button" class="otb-btn" :class="{ 'is-active': popover === 'brushColor' }"
                  data-action="brush-color" title="颜色" aria-label="颜色"
                  :aria-expanded="popover === 'brushColor'" @click="toggle('brushColor')">
            <span class="otb-dot" :style="{ background: brushColor }" aria-hidden="true" />
            <span class="otb-caret" aria-hidden="true">▾</span>
          </button>
          <div v-if="popover === 'brushColor'" class="otb-popover" data-brush-color-popover>
            <div class="otb-pad">
              <BoardColorPopover :colors="BRUSH_COLORS" :current="brushColor" :columns="5"
                                 :show-custom="true" :show-opacity="false" title="颜色" aria-label="颜色"
                                 kind="brush" @pick="onBrushColor" />
            </div>
          </div>
        </div>
        <div class="otb-slot">
          <button type="button" class="otb-btn otb-size-btn" :class="{ 'is-active': popover === 'brushWidth' }"
                  data-action="brush-width" title="粗细" aria-label="粗细"
                  :aria-expanded="popover === 'brushWidth'" @click="toggle('brushWidth')">
            <span class="otb-size-value" data-brush-width-label>{{ brushWidth }}px</span>
            <span class="otb-caret" aria-hidden="true">▾</span>
          </button>
          <div v-if="popover === 'brushWidth'" class="otb-popover" data-brush-width-popover>
            <div class="otb-pad brush-width-pad">
              <div class="otb-bw-row">
                <span>粗细</span>
                <span data-brush-width-value>{{ brushWidth }}px</span>
              </div>
              <input type="range" :min="BRUSH_MIN_WIDTH" :max="BRUSH_MAX_WIDTH" step="1"
                     :value="brushWidth" aria-label="粗细" data-brush-width-slider @input="onBrushWidth" />
              <div v-if="node.data?.mode === 'highlighter'" class="otb-bw-note">视觉宽度约 {{ brushVisualWidth }}px</div>
            </div>
          </div>
        </div>
        <span class="otb-divider" role="separator" />
        <div class="otb-slot">
          <button type="button" class="otb-btn otb-more" data-action="object-more" title="更多" aria-label="更多"
                  @click="openMore">
            <svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><circle cx="5" cy="12" r="0.9" /><circle cx="12" cy="12" r="0.9" /><circle cx="19" cy="12" r="0.9" /></svg>
          </button>
        </div>
      </template>
      <template v-else>
      <template v-if="isShape">
        <div class="otb-slot">
          <button type="button" class="otb-btn otb-change-shape" :class="{ 'is-active': popover === 'changeShape' }"
                  data-action="change-shape" title="更改图形" aria-label="更改图形"
                  :aria-expanded="popover === 'changeShape'" @click="toggle('changeShape')">
            <svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="4" width="11" height="11" rx="2" /><circle cx="15.5" cy="15.5" r="4.5" /></svg>
            <span class="otb-caret" aria-hidden="true">▾</span>
          </button>
          <div v-if="popover === 'changeShape'" class="otb-popover is-plain" data-change-shape-popover>
            <BoardShapePanel :current="shapeSubtype" title="更改图形" @select="chooseShape" />
          </div>
        </div>
        <span class="otb-divider" role="separator" />
        <div class="otb-slot">
          <button type="button" class="otb-btn" :class="{ 'is-active': popover === 'fill' }"
                  data-action="fill-color" title="填充颜色" aria-label="填充颜色"
                  :aria-expanded="popover === 'fill'" @click="toggle('fill')">
            <span class="otb-dot" :class="{ 'is-none': fillColor == null }"
                  :style="fillColor ? { background: fillColor } : undefined" aria-hidden="true" />
            <span class="otb-caret" aria-hidden="true">▾</span>
          </button>
          <div v-if="popover === 'fill'" class="otb-popover" data-fill-popover>
            <div class="otb-pad">
              <BoardColorPopover :colors="FILL_PALETTE" :current="fillColor" :opacity="opacityPercent"
                                 :show-opacity="true" :show-custom="true" :columns="9" kind="fill"
                                 aria-label="填充颜色" @pick="onFillPick"
                                 @opacity="emit('update-style', opacityPatch($event))" />
            </div>
          </div>
        </div>
        <div class="otb-slot">
          <button type="button" class="otb-btn" :class="{ 'is-active': popover === 'border' }"
                  data-action="border-style" title="边框样式" aria-label="边框样式"
                  :aria-expanded="popover === 'border'" @click="toggle('border')">
            <span class="otb-ring" :class="{ 'is-none': borderStyle === 'none' }"
                  :style="{ borderColor: borderStyle === 'none' ? '#BBBFC4' : borderStroke }" aria-hidden="true" />
            <span class="otb-caret" aria-hidden="true">▾</span>
          </button>
          <div v-if="popover === 'border'" class="otb-popover" data-border-style-popover>
            <div class="otb-pad">
              <BoardBorderPopover :stroke="borderStroke" :stroke-style="borderStyle" :stroke-width="borderWidth"
                                  :opacity="opacityPercent" @patch="onBorderPatch" />
            </div>
          </div>
        </div>
      </template>

      <div v-if="isSticky" class="otb-slot">
        <button type="button" class="otb-btn" :class="{ 'is-active': popover === 'stickyColor' }"
                data-action="sticky-color" title="便签颜色" aria-label="便签颜色"
                :aria-expanded="popover === 'stickyColor'" @click="toggle('stickyColor')">
          <span class="otb-dot is-square" :style="fillColor ? { background: fillColor } : undefined" aria-hidden="true" />
          <span class="otb-caret" aria-hidden="true">▾</span>
        </button>
        <div v-if="popover === 'stickyColor'" class="otb-popover" data-sticky-color-popover>
          <div class="otb-pad">
            <BoardColorPopover :colors="STICKY_PALETTE" :current="fillColor" :columns="3" :large="true"
                               :show-custom="false" :show-opacity="false" kind="sticky" title="便签颜色"
                               aria-label="便签颜色" @pick="onStickyPick" />
          </div>
        </div>
      </div>

      <span v-if="isShape || isSticky" class="otb-divider" role="separator" />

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
            <BoardTextColorPopover :color="textColor" :text-background="textBackground" :style="style"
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
          <span class="otb-size-value" data-font-size-value>{{ fontSizeText }}</span>
          <span class="otb-caret" aria-hidden="true">▾</span>
        </button>
        <div v-if="popover === 'fontSize'" class="otb-popover is-plain otb-size-popover" data-font-size-popover>
          <BoardFontSizeMenu :current="numericFontSize" :auto="fontSizeAuto" @select="onFontSize" />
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
          <BoardFontSettingsPopover :node="node" @patch="emit('update-style', $event)" />
        </div>
      </div>

      <span class="otb-divider" role="separator" />

      <div class="otb-slot">
        <button type="button" class="otb-btn otb-more" data-action="object-more" title="更多" aria-label="更多"
                @click="openMore">
          <svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><circle cx="5" cy="12" r="0.9" /><circle cx="12" cy="12" r="0.9" /><circle cx="19" cy="12" r="0.9" /></svg>
        </button>
      </div>
      </template>
    </div>
  </BoardFloatingToolbar>
</template>

<style scoped>
.object-toolbar { display: flex; align-items: center; gap: 2px; }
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
.otb-btn:hover, .otb-btn.is-active { background: #eff0f1; }
.otb-btn svg { display: block; width: 20px; height: 20px; fill: none; stroke: currentColor; stroke-width: 1.6; stroke-linecap: round; stroke-linejoin: round; }
.otb-change-shape { padding: 0 4px; }
.otb-caret { font-size: 9px; color: #646a73; line-height: 1; }
.otb-divider { width: 1px; height: 24px; margin: 0 3px; background: #dee0e3; flex: none; }
.otb-dot { width: 18px; height: 18px; border-radius: 50%; border: 2px solid #fff; box-shadow: 0 0 0 1px #bbb; display: block; }
.otb-dot.is-square { border-radius: 4px; }
.otb-dot.is-none {
  background: linear-gradient(to top right, transparent calc(50% - 1px), #d25d5a calc(50% - 1px),
    #d25d5a calc(50% + 1px), transparent calc(50% + 1px)), #fff;
}
.otb-ring { width: 16px; height: 16px; border: 2px solid #000000; border-radius: 4px; display: block; box-sizing: border-box; }
.otb-ring.is-none { border-style: dashed; }
.otb-font-a { font-size: 15px; font-weight: 600; line-height: 1; }
.otb-font-bar { width: 14px; height: 3px; border-radius: 1px; align-self: flex-end; margin-bottom: 7px; margin-left: -10px; }
.otb-size-btn { min-width: 48px; }
.otb-size-value { font-size: 13px; min-width: 16px; text-align: center; }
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
.brush-width-pad { width: 168px; }
.otb-bw-row { display: flex; justify-content: space-between; margin-bottom: 8px; font-size: 13px; color: #646a73; }
.otb-bw-row span:last-child { color: #1f2329; font-weight: 500; }
.brush-width-pad input[type="range"] { width: 100%; accent-color: #1456f0; }
.otb-bw-note { margin-top: 6px; font-size: 11px; color: #8f959e; text-align: center; }
</style>
