<script setup lang="ts">
/**
 * The text colour / background colour popover (PRD F-24 ③): nine text colours and
 * 无 + 17 background colours, each with a custom picker, plus the text opacity slider.
 */
import BoardColorPopover from './BoardColorPopover.vue'
import {
  TEXT_BACKGROUND_PALETTE,
  TEXT_COLORS,
  textColorOpacityPercentOf,
} from './boardPalettes'
import { computed } from 'vue'

const props = withDefaults(defineProps<{
  color: string
  textBackground: string | null
  style?: Record<string, unknown>
}>(), { color: '#1F2329', textBackground: null, style: () => ({}) })

const emit = defineEmits<{
  (e: 'color', color: string): void
  (e: 'background', color: string | null): void
  (e: 'opacity', percent: number): void
}>()

const opacityPercent = computed(() => textColorOpacityPercentOf(props.style))
</script>

<template>
  <div class="text-color-popover" data-font-color-popover role="dialog" aria-label="文字颜色">
    <div class="tc-section" data-text-color-group>
      <div class="tc-title">文字颜色</div>
      <BoardColorPopover :colors="TEXT_COLORS" :current="color" :columns="9" :show-custom="true"
                         :show-opacity="false" kind="text" aria-label="文字颜色" @pick="emit('color', String($event))" />
    </div>
    <div class="tc-section" data-text-background-group>
      <div class="tc-title">背景颜色</div>
      <BoardColorPopover :colors="TEXT_BACKGROUND_PALETTE" :current="textBackground" :columns="9"
                         :show-custom="true" :show-opacity="false" kind="textBackground"
                         aria-label="背景颜色" @pick="emit('background', $event)" />
    </div>
    <label class="tc-opacity-row" title="不透明度">
      <span>不透明度</span>
      <input type="range" min="10" max="100" step="5" :value="opacityPercent" data-opacity-slider
             aria-label="不透明度" @input="emit('opacity', Number(($event.target as HTMLInputElement).value))" />
      <span class="tc-opacity-value" data-opacity-value>{{ opacityPercent }}%</span>
    </label>
  </div>
</template>

<style scoped>
.text-color-popover { width: 254px; }
.tc-section + .tc-section { margin-top: 10px; }
.tc-title { margin-bottom: 6px; font-size: 12px; color: #646a73; }
.tc-opacity-row { display: flex; align-items: center; gap: 8px; margin-top: 8px; font-size: 12px; color: #646a73; }
.tc-opacity-row input { flex: 1; min-width: 0; accent-color: #1456f0; }
.tc-opacity-value { flex: none; width: 38px; text-align: right; color: #1f2329; }
</style>
