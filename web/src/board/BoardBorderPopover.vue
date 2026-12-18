<script setup lang="ts">
/**
 * The border style popover (PRD F-24 ②): 4 line styles × 4 widths × colour palette
 * (无 + 11 colours + custom + opacity). Every control shows the real value of the object and
 * emits one style patch; the editor records one undo step.
 */
import { computed } from 'vue'
import BoardColorPopover from './BoardColorPopover.vue'
import {
  BORDER_PALETTE,
  BORDER_STYLES,
  BORDER_WIDTHS,
  borderColorPatch,
  borderStylePatch,
  borderWidthPatch,
  opacityPatch,
} from './boardPalettes'
import { isNoColor, type BoardStrokeStyle } from './boardModel'

const props = withDefaults(defineProps<{
  stroke: string
  strokeStyle: BoardStrokeStyle
  strokeWidth: number
  opacity: number
}>(), { stroke: '#000000', strokeStyle: 'solid', strokeWidth: 2, opacity: 100 })

const emit = defineEmits<{ (e: 'patch', patch: Record<string, unknown>): void }>()

const currentColor = computed(() => (isNoColor(props.stroke) ? null : props.stroke))

function chooseStyle(style: BoardStrokeStyle) {
  if (style === 'none') {
    emit('patch', borderStylePatch('none'))
    return
  }
  if (isNoColor(props.stroke)) {
    // A line style without a colour would stay invisible: bring the default colour back.
    emit('patch', { ...borderStylePatch(style), stroke: '#000000' })
    return
  }
  emit('patch', borderStylePatch(style))
}

function chooseColor(color: string | null) {
  if (color != null && props.strokeStyle === 'none') {
    // Picking a colour turns a hidden border back on.
    emit('patch', { ...borderColorPatch(color), strokeStyle: 'solid' })
    return
  }
  emit('patch', borderColorPatch(color))
}
</script>

<template>
  <div class="border-popover" data-border-popover role="dialog" aria-label="边框样式">
    <div class="bp-title">边框样式</div>
    <div class="bp-row" role="group" aria-label="边框样式">
      <button v-for="style in BORDER_STYLES" :key="style.id" type="button" class="bp-option"
              :class="{ 'is-active': strokeStyle === style.id }" :data-border-style="style.id"
              :title="style.label" :aria-label="style.label" :aria-pressed="strokeStyle === style.id"
              @click="chooseStyle(style.id)">
        <span v-if="style.id === 'none'" class="bp-icon bp-icon-none" aria-hidden="true" />
        <span v-else class="bp-icon" :class="`bp-icon-${style.id}`" aria-hidden="true" />
        <span class="bp-option-text">{{ style.label }}</span>
      </button>
    </div>
    <div class="bp-title">粗细</div>
    <div class="bp-row" role="group" aria-label="粗细">
      <button v-for="width in BORDER_WIDTHS" :key="width.value" type="button" class="bp-option bp-width"
              :class="{ 'is-active': strokeWidth === width.value }" :data-border-width="width.value"
              :title="width.title" :aria-label="width.title" :aria-pressed="strokeWidth === width.value"
              @click="emit('patch', borderWidthPatch(width.value))">
        <span class="bp-width-line" :style="{ height: `${width.value}px` }" aria-hidden="true" />
        <span class="bp-option-text">{{ width.label }}</span>
      </button>
    </div>
    <BoardColorPopover :colors="BORDER_PALETTE" :current="currentColor" :opacity="opacity"
                       :show-opacity="true" :show-custom="true" :columns="6" kind="border"
                       aria-label="边框颜色" @pick="chooseColor" @opacity="emit('patch', opacityPatch($event))" />
  </div>
</template>

<style scoped>
.border-popover { width: 204px; }
.bp-title { margin: 0 0 6px; font-size: 12px; color: #646a73; }
.bp-title:not(:first-child) { margin-top: 10px; }
.bp-row { display: flex; flex-wrap: wrap; gap: 4px; }
.bp-option {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
  min-width: 42px;
  height: 28px;
  padding: 0 6px;
  border: 0;
  border-radius: 4px;
  background: transparent;
  color: #1f2329;
  font-size: 12px;
  cursor: pointer;
}
.bp-option:hover { background: #eff0f1; }
.bp-option.is-active { background: rgba(20, 86, 240, 0.1); color: #1456f0; }
.bp-option-text { white-space: nowrap; }
.bp-icon { position: relative; display: inline-block; width: 16px; height: 10px; }
.bp-icon::before { content: ''; position: absolute; left: 0; right: 0; top: 50%; border-top: 2px solid currentColor; }
.bp-icon-none::before { display: none; }
.bp-icon-solid::before { border-top-style: solid; }
.bp-icon-dashed::before { border-top-style: dashed; }
.bp-icon-dotted::before { border-top-style: dotted; }
.bp-width { flex-direction: column; gap: 2px; min-width: 42px; height: 34px; }
.bp-width-line { display: block; width: 20px; background: currentColor; border-radius: 2px; }
.bp-option-text { font-size: 10px; }
</style>
