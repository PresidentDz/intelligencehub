<script setup lang="ts">
/**
 * The four-item connector flyout (PRD F-33): the independent drawn line (L), the straight
 * connector, the polyline connector (A) and the curve connector.
 */
import type { BoardTool } from './boardModel'

const props = withDefaults(defineProps<{ current?: BoardTool | null }>(), { current: null })
const emit = defineEmits<{ (e: 'select', tool: BoardTool): void }>()

const ITEMS: { tool: BoardTool; label: string; shortcut?: string; title: string; icon: string }[] = [
  { tool: 'line', label: '直线', shortcut: 'L', title: '直线 L', icon: 'M4 19L19 5' },
  { tool: 'connector', label: '直线连接线', title: '直线连接线', icon: 'M4 18L16 8M18 6L12 7.5L15 10.5' },
  { tool: 'connectorPolyline', label: '折线连接线', shortcut: 'A', title: '折线连接线 A', icon: 'M4 18L9 9L13 14L17 7M18 5L12.5 6.8L15.5 9.6' },
  { tool: 'connectorCurve', label: '曲线连接线', title: '曲线连接线', icon: 'M4 18C9 7 12 18 17 8M18 6L12.5 7.5L15.5 10.4' },
]
void props
</script>

<template>
  <div class="board-connector-flyout" role="dialog" aria-label="连接线" data-connector-flyout>
    <button v-for="item in ITEMS" :key="item.tool" type="button" class="board-connector-flyout-item"
            :class="{ 'is-active': props.current === item.tool }" :title="item.title" :aria-label="item.title"
            :aria-pressed="props.current === item.tool" :data-connector-tool="item.tool"
            @click="emit('select', item.tool)">
      <svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true">
        <path :d="item.icon" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" />
      </svg>
    </button>
  </div>
</template>

<style scoped>
.board-connector-flyout {
  width: 52px;
  padding: 5px;
  box-sizing: border-box;
  border: 1px solid #dee0e3;
  border-radius: 8px;
  background: #fff;
  box-shadow: 0 8px 24px 8px rgba(31, 35, 41, 0.04), 0 6px 12px 0 rgba(31, 35, 41, 0.04);
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.board-connector-flyout-item {
  width: 40px;
  height: 40px;
  padding: 0;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: #1f2329;
  display: flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
}
.board-connector-flyout-item:hover { background: #eff0f1; }
.board-connector-flyout-item.is-active { background: #e1eaff; color: #1456f0; }
</style>
