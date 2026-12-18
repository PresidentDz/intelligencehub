<script setup lang="ts">
/**
 * The colour palette popover shared by the fill, note, border and text-colour popovers
 * (PRD F-24 / F-27 / F-43). Rendering only: the palette data and the style patches live in
 * `boardPalettes.ts`, the current value is the real value of the selected object.
 */
import { computed } from 'vue'
import { sameColor } from './boardPalettes'
import { isNoColor } from './boardModel'

const props = withDefaults(defineProps<{
  colors: (string | null)[]
  current: string | null
  opacity?: number
  showOpacity?: boolean
  showCustom?: boolean
  columns?: number
  large?: boolean
  title?: string
  ariaLabel?: string
  kind?: string
}>(), {
  opacity: 100,
  showOpacity: false,
  showCustom: true,
  columns: 9,
  large: false,
  title: '',
  ariaLabel: '颜色',
  kind: 'color',
})

const emit = defineEmits<{
  (e: 'pick', color: string | null): void
  (e: 'opacity', percent: number): void
}>()

const gridStyle = computed(() => ({
  gridTemplateColumns: `repeat(${props.columns}, ${props.large ? 40 : 24}px)`,
  gap: props.large ? '10px' : '4px',
}))

const customValue = computed(() => {
  const raw = String(props.current ?? '').trim()
  return /^#[0-9a-fA-F]{6}$/.test(raw) ? raw : '#000000'
})

function isActive(color: string | null): boolean {
  if (color == null) return isNoColor(props.current)
  if (isNoColor(props.current)) return false
  return sameColor(props.current, color)
}
</script>

<template>
  <div class="color-popover-body" :data-palette="kind" role="dialog" :aria-label="ariaLabel">
    <div v-if="title" class="cp-title">{{ title }}</div>
    <div class="cp-grid" :style="gridStyle" role="group" :aria-label="ariaLabel">
      <button v-for="(color, index) in colors" :key="color ?? `none-${index}`" type="button"
              class="cp-swatch" :class="{ 'is-active': isActive(color), 'is-none': color == null, 'is-large': large }"
              :style="color == null ? undefined : { background: color }"
              :data-color="color ?? 'none'" :title="color ?? '无'" :aria-label="color ?? '无'"
              :aria-pressed="isActive(color) ? 'true' : 'false'"
              @click="emit('pick', color)" />
    </div>
    <div v-if="showCustom" class="cp-row cp-custom-row">
      <label class="cp-custom" title="自定义颜色" aria-label="自定义颜色">
        <input type="color" :value="customValue" data-custom-color aria-label="自定义颜色"
               @input="emit('pick', ($event.target as HTMLInputElement).value)" />
        <span aria-hidden="true">+</span>
      </label>
      <span class="cp-custom-label">自定义</span>
    </div>
    <label v-if="showOpacity" class="cp-row cp-opacity-row" title="不透明度">
      <span class="cp-opacity-label">不透明度</span>
      <input type="range" min="10" max="100" step="5" :value="opacity" data-opacity-slider
             aria-label="不透明度" @input="emit('opacity', Number(($event.target as HTMLInputElement).value))" />
      <span class="cp-opacity-value" data-opacity-value>{{ opacity }}%</span>
    </label>
  </div>
</template>

<style scoped>
.color-popover-body { width: max-content; }
.cp-title { margin-bottom: 8px; font-size: 12px; color: #646a73; }
.cp-grid { display: grid; justify-content: center; }
.cp-swatch {
  width: 24px;
  height: 24px;
  padding: 0;
  border: 1px solid #dee0e3;
  border-radius: 50%;
  cursor: pointer;
  box-sizing: border-box;
}
.cp-swatch.is-large { width: 40px; height: 40px; border-radius: 8px; }
.cp-swatch.is-active { outline: 2px solid #336df4; outline-offset: 1px; box-shadow: 0 0 0 1px #fff inset; }
.cp-swatch.is-none {
  background: linear-gradient(to top right, transparent calc(50% - 1px), #d25d5a calc(50% - 1px),
    #d25d5a calc(50% + 1px), transparent calc(50% + 1px)), #fff;
}
.cp-row { display: flex; align-items: center; gap: 8px; margin-top: 8px; font-size: 12px; color: #646a73; }
.cp-custom-row { gap: 6px; }
.cp-custom {
  position: relative;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 22px;
  height: 22px;
  border-radius: 50%;
  background: rgba(31, 35, 41, 0.1);
  color: #1f2329;
  font-size: 16px;
  line-height: 1;
  cursor: pointer;
}
.cp-custom input {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  opacity: 0;
  cursor: pointer;
}
.cp-opacity-label { flex: none; }
.cp-opacity-row input { flex: 1; min-width: 0; accent-color: #1456f0; }
.cp-opacity-value { flex: none; width: 38px; text-align: right; color: #1f2329; }
.cp-custom-label { color: #8f959e; }
</style>
