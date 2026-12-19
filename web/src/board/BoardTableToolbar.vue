<script setup lang="ts">
/**
 * The floating toolbar of a selected table (PRD F-56).
 *
 * A table offers the whole-table background (填充) and the border style (边框) — the
 * 「添加标题」 entry is deliberately not rendered in this batch (PRD A-15) — plus the shared
 * `···` object menu.
 */
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import BoardFloatingToolbar, { type ToolbarAnchor } from './BoardFloatingToolbar.vue'
import BoardColorPopover from './BoardColorPopover.vue'
import BoardBorderPopover from './BoardBorderPopover.vue'
import {
  FILL_PALETTE,
  fillPatch,
  opacityPercentOf,
} from './boardPalettes'
import {
  isNoColor,
  type BoardNode,
} from './boardModel'
import { tableGridStyle } from './boardTable'

const props = withDefaults(defineProps<{
  node: BoardNode
  anchor: ToolbarAnchor | null
  open: boolean
  editable?: boolean
  dismissOnEscape?: boolean
}>(), { editable: true, dismissOnEscape: true })

const emit = defineEmits<{
  (e: 'close'): void
  (e: 'update-style', patch: Record<string, unknown>): void
  (e: 'more', rect: { left: number; top: number; right: number; bottom: number }): void
}>()

type PopoverKind = 'fill' | 'border' | null
const popover = ref<PopoverKind>(null)

watch(() => props.node.localId, () => { popover.value = null })
watch(() => props.open, (open) => { if (!open) popover.value = null })

const style = computed(() => (props.node.style ?? {}) as Record<string, unknown>)
const fillColor = computed<string | null>(() => {
  const raw = props.node.style?.fill
  if (raw === undefined) return '#FFFFFF'
  return isNoColor(raw) ? null : String(raw)
})
const grid = computed(() => tableGridStyle(props.node))
const borderStroke = computed(() => String(grid.value.stroke))
const borderStyle = computed(() => (grid.value.visible ? grid.value.strokeStyle : 'none'))
const borderWidth = computed(() => grid.value.strokeWidth)
const opacityPercent = computed(() => opacityPercentOf(style.value))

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
function onBorderPatch(patch: Record<string, unknown>) {
  emit('update-style', patch)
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
    <div ref="root" class="table-toolbar" data-table-toolbar data-node-type="table" :data-object-id="node.localId">
      <div class="otb-slot">
        <button type="button" class="otb-btn" :class="{ 'is-active': popover === 'fill' }"
                data-action="table-fill" title="填充" aria-label="填充"
                :aria-expanded="popover === 'fill'" @click="toggle('fill')">
          <span class="otb-dot is-square" :class="{ 'is-none': fillColor == null }"
                :style="fillColor ? { background: fillColor } : undefined" aria-hidden="true" />
          <span class="otb-caret" aria-hidden="true">▾</span>
        </button>
        <div v-if="popover === 'fill'" class="otb-popover" data-table-fill-popover>
          <div class="otb-pad">
            <BoardColorPopover :colors="FILL_PALETTE" :current="fillColor" :opacity="opacityPercent"
                               :show-opacity="true" :show-custom="true" :columns="9" kind="fill"
                               aria-label="表格填充颜色" @pick="onFillPick"
                               @opacity="emit('update-style', { opacity: $event / 100 })" />
          </div>
        </div>
      </div>
      <div class="otb-slot">
        <button type="button" class="otb-btn" :class="{ 'is-active': popover === 'border' }"
                data-action="table-border" title="边框" aria-label="边框"
                :aria-expanded="popover === 'border'" @click="toggle('border')">
          <span class="otb-ring" :class="{ 'is-none': borderStyle === 'none' }"
                :style="{ borderColor: borderStyle === 'none' ? '#BBBFC4' : borderStroke }" aria-hidden="true" />
          <span class="otb-caret" aria-hidden="true">▾</span>
        </button>
        <div v-if="popover === 'border'" class="otb-popover" data-table-border-popover>
          <div class="otb-pad">
            <BoardBorderPopover :stroke="borderStroke" :stroke-style="borderStyle" :stroke-width="borderWidth"
                                :opacity="opacityPercent" @patch="onBorderPatch" />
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
    </div>
  </BoardFloatingToolbar>
</template>

<style scoped>
.table-toolbar { display: flex; align-items: center; gap: 2px; }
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
.otb-caret { font-size: 9px; color: #646a73; line-height: 1; }
.otb-divider { width: 1px; height: 24px; margin: 0 3px; background: #dee0e3; flex: none; }
.otb-dot { width: 18px; height: 18px; border-radius: 50%; border: 2px solid #fff; box-shadow: 0 0 0 1px #bbb; display: block; }
.otb-dot.is-square { border-radius: 4px; }
.otb-dot.is-none {
  background: linear-gradient(to top right, transparent calc(50% - 1px), #d25d5a calc(50% - 1px),
    #d25d5a calc(50% + 1px), transparent calc(50% + 1px)), #fff;
}
.otb-ring { width: 16px; height: 16px; border: 2px solid #1a73e8; border-radius: 4px; display: block; box-sizing: border-box; }
.otb-ring.is-none { border-style: dashed; }
.otb-more { font-size: 16px; font-weight: 600; width: 30px; min-width: 30px; padding: 0; }
.otb-popover { position: absolute; top: calc(100% + 9px); left: 0; z-index: 2; }
.otb-popover .otb-pad {
  padding: 12px;
  border: 1px solid #dee0e3;
  border-radius: 6px;
  background: #fff;
  box-shadow: 0 6px 16px rgba(31, 35, 41, 0.16);
}
</style>
