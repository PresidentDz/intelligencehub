<script setup lang="ts">
/**
 * The style panel of a selection (PRD F-21, AC-28): fill, stroke, stroke width, opacity,
 * text colour, font size and alignment. Every control writes through the board store's
 * `updateStyle` op, one key at a time, so the value is stored like any other canvas change
 * and survives a reload. With several objects selected the value is applied to each one
 * that accepts it.
 */
import { computed } from 'vue'
import type { BoardNode, BoardTextAlign } from './boardModel'

const props = defineProps<{
  nodes: BoardNode[]
  /** A note's background is chosen in its own palette; the fill control follows it. */
  stickyOnly?: boolean
}>()
const emit = defineEmits<{ (e: 'change', style: Record<string, unknown>): void }>()

const SIZES = [10, 12, 14, 16, 20, 24, 32, 48]
const ALIGNS: { value: BoardTextAlign; label: string }[] = [
  { value: 'left', label: '左对齐' },
  { value: 'center', label: '居中' },
  { value: 'right', label: '右对齐' },
]

const first = computed(() => props.nodes[0] ?? null)
const styleOf = (key: string): unknown => (first.value?.style as Record<string, unknown> | undefined)?.[key]
const fill = computed(() => String(styleOf('fill') ?? (first.value?.type === 'sticky' ? '#fff2a8' : '#ffffff')))
const stroke = computed(() => String(styleOf('stroke') ?? '#1a73e8'))
const strokeWidth = computed(() => Number(styleOf('strokeWidth') ?? 2))
const opacity = computed(() => Math.round(Number(styleOf('opacity') ?? 1) * 100))
const color = computed(() => String(styleOf('color') ?? '#1f2329'))
const fontSize = computed(() => Number(styleOf('fontSize') ?? 14))
const align = computed<BoardTextAlign>(() => (styleOf('textAlign') as BoardTextAlign) || 'center')
const textCapable = computed(() => props.nodes.some((node) => node.type !== 'group' && node.type !== 'connector'))
const hasText = computed(() => props.nodes.some((node) => node.type === 'text' || node.type === 'sticky'))

function emitChange(style: Record<string, unknown>) {
  emit('change', style)
}

function releaseFocus(event: MouseEvent) {
  // A focused control keeps the keys for itself (Delete, a letter, Ctrl+A); the canvas
  // shortcuts need them. The press still reaches the control.
  const target = event.target as HTMLElement | null
  if (target && (target.tagName === 'INPUT' || target.tagName === 'SELECT')) {
    target.blur()
    // Hand the focus to the canvas so the canvas' own key listener answers first.
    const canvas = target.closest('.board-editor')?.querySelector<HTMLElement>('.board-editor-canvas')
    canvas?.focus()
  }
}
</script>

<template>
  <div class="board-style-panel" role="toolbar" aria-label="样式" data-board-style>
    <label class="board-style-field" data-style-field="fill" @mousedown="releaseFocus">
      <span>填充</span>
      <input type="color" :value="fill === 'transparent' ? '#ffffff' : fill" data-style="fill"
             :disabled="!!stickyOnly" @input="emitChange({ fill: ($event.target as HTMLInputElement).value })" />
    </label>
    <label class="board-style-field" data-style-field="stroke" @mousedown="releaseFocus">
      <span>描边</span>
      <input type="color" :value="stroke === 'transparent' ? '#ffffff' : stroke" data-style="stroke"
             @input="emitChange({ stroke: ($event.target as HTMLInputElement).value })" />
    </label>
    <label class="board-style-field" data-style-field="strokeWidth" @mousedown="releaseFocus">
      <span>线宽</span>
      <select :value="strokeWidth" data-style="strokeWidth" @change="emitChange({ strokeWidth: Number(($event.target as HTMLSelectElement).value) })">
        <option v-for="width in [1, 2, 3, 4, 6, 8]" :key="width" :value="width">{{ width }}</option>
      </select>
    </label>
    <label class="board-style-field" data-style-field="opacity" @mousedown="releaseFocus">
      <span>透明度</span>
      <input type="range" min="10" max="100" step="5" :value="opacity" data-style="opacity"
             @change="emitChange({ opacity: Number(($event.target as HTMLInputElement).value) / 100 })" />
    </label>
    <label v-if="textCapable" class="board-style-field" data-style-field="color" @mousedown="releaseFocus">
      <span>文字</span>
      <input type="color" :value="color" :disabled="!hasText" data-style="color"
             @input="emitChange({ color: ($event.target as HTMLInputElement).value })" />
    </label>
    <label v-if="textCapable" class="board-style-field" data-style-field="fontSize" @mousedown="releaseFocus">
      <span>字号</span>
      <select :value="fontSize" :disabled="!hasText" data-style="fontSize"
              @change="emitChange({ fontSize: Number(($event.target as HTMLSelectElement).value) })">
        <option v-for="size in SIZES" :key="size" :value="size">{{ size }}</option>
      </select>
    </label>
    <div v-if="textCapable" class="board-style-field" data-style-field="textAlign" role="group" aria-label="对齐">
      <span>对齐</span>
      <button v-for="item in ALIGNS" :key="item.value" type="button" class="board-style-align"
              :class="{ 'is-on': align === item.value }" :data-align="item.value" :title="item.label"
              :aria-label="item.label" :aria-pressed="align === item.value ? 'true' : 'false'" :disabled="!hasText"
              @click="emitChange({ textAlign: item.value })">{{ item.value === 'left' ? '左' : item.value === 'center' ? '中' : '右' }}</button>
    </div>
    <span class="board-style-note">{{ nodes.length > 1 ? `已选 ${nodes.length} 个对象` : '' }}</span>
  </div>
</template>

<style scoped>
.board-style-panel {
  position: absolute;
  left: 12px;
  /* The note palette sits above the style panel when a note is selected (PRD F-6). */
  top: 52px;
  z-index: 5;
  display: flex;
  align-items: center;
  gap: 10px;
  max-width: calc(100% - 24px);
  overflow-x: auto;
  padding: 6px 10px;
  border: 1px solid var(--line);
  border-radius: var(--radius);
  background: #fff;
  box-shadow: 0 2px 8px rgba(31, 35, 41, 0.12);
}
.board-style-field {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-size: 12px;
  color: var(--text-2);
  white-space: nowrap;
}
.board-style-field input[type='color'] {
  width: 26px;
  height: 22px;
  padding: 0;
  border: 1px solid var(--line);
  border-radius: 4px;
  background: none;
}
.board-style-field input[type='range'] {
  width: 70px;
}
.board-style-field select {
  height: 24px;
  font-size: 12px;
}
.board-style-align {
  min-width: 24px;
  height: 24px;
  padding: 0 4px;
  border: 1px solid var(--line);
  border-radius: 4px;
  background: #fff;
  font-size: 12px;
}
.board-style-align.is-on {
  border-color: var(--primary);
  color: var(--primary);
}
.board-style-note {
  font-size: 12px;
  color: var(--text-2);
  white-space: nowrap;
}
</style>
