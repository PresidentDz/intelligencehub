<script setup lang="ts">
/**
 * The bottom-centre brush toolbar (PRD F-58, B3 §3.8).
 *
 * A white capsule with the three sub-tools (pen / highlighter / eraser), a divider, the
 * thickness button, the colour button and the exit X. The thickness and colour popovers
 * edit the settings of the current pen (pen and highlighter keep their own colour and
 * width; the eraser has neither). The click handlers only emit: the editor owns the
 * settings, the store and the tool state.
 */
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import BoardColorPopover from './BoardColorPopover.vue'
import {
  BRUSH_COLORS,
  BRUSH_MAX_WIDTH,
  BRUSH_MIN_WIDTH,
  HIGHLIGHTER_WIDTH_FACTOR,
  type BrushMode,
  type BrushSettings,
} from './boardBrush'

const props = defineProps<{ settings: BrushSettings }>()

const emit = defineEmits<{
  (e: 'mode-change', mode: BrushMode): void
  (e: 'color-change', color: string): void
  (e: 'width-change', width: number): void
  (e: 'exit'): void
}>()

type PopoverKind = 'thickness' | 'color' | null
const popover = ref<PopoverKind>(null)
const root = ref<HTMLElement | null>(null)

const paintMode = computed<'pen' | 'highlighter'>(() => (props.settings.mode === 'highlighter' ? 'highlighter' : 'pen'))
const isEraser = computed(() => props.settings.mode === 'eraser')
const sub = computed(() => props.settings[paintMode.value])
const currentColor = computed(() => sub.value.color)
const currentWidth = computed(() => sub.value.width)
const visualWidth = computed(() => (paintMode.value === 'highlighter' ? currentWidth.value * HIGHLIGHTER_WIDTH_FACTOR : currentWidth.value))

function toggle(kind: Exclude<PopoverKind, null>): void {
  if (isEraser.value) return
  popover.value = popover.value === kind ? null : kind
}
function pickMode(mode: BrushMode): void {
  popover.value = null
  if (props.settings.mode !== mode) emit('mode-change', mode)
}
function onColor(color: string | null): void {
  if (color) emit('color-change', color)
}
function onWidthInput(event: Event): void {
  const value = Number((event.target as HTMLInputElement).value)
  if (Number.isFinite(value)) emit('width-change', value)
}

function onOutsidePointerDown(event: PointerEvent): void {
  if (!popover.value) return
  const target = event.target as Node | null
  if (root.value && target && root.value.contains(target)) return
  popover.value = null
}
function onKeyDownCapture(event: KeyboardEvent): void {
  if (event.key !== 'Escape' || !popover.value) return
  event.preventDefault()
  event.stopPropagation()
  popover.value = null
}

onMounted(() => {
  document.addEventListener('pointerdown', onOutsidePointerDown, true)
  window.addEventListener('keydown', onKeyDownCapture, true)
})
onBeforeUnmount(() => {
  document.removeEventListener('pointerdown', onOutsidePointerDown, true)
  window.removeEventListener('keydown', onKeyDownCapture, true)
})
watch(() => props.settings.mode, () => { popover.value = null })
</script>

<template>
  <div ref="root" class="brush-toolbar" role="toolbar" aria-label="画笔工具" data-brush-toolbar
       :data-brush-mode="settings.mode">
    <div class="bb-tools" role="group" aria-label="画笔类型">
      <button type="button" class="bb-tool bb-tool-pen" :class="{ 'is-active': settings.mode === 'pen' }"
              title="画笔" aria-label="画笔" :aria-pressed="settings.mode === 'pen' ? 'true' : 'false'"
              data-brush-subtool="pen" @click="pickMode('pen')">
        <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">
          <path d="M5 19l1.2-4.2L17.2 4a1.9 1.9 0 012.7 2.7L9 17.8 5 19zM14.6 6.6l2.8 2.8"
                fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" />
        </svg>
      </button>
      <button type="button" class="bb-tool bb-tool-highlighter" :class="{ 'is-active': settings.mode === 'highlighter' }"
              title="荧光笔" aria-label="荧光笔" :aria-pressed="settings.mode === 'highlighter' ? 'true' : 'false'"
              data-brush-subtool="highlighter" @click="pickMode('highlighter')">
        <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">
          <path d="M14.4 4.4l5.2 5.2-8 8H6l-1.4-4 9.8-9.2zM11.6 7.2l5.2 5.2M4 20.5h16"
                fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" />
        </svg>
      </button>
      <button type="button" class="bb-tool bb-tool-eraser" :class="{ 'is-active': settings.mode === 'eraser' }"
              title="橡皮擦" aria-label="橡皮擦" :aria-pressed="settings.mode === 'eraser' ? 'true' : 'false'"
              data-brush-subtool="eraser" @click="pickMode('eraser')">
        <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">
          <path d="M9 19l-4.5-4.5a1.4 1.4 0 010-2l7.5-7.5a1.4 1.4 0 012 0l4.5 4.5a1.4 1.4 0 010 2L11 19H9zM8.5 10l5.5 5.5M11 19h9"
                fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" />
        </svg>
      </button>
    </div>
    <span class="bb-divider" role="separator" />
    <div class="bb-right">
      <div class="bb-slot">
        <button type="button" class="bb-btn bb-thickness" :class="{ 'is-active': popover === 'thickness', 'is-disabled': isEraser }"
                title="粗细" aria-label="粗细" :aria-expanded="popover === 'thickness' ? 'true' : 'false'"
                :disabled="isEraser" data-brush-action="thickness" @click="toggle('thickness')">
          <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">
            <path d="M4 6h16M4 12h16M4 18h16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" />
          </svg>
          <span class="bb-caret" aria-hidden="true">▾</span>
        </button>
        <div v-if="popover === 'thickness'" class="bb-popover bb-thickness-popover" data-brush-thickness-popover>
          <div class="bb-pop-row">
            <span class="bb-pop-title">粗细</span>
            <span class="bb-pop-value" data-brush-width-value>{{ currentWidth }}px</span>
          </div>
          <input class="bb-slider" type="range" :min="BRUSH_MIN_WIDTH" :max="BRUSH_MAX_WIDTH" step="1"
                 :value="currentWidth" aria-label="粗细" data-brush-width-slider
                 :style="{ '--fill': `${((currentWidth - BRUSH_MIN_WIDTH) / (BRUSH_MAX_WIDTH - BRUSH_MIN_WIDTH)) * 100}%` }"
                 @input="onWidthInput" />
          <div v-if="paintMode === 'highlighter'" class="bb-pop-note" data-brush-visual-width>视觉宽度约 {{ visualWidth }}px</div>
        </div>
      </div>
      <div class="bb-slot">
        <button type="button" class="bb-btn bb-color" :class="{ 'is-active': popover === 'color', 'is-disabled': isEraser }"
                title="颜色" aria-label="颜色" :aria-expanded="popover === 'color' ? 'true' : 'false'"
                :disabled="isEraser" data-brush-action="color" @click="toggle('color')">
          <span class="bb-color-dot" :style="{ background: currentColor }" aria-hidden="true" />
          <span class="bb-caret" aria-hidden="true">▾</span>
        </button>
        <div v-if="popover === 'color'" class="bb-popover bb-color-popover" data-brush-color-popover>
          <BoardColorPopover :colors="BRUSH_COLORS" :current="currentColor" :columns="5" :large="false"
                             :show-custom="true" :show-opacity="false" title="颜色" aria-label="颜色"
                             kind="brush" @pick="onColor" />
        </div>
      </div>
      <button type="button" class="bb-btn bb-exit" title="退出画笔" aria-label="退出画笔" data-brush-exit
              @click="emit('exit')">
        <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">
          <path d="M6 6l12 12M18 6L6 18" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" />
        </svg>
      </button>
    </div>
  </div>
</template>

<style scoped>
.brush-toolbar {
  position: fixed;
  left: 50%;
  bottom: 24px;
  transform: translateX(-50%);
  z-index: 38;
  display: flex;
  align-items: center;
  width: 329px;
  height: 54px;
  padding: 0 24px 0 32px;
  box-sizing: border-box;
  border: 1px solid #dee0e3;
  border-radius: 40px;
  background: #fff;
  box-shadow: rgba(31, 35, 41, 0.06) 0 8px 24px 8px, rgba(31, 35, 41, 0.06) 0 6px 12px 0, rgba(31, 35, 41, 0.08) 0 4px 8px -8px;
  color: #1f2329;
}
.bb-tools { display: flex; align-items: center; gap: 4px; height: 100%; flex: none; }
.bb-tool {
  width: 40px;
  height: 40px;
  padding: 0;
  border: 0;
  border-radius: 10px;
  background: transparent;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
}
.bb-tool:hover { background: #eff0f1; }
.bb-tool.is-active { background: rgba(20, 86, 240, 0.1); }
.bb-divider { width: 1px; height: 32px; margin: 0 0 0 8px; background: #dee0e3; flex: none; }
.bb-right { display: flex; align-items: center; gap: 2px; margin-left: auto; height: 100%; }
.bb-slot { position: relative; }
.bb-btn {
  width: 40px;
  height: 40px;
  padding: 0;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: #1f2329;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 1px;
  cursor: pointer;
}
.bb-btn:hover:not(:disabled), .bb-btn.is-active { background: #eff0f1; }
.bb-btn:disabled, .bb-btn.is-disabled { color: #bbbFC4; cursor: default; }
.bb-caret { font-size: 8px; color: #646a73; line-height: 1; margin-top: 4px; }
.bb-color-dot { width: 18px; height: 18px; border-radius: 50%; border: 2px solid #fff; box-shadow: 0 0 0 1px #bbb; display: block; }
.bb-btn.is-disabled .bb-color-dot { opacity: 0.4; }
.bb-popover {
  position: absolute;
  bottom: calc(100% + 16px);
  left: 50%;
  transform: translateX(-50%);
  z-index: 2;
  box-sizing: border-box;
  border: 1px solid #dee0e3;
  border-radius: 8px;
  background: #fff;
  box-shadow: rgba(31, 35, 41, 0.12) 0 6px 16px;
}
.bb-thickness-popover { width: 168px; padding: 12px 14px; }
.bb-pop-row { display: flex; align-items: center; justify-content: space-between; margin-bottom: 10px; font-size: 13px; }
.bb-pop-title { color: #646a73; }
.bb-pop-value { color: #1f2329; font-weight: 500; }
.bb-slider {
  -webkit-appearance: none;
  appearance: none;
  width: 100%;
  height: 4px;
  border-radius: 2px;
  background: linear-gradient(to right, #1456f0 var(--fill, 4%), rgba(31, 35, 41, 0.15) var(--fill, 4%));
  outline: none;
  margin: 4px 0;
}
.bb-slider::-webkit-slider-thumb {
  -webkit-appearance: none;
  appearance: none;
  width: 16px;
  height: 16px;
  border-radius: 50%;
  background: #fff;
  border: 1px solid #dee0e3;
  box-shadow: 0 1px 3px rgba(31, 35, 41, 0.24);
  cursor: pointer;
}
.bb-slider::-moz-range-thumb {
  width: 16px;
  height: 16px;
  border-radius: 50%;
  background: #fff;
  border: 1px solid #dee0e3;
  box-shadow: 0 1px 3px rgba(31, 35, 41, 0.24);
  cursor: pointer;
}
.bb-pop-note { margin-top: 6px; font-size: 11px; color: #8f959e; text-align: center; }
.bb-color-popover { width: max-content; padding: 12px 14px 10px; }
.bb-color-popover :deep(.cp-title) { margin-bottom: 8px; font-size: 12px; color: #646a73; }
.bb-color-popover :deep(.cp-custom-label) { font-size: 12px; }
</style>
