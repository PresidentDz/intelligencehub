<script setup lang="ts">
/**
 * The floating toolbar of a selected row or column of a table (PRD F-54 / F-55 / F-56).
 *
 * Row and column selections share the same controls: merge / split, fill, delete the
 * selected rows (trash), insert a row above / below, insert a column left / right and `···`.
 * The delete button is disabled when only one row (or one column) would remain.
 */
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import BoardFloatingToolbar, { type ToolbarAnchor } from './BoardFloatingToolbar.vue'
import BoardColorPopover from './BoardColorPopover.vue'
import { FILL_PALETTE, fillPatch } from './boardPalettes'
import { isNoColor, type BoardNode } from './boardModel'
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
  (e: 'action', action: string): void
  (e: 'update-style', patch: Record<string, unknown>): void
  (e: 'more', rect: { left: number; top: number; right: number; bottom: number }): void
}>()

const fillOpen = ref(false)
watch(() => `${props.node.localId}:${props.selection.r1}:${props.selection.r2}:${props.selection.c1}:${props.selection.c2}:${props.selection.kind}`, () => { fillOpen.value = false })
watch(() => props.open, (open) => { if (!open) fillOpen.value = false })

const layout = computed(() => tableLayout(props.node))
const data = computed(() => layout.value.data)
const range = computed(() => selectionRangeOf(data.value, props.selection))
const axis = computed<'row' | 'col'>(() => (props.selection.kind === 'col' ? 'col' : 'row'))
const canMerge = computed(() => canMergeRange(data.value, range.value))
const canSplit = computed(() => canSplitRange(data.value, range.value))
const canDelete = computed(() => (axis.value === 'row' ? data.value.rows > 1 : data.value.cols > 1))
const fillColor = computed<string | null>(() => {
  const resolved = tableResolvedCellStyle(props.node, layout.value, range.value.r1, range.value.c1)
  return resolved.fill && !isNoColor(resolved.fill) ? resolved.fill : null
})

const root = ref<HTMLElement | null>(null)
function onOutsidePointerDown(event: PointerEvent) {
  if (!fillOpen.value) return
  const target = event.target as Node | null
  if (root.value && target && root.value.contains(target)) return
  fillOpen.value = false
}
onMounted(() => document.addEventListener('pointerdown', onOutsidePointerDown, true))
onBeforeUnmount(() => document.removeEventListener('pointerdown', onOutsidePointerDown, true))

function run(action: string) {
  fillOpen.value = false
  emit('action', action)
}
function onFillPick(color: string | null) {
  emit('update-style', fillPatch(color))
}
function openMore(event: MouseEvent) {
  fillOpen.value = false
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
    <div ref="root" class="band-toolbar" data-table-band-toolbar :data-band-axis="axis"
         data-node-type="table" :data-object-id="node.localId">
      <button type="button" class="otb-btn otb-text" data-action="merge" title="合并单元格" aria-label="合并单元格"
              :disabled="!canMerge" :class="{ 'is-disabled': !canMerge }" @click="run('merge')">合并</button>
      <button type="button" class="otb-btn otb-text" data-action="split" title="拆分单元格" aria-label="拆分单元格"
              :disabled="!canSplit" :class="{ 'is-disabled': !canSplit }" @click="run('split')">拆分</button>
      <span class="otb-divider" role="separator" />
      <div class="otb-slot">
        <button type="button" class="otb-btn" :class="{ 'is-active': fillOpen }"
                data-action="band-fill" title="填充" aria-label="填充"
                :aria-expanded="fillOpen" @click="fillOpen = !fillOpen">
          <span class="otb-dot is-square" :class="{ 'is-none': fillColor == null }"
                :style="fillColor ? { background: fillColor } : undefined" aria-hidden="true" />
          <span class="otb-caret" aria-hidden="true">▾</span>
        </button>
        <div v-if="fillOpen" class="otb-popover" data-band-fill-popover>
          <div class="otb-pad">
            <BoardColorPopover :colors="FILL_PALETTE" :current="fillColor" :show-opacity="false"
                               :show-custom="true" :columns="9" kind="fill" aria-label="填充颜色"
                               @pick="onFillPick" />
          </div>
        </div>
      </div>
      <button type="button" class="otb-btn otb-icon" :data-action="axis === 'row' ? 'delete-row' : 'delete-col'"
              :title="axis === 'row' ? '删除行' : '删除列'" :aria-label="axis === 'row' ? '删除行' : '删除列'"
              :disabled="!canDelete" :class="{ 'is-disabled': !canDelete }" @click="run(axis === 'row' ? 'delete-row' : 'delete-col')">
<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M4 7h16M9 7V5.2A1.2 1.2 0 0110.2 4h3.6A1.2 1.2 0 0115 5.2V7M6.5 7l.8 11.4A1.6 1.6 0 008.9 20h6.2a1.6 1.6 0 001.6-1.6L17.5 7M10 11v5M14 11v5" />
        </svg>
      </button>
      <span class="otb-divider" role="separator" />
      <button type="button" class="otb-btn otb-icon" data-action="insert-row-above" title="在上方插入行" aria-label="在上方插入行"
              @click="run('insert-row-above')">
<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="13" width="16" height="6" rx="1.5" />
          <path d="M12 10V4M9 6.5L12 4l3 2.5" />
        </svg>
      </button>
      <button type="button" class="otb-btn otb-icon" data-action="insert-row-below" title="在下方插入行" aria-label="在下方插入行"
              @click="run('insert-row-below')">
<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="5" width="16" height="6" rx="1.5" />
          <path d="M12 14v6M9 17.5L12 20l3-2.5" />
        </svg>
      </button>
      <button type="button" class="otb-btn otb-icon" data-action="insert-col-left" title="在左侧插入列" aria-label="在左侧插入列"
              @click="run('insert-col-left')">
<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><rect x="13" y="4" width="6" height="16" rx="1.5" />
          <path d="M10 12H4M6.5 9L4 12l2.5 3" />
        </svg>
      </button>
      <button type="button" class="otb-btn otb-icon" data-action="insert-col-right" title="在右侧插入列" aria-label="在右侧插入列"
              @click="run('insert-col-right')">
<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><rect x="5" y="4" width="6" height="16" rx="1.5" />
          <path d="M14 12h6M17.5 9L20 12l-2.5 3" />
        </svg>
      </button>
      <span class="otb-divider" role="separator" />
      <button type="button" class="otb-btn otb-more" data-action="object-more" title="更多" aria-label="更多"
              @click="openMore">
        <svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><circle cx="5" cy="12" r="0.9" /><circle cx="12" cy="12" r="0.9" /><circle cx="19" cy="12" r="0.9" /></svg>
      </button>
    </div>
  </BoardFloatingToolbar>
</template>

<style scoped>
.band-toolbar { display: flex; align-items: center; gap: 2px; }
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
.otb-btn svg { display: block; width: 20px; height: 20px; fill: none; stroke: currentColor; stroke-width: 1.6; stroke-linecap: round; stroke-linejoin: round; }
.otb-text { padding: 0 8px; white-space: nowrap; }
.otb-icon { padding: 0 4px; min-width: 30px; }
.otb-caret { font-size: 9px; color: #646a73; line-height: 1; }
.otb-divider { width: 1px; height: 24px; margin: 0 3px; background: #dee0e3; flex: none; }
.otb-dot { width: 18px; height: 18px; border-radius: 50%; border: 2px solid #fff; box-shadow: 0 0 0 1px #bbb; display: block; }
.otb-dot.is-square { border-radius: 4px; }
.otb-dot.is-none {
  background: linear-gradient(to top right, transparent calc(50% - 1px), #d25d5a calc(50% - 1px),
    #d25d5a calc(50% + 1px), transparent calc(50% + 1px)), #fff;
}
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
