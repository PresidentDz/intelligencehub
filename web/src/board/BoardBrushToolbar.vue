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
        <svg viewBox="0 0 28 28" width="26" height="26" aria-hidden="true">
          <path d="M19.8 3.6l4.6 4.6-9.8 10.6-4.9 1.5 1.5-4.9z" fill="#F54A45" stroke="#B8322E" stroke-width="1.2" stroke-linejoin="round" />
          <path d="M5 23.2c2.4.7 5-.4 5.7-2.3l1.6-4.3 4.3 3.4-2.3 1.6c-1.9 1.8-5.6 2.6-9.3 1.6z" fill="#2B2F36" />
          <path d="M11.4 15.7l4.2 3.3" stroke="#fff" stroke-width="1" opacity="0.55" />
        </svg>
      </button>
      <button type="button" class="bb-tool bb-tool-highlighter" :class="{ 'is-active': settings.mode === 'highlighter' }"
              title="荧光笔" aria-label="荧光笔" :aria-pressed="settings.mode === 'highlighter' ? 'true' : 'false'"
              data-brush-subtool="highlighter" @click="pickMode('highlighter')">
        <svg viewBox="0 0 28 28" width="26" height="26" aria-hidden="true">
          <path d="M16.2 4.2l6.8 6.2-8.4 9.2-4.6 1 1-4.6z" fill="#FFE928" stroke="#C7A800" stroke-width="1.2" stroke-linejoin="round" />
          <path d="M9.4 15.8l5 4.6-1.5 1.6H8l-1.4-3.2z" fill="#F5B400" stroke="#C7A800" stroke-width="1.2" stroke-linejoin="round" />
          <path d="M5 24.2h13" stroke="#FFE928" stroke-width="3.4" stroke-linecap="round" />
        </svg>
      </button>
      <button type="button" class="bb-tool bb-tool-eraser" :class="{ 'is-active': settings.mode === 'eraser' }"
              title="橡皮擦" aria-label="橡皮擦" :aria-pressed="settings.mode === 'eraser' ? 'true' : 'false'"
              data-brush-subtool="eraser" @click="pickMode('eraser')">
        <svg viewBox="0 0 28 28" width="26" height="26" aria-hidden="true">
          <path d="M5.2 17.2l8.4-9.4 8 6.6-8.4 9.4H8.4z" fill="#FFD6E7" stroke="#E5528F" stroke-width="1.3" stroke-linejoin="round" />
          <path d="M5.2 17.2l6.2 5.2" stroke="#E5528F" stroke-width="1.3" />
          <path d="M11.4 23.8H22" stroke="#E5528F" stroke-width="1.6" stroke-linecap="round" />
        </svg>
      </button>
    </div>
    <span class="bb-divider" role="separator" />
    <div class="bb-right">
      <div class="bb-slot">
        <button type="button" class="bb-btn bb-thickness" :class="{ 'is-active': popover === 'thickness', 'is-disabled': isEraser }"
                title="粗细" aria-label="粗细" :aria-expanded="popover === 'thickness' ? 'true' : 'false'"
                :disabled="isEraser" data-brush-action="thickness" @click="toggle('thickness')">
          <svg viewBox="0 0 20 20" width="20" height="20" aria-hidden="true">
            <path d="M3 6h14M3 10h14M3 14h14" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" />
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
        <svg viewBox="0 0 20 20" width="18" height="18" aria-hidden="true">
          <path d="M5 5l10 10M15 5L5 15" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" />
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
