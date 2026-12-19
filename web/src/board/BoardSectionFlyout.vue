<script setup lang="ts">
/**
 * The section insert flyout (PRD board-section-and-exit-view F-2): title「分区」with the
 * Shift + S badge and five presets in the order 自定义 / 16:9 / 4:3 / 1:1 / A4.
 */
import { SECTION_PRESETS, type SectionPreset } from './boardSection'

defineProps<{ current?: string | null }>()
const emit = defineEmits<{ (e: 'select', preset: SectionPreset): void }>()
</script>

<template>
  <div class="board-section-flyout" role="dialog" aria-label="分区" data-section-flyout>
    <div class="board-section-flyout-head">
      <span class="board-section-flyout-title">分区</span>
      <kbd class="board-section-flyout-kbd">Shift + S</kbd>
    </div>
    <button v-for="preset in SECTION_PRESETS" :key="preset.id" type="button"
            class="board-section-flyout-item" :class="{ 'is-active': current === preset.id }"
            role="menuitem" :data-section-preset="preset.id" :title="`${preset.label} ${preset.width}×${preset.height}`"
            @click="emit('select', preset)">
      <span class="board-section-flyout-preview" :data-preset="preset.id" aria-hidden="true" />
      <span class="board-section-flyout-label">{{ preset.label }}</span>
      <span class="board-section-flyout-size">{{ preset.width }}×{{ preset.height }}</span>
    </button>
  </div>
</template>

<style scoped>
.board-section-flyout {
  width: 196px;
  padding: 8px;
  box-sizing: border-box;
  border: 1px solid #dee0e3;
  border-radius: 8px;
  background: #fff;
  box-shadow: rgba(31, 35, 41, 0.04) 0 8px 24px 8px, rgba(31, 35, 41, 0.06) 0 4px 8px -8px;
  color: #1f2329;
}
.board-section-flyout-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 2px 4px 8px;
}
.board-section-flyout-title { font-size: 13px; font-weight: 500; }
.board-section-flyout-kbd {
  padding: 1px 5px;
  border-radius: 4px;
  background: #f2f3f5;
  color: #646a73;
  font-size: 11px;
  font-family: inherit;
}
.board-section-flyout-item {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  height: 32px;
  padding: 0 6px;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: inherit;
  font-size: 13px;
  cursor: pointer;
}
.board-section-flyout-item:hover, .board-section-flyout-item.is-active { background: #eff0f1; }
.board-section-flyout-preview {
  display: block;
  width: 18px;
  height: 14px;
  border: 1.5px solid #646a73;
  border-radius: 2px;
  box-sizing: border-box;
  flex: none;
}
.board-section-flyout-preview[data-preset="16:9"] { height: 11px; }
.board-section-flyout-preview[data-preset="4:3"] { width: 17px; height: 13px; }
.board-section-flyout-preview[data-preset="1:1"] { width: 14px; height: 14px; }
.board-section-flyout-preview[data-preset="A4"] { width: 11px; height: 16px; }
.board-section-flyout-label { flex: 1 1 auto; text-align: left; }
.board-section-flyout-size { color: #8f959e; font-size: 11px; font-variant-numeric: tabular-nums; }
</style>
