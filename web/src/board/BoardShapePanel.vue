<script setup lang="ts">
/**
 * The 25-shape panel (PRD F-31).
 *
 * A 5×5 grid of 32×32 cell buttons with 24×24 line icons, in the row-major order of the Feishu
 * shape panel (B3 §3.1 / `shape_cells.json`). Each cell carries its Chinese name and (for
 * R/S/O/D) the shortcut in its tooltip. The 「更多图形」 button and the 260px sidebar are
 * deliberately not rendered (PRD F-31 / D-6). The component is self-contained so the M3
 * toolbar layout can mount it at the left edge.
 */
import { SHAPE_DEFINITIONS, shapeSvgPath, type ShapeId } from './shapes'

const props = withDefaults(defineProps<{ current?: ShapeId | null; title?: string }>(), { current: null, title: '' })
const emit = defineEmits<{ (e: 'select', id: ShapeId): void }>()

function tooltip(id: ShapeId): string {
  const def = SHAPE_DEFINITIONS.find((item) => item.id === id)
  const label = def?.name ?? ''
  return def?.shortcut ? `${label} ${def.shortcut}` : label
}
</script>

<template>
  <div class="board-shape-panel" role="dialog" aria-label="图形" data-shape-panel>
    <div v-if="props.title" class="board-shape-title">{{ props.title }}</div>
    <div class="board-shape-grid" role="group" aria-label="基础图形">
      <button v-for="shape in SHAPE_DEFINITIONS" :key="shape.id" type="button"
              class="board-shape-cell" :class="{ 'is-active': props.current === shape.id }"
              :data-shape-id="shape.id" :data-tooltip="tooltip(shape.id)"
              :title="tooltip(shape.id)" :aria-label="tooltip(shape.id)"
              :aria-pressed="props.current === shape.id"
              @click="emit('select', shape.id)">
        <svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">
          <path :d="shapeSvgPath(shape.id, 3, 5, 18, 14)" fill="none" stroke="currentColor"
                stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" />
        </svg>
      </button>
    </div>
  </div>
</template>

<style scoped>
.board-shape-panel {
  width: 202px;
  padding: 12px;
  box-sizing: border-box;
  border: 1px solid #dee0e3;
  border-radius: 8px;
  background: #fff;
  box-shadow: 0 8px 24px 8px rgba(31, 35, 41, 0.04), 0 6px 12px 0 rgba(31, 35, 41, 0.04), 0 4px 8px -8px rgba(31, 35, 41, 0.06);
}
.board-shape-title { margin: 0 0 8px; font-size: 12px; color: #646a73; }
.board-shape-grid {
  display: grid;
  grid-template-columns: repeat(5, 32px);
  grid-auto-rows: 32px;
  gap: 4px;
  width: 176px;
  height: 176px;
}
.board-shape-cell {
  width: 32px;
  height: 32px;
  padding: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: #1f2329;
  cursor: pointer;
}
.board-shape-cell:hover { background: #eff0f1; }
.board-shape-cell.is-active { background: #e1eaff; color: #1456f0; }
.board-shape-cell svg { width: 24px; height: 24px; display: block; }
</style>
