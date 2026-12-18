<script setup lang="ts">
/**
 * The style panel of a selection (PRD F-21, AC-28): fill, stroke, stroke width, opacity,
 * text colour, font size and alignment. Every control writes through the board store's
 * `updateStyle` op, one key at a time, so the value is stored like any other canvas change
 * and survives a reload. With several objects selected the value is applied to each one
 * that accepts it.
 */
import { computed } from 'vue'
import { connectorArrow, connectorDash, connectorLineShape, stickyColorOf, type BoardNode, type BoardTextAlign, type ConnectorArrow, type ConnectorLineShape } from './boardModel'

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
/** The value a control shows: the one the object really has, never a guess. */
const fill = computed(() => (first.value?.type === 'sticky'
  ? stickyColorOf(first.value.style)
  : String(styleOf('fill') ?? '#ffffff')))
const stroke = computed(() => String(styleOf('stroke') ?? '#1a73e8'))
const strokeWidth = computed(() => Number(styleOf('strokeWidth') ?? 2))
const opacity = computed(() => Math.round(Number(styleOf('opacity') ?? 1) * 100))
const color = computed(() => String(styleOf('color') ?? '#1f2329'))
const fontSize = computed(() => Number(styleOf('fontSize') ?? 14))
const align = computed<BoardTextAlign>(() => (styleOf('textAlign') as BoardTextAlign) || 'center')
const bold = computed(() => Boolean(styleOf('bold')))
/** A connection line can be drawn dashed. */
const dash = computed(() => Boolean(first.value?.type === 'connector' && connectorDash(first.value)))
/** The colour codes, so the panel shows the value of every colour and not only a swatch. */
function colorText(value: string): string {
  const raw = String(value ?? '').trim()
  if (!raw || raw === 'transparent') return '透明'
  if (raw === 'none') return '无'
  return raw.toUpperCase()
}
const fillText = computed(() => colorText(fill.value))
const strokeText = computed(() => colorText(stroke.value))
const colorTextValue = computed(() => colorText(color.value))

/**
 * What the selected objects can change. Every control of the panel is always shown;
 * the ones that do not apply to the selection are greyed out, so the panel always
 * shows the whole set of properties of the object at hand (PRD F-21).
 */
const kinds = computed(() => new Set(props.nodes.map((node) => node.type)))
const canFill = computed(() => kinds.value.has('shape') || kinds.value.has('sticky'))
const canStroke = computed(() => kinds.value.has('shape') || kinds.value.has('sticky') || kinds.value.has('connector'))
const canText = computed(() => kinds.value.has('shape') || kinds.value.has('sticky') || kinds.value.has('text'))
const canOpacity = computed(() => props.nodes.length > 0)

/** The arrow and the shape of a connection line are its own settings (PRD F-11). */
const hasConnector = computed(() => kinds.value.has('connector'))
const arrow = computed<ConnectorArrow>(() => (first.value?.type === 'connector' ? connectorArrow(first.value) : 'none'))
const lineShape = computed<ConnectorLineShape>(() => (first.value?.type === 'connector' ? connectorLineShape(first.value) : 'straight'))

const ARROWS: { value: ConnectorArrow; label: string }[] = [
  { value: 'none', label: '无箭头' },
  { value: 'end', label: '末端箭头' },
  { value: 'both', label: '两端箭头' },
]

const LINE_SHAPES: { value: ConnectorLineShape; label: string }[] = [
  { value: 'straight', label: '直线' },
  { value: 'elbow', label: '折线（弯曲）' },
]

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
  <aside class="board-style-panel" aria-label="图形属性" data-board-style>
    <header class="board-style-head">
      <strong class="board-style-title">属性</strong>
      <span class="board-style-note">已选 {{ nodes.length }} 个对象</span>
    </header>
    <div class="board-style-body">
      <slot name="sticky" />

      <section class="board-style-section" aria-label="外观">
        <h3>外观</h3>
        <label class="board-style-field" data-style-field="fill" @mousedown="releaseFocus">
          <span class="board-style-label">填充</span>
          <span class="board-style-control">
            <input type="color" :value="fill === 'transparent' ? '#ffffff' : fill" data-style="fill"
                   :disabled="!canFill || !!stickyOnly" :title="stickyOnly ? '便签颜色在便签调色板里选' : '填充颜色'"
                   @input="emitChange({ fill: ($event.target as HTMLInputElement).value })" />
            <span class="board-style-value" data-style-value="fill">{{ fillText }}</span>
          </span>
        </label>
        <label class="board-style-field" data-style-field="stroke" @mousedown="releaseFocus">
          <span class="board-style-label">描边</span>
          <span class="board-style-control">
            <input type="color" :value="stroke === 'transparent' ? '#ffffff' : stroke" data-style="stroke"
                   :disabled="!canStroke" title="描边颜色"
                   @input="emitChange({ stroke: ($event.target as HTMLInputElement).value })" />
            <span class="board-style-value" data-style-value="stroke">{{ strokeText }}</span>
          </span>
        </label>
        <label class="board-style-field" data-style-field="strokeWidth" @mousedown="releaseFocus">
          <span class="board-style-label">线宽</span>
          <span class="board-style-control">
            <select :value="strokeWidth" data-style="strokeWidth" :disabled="!canStroke"
                    @change="emitChange({ strokeWidth: Number(($event.target as HTMLSelectElement).value) })">
              <option v-for="width in [1, 2, 3, 4, 6, 8]" :key="width" :value="width">{{ width }}</option>
            </select>
          </span>
        </label>
        <label class="board-style-field" data-style-field="opacity" @mousedown="releaseFocus">
          <span class="board-style-label">透明度</span>
          <span class="board-style-control">
            <input type="range" min="10" max="100" step="5" :value="opacity" data-style="opacity" :disabled="!canOpacity"
                   @change="emitChange({ opacity: Number(($event.target as HTMLInputElement).value) / 100 })" />
            <span class="board-style-value" data-style-value="opacity">{{ opacity }}%</span>
          </span>
        </label>
      </section>

      <section class="board-style-section" aria-label="文字">
        <h3>文字</h3>
        <label class="board-style-field" data-style-field="color" @mousedown="releaseFocus">
          <span class="board-style-label">颜色</span>
          <span class="board-style-control">
            <input type="color" :value="color" :disabled="!canText" data-style="color" title="文字颜色"
                   @input="emitChange({ color: ($event.target as HTMLInputElement).value })" />
            <span class="board-style-value" data-style-value="color">{{ colorTextValue }}</span>
          </span>
        </label>
        <label class="board-style-field" data-style-field="fontSize" @mousedown="releaseFocus">
          <span class="board-style-label">字号</span>
          <span class="board-style-control">
            <select :value="fontSize" :disabled="!canText" data-style="fontSize"
                    @change="emitChange({ fontSize: Number(($event.target as HTMLSelectElement).value) })">
              <option v-for="size in SIZES" :key="size" :value="size">{{ size }}</option>
            </select>
          </span>
        </label>
        <div class="board-style-field" data-style-field="textAlign" role="group" aria-label="对齐">
          <span class="board-style-label">对齐</span>
          <span class="board-style-control board-style-buttons">
            <button v-for="item in ALIGNS" :key="item.value" type="button" class="board-style-align"
                    :class="{ 'is-on': align === item.value }" :data-align="item.value" :title="item.label"
                    :aria-label="item.label" :aria-pressed="align === item.value ? 'true' : 'false'" :disabled="!canText"
                    @click="emitChange({ textAlign: item.value })">{{ item.value === 'left' ? '左' : item.value === 'center' ? '中' : '右' }}</button>
          </span>
        </div>
        <div class="board-style-field" data-style-field="bold" role="group" aria-label="加粗">
          <span class="board-style-label">加粗</span>
          <span class="board-style-control board-style-buttons">
            <button type="button" class="board-style-align" :class="{ 'is-on': bold }" data-style="bold"
                    :aria-pressed="bold ? 'true' : 'false'" :disabled="!canText" title="文字加粗"
                    @click="emitChange({ bold: !bold })">粗</button>
          </span>
        </div>
      </section>

      <section class="board-style-section" aria-label="连线">
        <h3>连线</h3>
        <label class="board-style-field" data-style-field="arrow" @mousedown="releaseFocus">
          <span class="board-style-label">箭头</span>
          <span class="board-style-control">
            <select :value="arrow" data-style="arrow" :disabled="!hasConnector"
                    @change="emitChange({ arrow: ($event.target as HTMLSelectElement).value })">
              <option v-for="item in ARROWS" :key="item.value" :value="item.value">{{ item.label }}</option>
            </select>
          </span>
        </label>
        <div class="board-style-field" data-style-field="dash" role="group" aria-label="虚线">
          <span class="board-style-label">线型</span>
          <span class="board-style-control board-style-buttons">
            <button type="button" class="board-style-align" :class="{ 'is-on': dash }" data-style="dash"
                    :aria-pressed="dash ? 'true' : 'false'" :disabled="!hasConnector" title="虚线"
                    @click="emitChange({ dash: !dash })">虚线</button>
          </span>
        </div>
        <label class="board-style-field" data-style-field="lineShape" @mousedown="releaseFocus">
          <span class="board-style-label">形状</span>
          <span class="board-style-control">
            <select :value="lineShape" data-style="lineShape" :disabled="!hasConnector"
                    @change="emitChange({ lineShape: ($event.target as HTMLSelectElement).value })">
              <option v-for="item in LINE_SHAPES" :key="item.value" :value="item.value">{{ item.label }}</option>
            </select>
          </span>
        </label>
      </section>
    </div>
  </aside>
</template>

<style scoped>
.board-style-panel {
  flex: none;
  width: 256px;
  min-height: 0;
  overflow-y: auto;
  border-left: 1px solid var(--line);
  background: #fff;
}
.board-style-head {
  position: sticky;
  top: 0;
  z-index: 1;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 12px 14px;
  border-bottom: 1px solid var(--line-soft);
  background: #fff;
}
.board-style-title {
  font-size: 14px;
  font-weight: 600;
  color: var(--text);
}
.board-style-body {
  display: flex;
  flex-direction: column;
  gap: 16px;
  padding: 14px;
}
.board-style-section {
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.board-style-section + .board-style-section {
  padding-top: 16px;
  border-top: 1px solid var(--line-soft);
}
.board-style-section h3 {
  margin: 0;
  font-size: 12px;
  font-weight: 600;
  color: var(--text-3);
}
.board-style-field {
  display: grid;
  grid-template-columns: 54px minmax(0, 1fr);
  align-items: center;
  gap: 8px;
  font-size: 12px;
  color: var(--text-2);
}
.board-style-label {
  white-space: nowrap;
}
.board-style-control {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}
.board-style-buttons {
  gap: 4px;
}
.board-style-field input[type='color'] {
  flex: none;
  width: 30px;
  height: 28px;
  padding: 0;
  border: 1px solid var(--line);
  border-radius: 4px;
  background: none;
}
.board-style-field input[type='range'] {
  flex: 1;
  width: auto;
  min-width: 0;
  accent-color: var(--primary);
}
.board-style-field select {
  flex: 1;
  min-width: 0;
  height: 30px;
  font-size: 12px;
  padding: 0 8px;
  line-height: 24px;
  background: #fff;
}
.board-style-value {
  flex: none;
  min-width: 50px;
  text-align: right;
  font-size: 11px;
  color: var(--text-3);
  white-space: nowrap;
}
.board-style-align {
  min-width: 30px;
  height: 28px;
  padding: 0 6px;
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
  font-size: 11px;
  color: var(--text-3);
  white-space: nowrap;
}
</style>
