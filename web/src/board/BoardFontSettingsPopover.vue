<script setup lang="ts">
/**
 * The font settings popover (PRD F-25 / F-42): bold, italic, underline, strikethrough and
 * horizontal alignment. Inline rich text, lists, quotes, links, vertical alignment and
 * rotated text are out of scope for this batch and are deliberately not rendered (A-15).
 */
import { TEXT_ALIGNS, textFormatOf, toggleTextFormatPatch, textAlignPatch, type TextFormatState } from './boardPalettes'
import type { BoardNode, BoardTextAlign } from './boardModel'
import { computed } from 'vue'

const props = defineProps<{ node: BoardNode }>()
const emit = defineEmits<{ (e: 'patch', patch: Record<string, unknown>): void }>()

const state = computed<TextFormatState>(() => textFormatOf(props.node))

function toggle(key: 'bold' | 'italic' | 'underline' | 'strikethrough') {
  emit('patch', toggleTextFormatPatch(state.value, key))
}

function setAlign(align: BoardTextAlign) {
  emit('patch', textAlignPatch(align))
}
</script>

<template>
  <div class="font-settings-popover" data-font-setting-popover role="dialog" aria-label="字体设置">
    <div class="fs-group" role="group" aria-label="字形">
      <button type="button" class="fs-btn fs-bold" :class="{ 'is-active': state.bold }"
              data-font-toggle="bold" title="粗体 ⌘B" aria-label="粗体" :aria-pressed="state.bold"
              @click="toggle('bold')"><strong>B</strong></button>
      <button type="button" class="fs-btn fs-italic" :class="{ 'is-active': state.italic }"
              data-font-toggle="italic" title="斜体 ⌘I" aria-label="斜体" :aria-pressed="state.italic"
              @click="toggle('italic')"><em>I</em></button>
      <button type="button" class="fs-btn fs-underline" :class="{ 'is-active': state.underline }"
              data-font-toggle="underline" title="下划线 ⌘U" aria-label="下划线" :aria-pressed="state.underline"
              @click="toggle('underline')"><u>U</u></button>
      <button type="button" class="fs-btn fs-strike" :class="{ 'is-active': state.strikethrough }"
              data-font-toggle="strikethrough" title="删除线 ⌘⇧X" aria-label="删除线" :aria-pressed="state.strikethrough"
              @click="toggle('strikethrough')"><s>S</s></button>
    </div>
    <div class="fs-divider" role="separator" />
    <div class="fs-group" role="group" aria-label="水平对齐">
      <button v-for="item in TEXT_ALIGNS" :key="item.value" type="button" class="fs-btn fs-align"
              :class="{ 'is-active': state.align === item.value }" :data-font-align="item.value"
              :title="`${item.label} ${item.shortcut}`" :aria-label="item.label"
              :aria-pressed="state.align === item.value"
              @click="setAlign(item.value)">
        <svg viewBox="0 0 20 20" width="18" height="18" aria-hidden="true">
          <path v-if="item.value === 'left'" d="M3 5h14M3 9h9M3 13h14M3 17h9" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" />
          <path v-else-if="item.value === 'center'" d="M3 5h14M5.5 9h9M3 13h14M5.5 17h9" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" />
          <path v-else d="M3 5h14M8 9h9M3 13h14M8 17h9" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" />
        </svg>
      </button>
    </div>
  </div>
</template>

<style scoped>
.font-settings-popover {
  width: 198px;
  padding: 10px;
  box-sizing: border-box;
  border: 1px solid #dee0e3;
  border-radius: 6px;
  background: #fff;
  box-shadow: 0 6px 16px rgba(31, 35, 41, 0.16);
}
.fs-group { display: flex; align-items: center; gap: 4px; }
.fs-btn {
  width: 32px;
  height: 32px;
  padding: 0;
  border: 0;
  border-radius: 4px;
  background: transparent;
  color: #1f2329;
  font-size: 14px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
}
.fs-btn:hover { background: #eff0f1; }
.fs-btn.is-active { background: rgba(20, 86, 240, 0.1); color: #1456f0; }
.fs-align { width: 55px; height: 28px; }
.fs-divider { height: 1px; margin: 8px 0; background: #dee0e3; }
</style>
