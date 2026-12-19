<script setup lang="ts">
/**
 * The multi-selection floating toolbar (PRD F-28): 筛选 ▾, 对齐 ▾, 组合, 批量格式 and `···`.
 *
 * The filter list counts the real types in the current selection; every menu entry emits
 * its command to the editor, which applies it as one undo step (PRD F-47..F-49).
 */
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import BoardFloatingToolbar, { type ToolbarAnchor } from './BoardFloatingToolbar.vue'
import type { BoardNode } from './boardModel'
import { selectionFilterEntries, type SelectionFilterEntry } from './boardEditActions'

const props = withDefaults(defineProps<{
  nodes: BoardNode[]
  anchor: ToolbarAnchor | null
  open: boolean
  editable?: boolean
  dismissOnEscape?: boolean
}>(), { editable: true, dismissOnEscape: true })

const emit = defineEmits<{
  (e: 'close'): void
  (e: 'group'): void
  (e: 'more', rect: { left: number; top: number; right: number; bottom: number }): void
  (e: 'filter', key: string): void
  (e: 'align', action: string): void
  (e: 'batch-format'): void
}>()

type PopoverKind = 'filter' | 'align' | null
const popover = ref<PopoverKind>(null)

const selectionKey = computed(() => props.nodes.map((node) => node.localId).join(','))
watch(selectionKey, () => { popover.value = null })
watch(() => props.open, (open) => { if (!open) popover.value = null })

const filterItems = computed<SelectionFilterEntry[]>(() => selectionFilterEntries(props.nodes))

const ALIGN_ITEMS: { action: string; label: string; shortcut: string; icon: string }[] = [
  { action: 'align-left', label: '向左对齐', shortcut: '⌥A', icon: 'M4 4v16M8 7h11v3H8zM8 14h7v3H8z' },
  { action: 'align-center', label: '居中对齐', shortcut: '⌥H', icon: 'M12 4v16M6 7h12v3H6zM8.5 14h7v3h-7z' },
  { action: 'align-right', label: '向右对齐', shortcut: '⌥D', icon: 'M20 4v16M5 7h11v3H5zM9 14h7v3H9z' },
  { action: 'align-top', label: '顶部对齐', shortcut: '⌥W', icon: 'M4 4h16M7 8h3v11H7zM14 8h3v7h-3z' },
  { action: 'align-middle', label: '垂直居中', shortcut: '⌥V', icon: 'M4 12h16M7 6h3v12H7zM14 8.5h3v7h-3z' },
  { action: 'align-bottom', label: '底部对齐', shortcut: '⌥S', icon: 'M4 20h16M7 5h3v11H7zM14 9h3v7h-3z' },
  { action: 'distribute-h', label: '水平均匀分布', shortcut: '⌃⌥H', icon: 'M4 4v16M20 4v16M10.5 7h3v10h-3z' },
  { action: 'distribute-v', label: '垂直均匀分布', shortcut: '⌃⌥V', icon: 'M4 4h16M4 20h16M7 10.5h10v3H7z' },
]

const canDistribute = computed(() => props.nodes.length >= 3)
const canGroup = computed(() => props.nodes.length >= 2 && props.nodes.some((node) => !node.data?.locked))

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

function runAlign(item: { action: string }) {
  if (item.action.startsWith('distribute') && !canDistribute.value) return
  emit('align', item.action)
  closePopover()
}
function runFilter(key: string) {
  emit('filter', key)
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
  <BoardFloatingToolbar :open="open && !!anchor && editable !== false" :anchor="anchor"
                        :dismiss-on-escape="dismissOnEscape !== false" :dismiss-on-outside="false"
                        @close="emit('close')">
    <div ref="root" class="multi-toolbar" data-multi-toolbar>
      <div class="mtb-slot">
        <button type="button" class="mtb-btn" :class="{ 'is-active': popover === 'filter' }"
                data-action="multi-filter" title="筛选" aria-label="筛选"
                :aria-expanded="popover === 'filter'" @click="toggle('filter')">
          <svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M4 5h16l-6 7v5l-3.6 1.8V12z" /></svg>
          <span class="mtb-caret" aria-hidden="true">▾</span>
        </button>
        <div v-if="popover === 'filter'" class="mtb-popover filter-popover" data-filter-popover role="menu" aria-label="筛选">
          <button v-for="item in filterItems" :key="item.key" type="button" class="mtb-row"
                  role="menuitem" :data-filter-key="item.key" :title="item.label" @click="runFilter(item.key)">
            <span class="mtb-row-label">{{ item.label }}</span>
            <span class="mtb-row-count">{{ item.count }}</span>
          </button>
        </div>
      </div>
      <div class="mtb-slot">
        <button type="button" class="mtb-btn" :class="{ 'is-active': popover === 'align' }"
                data-action="multi-align" title="对齐" aria-label="对齐"
                :aria-expanded="popover === 'align'" @click="toggle('align')">
          <svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M4 4v16M8 6.5h11v3.2H8zM8 13.5h7v3.2H8z" /></svg>
          <span class="mtb-caret" aria-hidden="true">▾</span>
        </button>
        <div v-if="popover === 'align'" class="mtb-popover align-popover" data-align-popover role="menu" aria-label="对齐">
          <button v-for="item in ALIGN_ITEMS" :key="item.action" type="button" class="mtb-row mtb-align-row"
                  role="menuitem" :data-align-option="item.action" :title="item.label"
                  :disabled="item.action.startsWith('distribute') && !canDistribute"
                  :class="{ 'is-disabled': item.action.startsWith('distribute') && !canDistribute }"
                  @click="runAlign(item)">
            <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">
              <path :d="item.icon" />
            </svg>
            <span class="mtb-row-label">{{ item.label }}</span>
            <span class="mtb-row-shortcut">{{ item.shortcut }}</span>
          </button>
        </div>
      </div>
      <button type="button" class="mtb-btn" data-action="multi-group" title="组合 ⌘G" aria-label="组合"
              :disabled="!canGroup" @click="emit('group'); closePopover()">
        <svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="4" width="11" height="11" rx="2" /><rect x="9" y="9" width="11" height="11" rx="2" /></svg>
      </button>
      <button type="button" class="mtb-btn" data-action="multi-batch-format" title="批量格式" aria-label="批量格式"
              @click="emit('batch-format'); closePopover()">
        <svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M4 6h7M15 6h5M4 12h11M19 12h1M4 18h3M11 18h9" /><circle cx="13" cy="6" r="2" /><circle cx="17" cy="12" r="2" /><circle cx="9" cy="18" r="2" /></svg>
      </button>
      <span class="mtb-divider" role="separator" />
      <button type="button" class="mtb-btn mtb-more" data-action="multi-more" title="更多" aria-label="更多"
              @click="openMore">
        <svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><circle cx="5" cy="12" r="0.9" /><circle cx="12" cy="12" r="0.9" /><circle cx="19" cy="12" r="0.9" /></svg>
      </button>
    </div>
  </BoardFloatingToolbar>
</template>

<style scoped>
.multi-toolbar { display: flex; align-items: center; gap: 2px; }
.mtb-slot { position: relative; }
.mtb-btn {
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
.mtb-btn:hover, .mtb-btn.is-active { background: #eff0f1; }
.mtb-btn:disabled { color: #bbbfc4; cursor: default; background: transparent; }
.mtb-btn svg { display: block; width: 20px; height: 20px; fill: none; stroke: currentColor; stroke-width: 1.6; stroke-linecap: round; stroke-linejoin: round; }
.mtb-caret { font-size: 9px; color: #646a73; line-height: 1; }
.mtb-divider { width: 1px; height: 24px; margin: 0 3px; background: #dee0e3; }
.mtb-more { font-size: 16px; font-weight: 600; width: 30px; min-width: 30px; padding: 0; }
.mtb-popover {
  position: absolute;
  top: calc(100% + 9px);
  left: 0;
  z-index: 2;
  padding: 6px 0;
  border: 1px solid #dee0e3;
  border-radius: 6px;
  background: #fff;
  box-shadow: 0 6px 16px rgba(31, 35, 41, 0.16);
}
.filter-popover { width: 192px; }
.align-popover { width: 215px; }
.mtb-row {
  display: flex;
  align-items: center;
  gap: 8px;
  width: calc(100% - 12px);
  height: 30px;
  margin: 0 6px;
  padding: 0 8px;
  box-sizing: border-box;
  border: 0;
  border-radius: 4px;
  background: transparent;
  color: #1f2329;
  font-size: 14px;
  text-align: left;
  cursor: pointer;
}
.mtb-row:hover:not(:disabled) { background: #eff0f1; }
.mtb-row:disabled, .mtb-row.is-disabled { color: #bbbfc4; cursor: default; }
.mtb-row-label { flex: 1; white-space: nowrap; }
.mtb-row-count, .mtb-row-shortcut { flex: none; color: #8f959e; font-size: 12px; }
</style>
