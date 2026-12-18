<script setup lang="ts">
/**
 * The sticky note colour flyout of the left toolbar (PRD F-08, F-43, B3 §3.3): the nine
 * Feishu colours in a 3×3 grid of 44×44 swatches; picking one arms the sticky tool and
 * uses that colour for the next note.
 */
import { STICKY_COLOR_LABEL, STICKY_COLORS } from './boardModel'

const emit = defineEmits<{ (e: 'select', color: string): void }>()
</script>

<template>
  <div class="board-sticky-flyout" role="dialog" aria-label="便签颜色" data-sticky-flyout>
    <span class="board-sticky-title">便签 <span class="board-sticky-badge">N</span></span>
    <div class="board-sticky-grid" role="group" aria-label="便签颜色">
      <button v-for="color in STICKY_COLORS" :key="color" type="button" class="board-sticky-swatch"
              :style="{ background: color }" :title="STICKY_COLOR_LABEL[color] ?? color"
              :aria-label="`便签：${STICKY_COLOR_LABEL[color] ?? color}`"
              :data-sticky-color="color" @click="emit('select', color)" />
    </div>
  </div>
</template>

<style scoped>
.board-sticky-flyout {
  width: 198px;
  padding: 16px;
  box-sizing: border-box;
  border: 1px solid #dee0e3;
  border-radius: 8px;
  background: #fff;
  box-shadow: rgba(31, 35, 41, 0.04) 0 8px 24px 8px, rgba(31, 35, 41, 0.04) 0 6px 12px 0, rgba(31, 35, 41, 0.06) 0 4px 8px -8px;
}
.board-sticky-title {
  display: flex;
  align-items: center;
  gap: 6px;
  margin-bottom: 10px;
  font-size: 12px;
  color: #646a73;
}
.board-sticky-badge {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 18px;
  height: 18px;
  padding: 0 4px;
  box-sizing: border-box;
  border-radius: 4px;
  background: #f2f3f5;
  color: #646a73;
  font-size: 11px;
}
.board-sticky-grid {
  display: grid;
  grid-template-columns: repeat(3, 44px);
  gap: 17px;
}
.board-sticky-swatch {
  width: 44px;
  height: 44px;
  padding: 0;
  border: 1px solid rgba(31, 35, 41, 0.12);
  border-radius: 8px;
  cursor: pointer;
}
.board-sticky-swatch:hover { transform: scale(1.04); }
</style>
