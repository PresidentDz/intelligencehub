<script setup lang="ts">
/**
 * The floating toolbar of a selected section (PRD board-section-and-exit-view F-5/F-6/F-10):
 * rename title (pencil), fill panel (无填充 + 8 theme colours, opacity slider 0..100%, step 1%)
 * and the `···` menu (copy / paste / duplicate / layer / delete / 移除分区).
 */
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import BoardFloatingToolbar, { type ToolbarAnchor } from './BoardFloatingToolbar.vue'
import {
  SECTION_COLORS,
  sectionFillColor,
  sectionOpacityPercent,
} from './boardSection'
import { type BoardNode as BoardNodeModel } from './boardModel'

const props = withDefaults(defineProps<{
  node: BoardNodeModel
  anchor: ToolbarAnchor | null
  open: boolean
  editable?: boolean
  dismissOnEscape?: boolean
}>(), { editable: true, dismissOnEscape: true })

const emit = defineEmits<{
  (e: 'close'): void
  (e: 'rename'): void
  (e: 'update-data', patch: Record<string, unknown>, delayed?: boolean): void
  (e: 'begin-edit'): void
  (e: 'end-edit'): void
  (e: 'more', rect: { left: number; top: number; right: number; bottom: number }): void
}>()

const popover = ref<'fill' | null>(null)
const root = ref<HTMLElement | null>(null)
const fillBtnRef = ref<HTMLElement | null>(null)
const moreRef = ref<HTMLElement | null>(null)
const fillPanelStyle = ref<Record<string, string>>({})
const FILL_PANEL_WIDTH = 232
const FILL_PANEL_HEIGHT = 140
function positionFillPanel() {
  const rect = fillBtnRef.value?.getBoundingClientRect()
  if (!rect || typeof window === 'undefined') return
  const left = Math.max(8, Math.min(rect.left, window.innerWidth - FILL_PANEL_WIDTH - 8))
  const below = rect.bottom + 6
  const above = rect.top - 6 - FILL_PANEL_HEIGHT
  const top = below + FILL_PANEL_HEIGHT <= window.innerHeight - 8 ? below : Math.max(8, above)
  fillPanelStyle.value = {
    position: 'fixed', left: `${Math.round(left)}px`, top: `${Math.round(top)}px`,
    width: `${FILL_PANEL_WIDTH}px`,
  }
}
function toggleFill() {
  popover.value = popover.value === 'fill' ? null : 'fill'
  if (popover.value === 'fill') {
    void nextTick(() => { positionFillPanel(); requestAnimationFrame(positionFillPanel) })
  }
}
watch(() => props.node.localId, () => { popover.value = null })
watch(() => props.open, (open) => { if (!open) popover.value = null })

const fill = computed(() => sectionFillColor(props.node))
const opacity = computed(() => sectionOpacityPercent(props.node))
let dragging = false

function pickColor(color: string | null) {
  if (!props.editable) return
  emit('update-data', { fillColor: color })
}
function onOpacityInput(event: Event) {
  const percent = Math.max(0, Math.min(100, Math.round(Number((event.target as HTMLInputElement).value))))
  if (!Number.isFinite(percent)) return
  emit('update-data', { fillOpacity: percent / 100 }, dragging)
}
function onOpacityDown() {
  dragging = true
  emit('begin-edit')
}
function onOpacityUp() {
  if (!dragging) return
  dragging = false
  emit('end-edit')
}
function onOutsidePointerDown(event: PointerEvent) {
  const target = event.target as Node | null
  if (root.value && target && root.value.contains(target)) return
  if (target instanceof Element && target.closest('[data-board-floating-toolbar]')) return
  popover.value = null
}
function onResize() { if (popover.value === 'fill') positionFillPanel() }
onMounted(() => {
  document.addEventListener('pointerdown', onOutsidePointerDown, true)
  window.addEventListener('resize', onResize)
})
onBeforeUnmount(() => {
  document.removeEventListener('pointerdown', onOutsidePointerDown, true)
  window.removeEventListener('resize', onResize)
})

function openMore() {
  const rect = moreRef.value?.getBoundingClientRect()
  if (!rect) return
  emit('more', { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom })
}
</script>

<template>
  <BoardFloatingToolbar :open="open" :anchor="anchor" :dismiss-on-escape="dismissOnEscape"
                        :dismiss-on-outside="false" :z-index="1300" @close="emit('close')">
    <div ref="root" class="section-toolbar" role="toolbar" aria-label="分区工具" data-section-toolbar>
      <button type="button" class="section-toolbar-btn" data-action="section-rename" title="重命名标题" aria-label="重命名标题"
              @click="popover = null; emit('rename')">
        <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">
          <path d="M5 19l1-4L16.5 4.5a2 2 0 012.8 2.8L8.8 17.8 5 19zM14.8 6.2l3 3" />
        </svg>
      </button>
      <span class="section-toolbar-wrap">
        <button ref="fillBtnRef" type="button" class="section-toolbar-btn" data-action="section-fill"
                title="填充" aria-label="填充" :aria-expanded="popover === 'fill'"
                @click="toggleFill">
          <span class="section-toolbar-swatch" :class="{ 'is-none': fill == null }"
                :style="fill ? { background: fill, borderColor: '#8f959e' } : undefined" />
        </button>
        <div v-if="popover === 'fill'" class="section-fill-popover" :style="fillPanelStyle" role="dialog" aria-label="填充" data-section-fill-panel>
          <div class="section-fill-title">填充</div>
          <div class="section-fill-row" role="group" aria-label="填充颜色">
            <button type="button" class="section-fill-swatch is-none" :class="{ 'is-active': fill == null }"
                    data-fill-color="none" title="无填充" aria-label="无填充" :aria-pressed="fill == null"
                    @click="pickColor(null)">
              <svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6"><path d="M5 5l14 14M19 5L5 19" /></svg>
            </button>
            <button v-for="color in SECTION_COLORS" :key="color.id" type="button"
                    class="section-fill-swatch" :class="{ 'is-active': fill?.toLowerCase() === color.fill.toLowerCase() }"
                    :style="{ background: color.fill }" :data-fill-color="color.fill" :title="color.name"
                    :aria-label="color.name" :aria-pressed="fill?.toLowerCase() === color.fill.toLowerCase()"
                    @click="pickColor(color.fill)" />
          </div>
          <label class="section-opacity-row" title="透明度">
            <span class="section-opacity-label">透明度</span>
            <input type="range" min="0" max="100" step="1" :value="opacity" data-section-opacity
                   aria-label="透明度" @pointerdown="onOpacityDown" @input="onOpacityInput"
                   @change="onOpacityUp" @pointerup="onOpacityUp" @blur="onOpacityUp" />
            <span class="section-opacity-value" data-section-opacity-value>{{ opacity }}%</span>
          </label>
        </div>
      </span>
      <span class="section-toolbar-wrap">
        <button ref="moreRef" type="button" class="section-toolbar-btn" data-action="section-more"
                title="更多" aria-label="更多" @click="popover = null; openMore()">···</button>
      </span>
    </div>
  </BoardFloatingToolbar>
</template>

<style scoped>
.section-toolbar { display: flex; align-items: center; gap: 2px; }
.section-toolbar-wrap { position: relative; display: inline-flex; }
.section-toolbar-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 30px;
  height: 30px;
  padding: 0;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: #2b2f36;
  font-size: 15px;
  line-height: 1;
  cursor: pointer;
}
.section-toolbar-btn:hover { background: #eff0f1; }
.section-toolbar-swatch {
  display: block;
  width: 16px;
  height: 16px;
  box-sizing: border-box;
  border: 1px solid #8f959e;
  border-radius: 3px;
}
.section-toolbar-swatch.is-none {
  background: linear-gradient(135deg, transparent 45%, #f54a45 45%, #f54a45 55%, transparent 55%);
}
.section-fill-popover {
  position: fixed;
  z-index: 1310;
  width: 232px;
  padding: 10px;
  box-sizing: border-box;
  border: 1px solid #dee0e3;
  border-radius: 8px;
  background: #fff;
  box-shadow: rgba(31, 35, 41, 0.12) 0 8px 24px;
  color: #1f2329;
}
.section-fill-title { font-size: 12px; color: #646a73; margin-bottom: 8px; }
.section-fill-row { display: flex; align-items: center; gap: 6px; padding-bottom: 10px; border-bottom: 1px solid #eff0f1; }
.section-fill-swatch {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 20px;
  height: 20px;
  padding: 0;
  box-sizing: border-box;
  border: 1px solid #dee0e3;
  border-radius: 50%;
  cursor: pointer;
}
.section-fill-swatch.is-active { outline: 2px solid #3370ff; outline-offset: 1px; }
.section-fill-swatch.is-none { background: #fff; color: #646a73; }
.section-opacity-row { display: flex; align-items: center; gap: 8px; margin-top: 10px; font-size: 12px; }
.section-opacity-label { flex: none; color: #646a73; }
.section-opacity-row input { flex: 1 1 auto; min-width: 0; accent-color: #3370ff; }
.section-opacity-value { flex: none; width: 38px; text-align: right; font-variant-numeric: tabular-nums; color: #1f2329; }
</style>
