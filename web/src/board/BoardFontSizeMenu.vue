<script setup lang="ts">
/**
 * The font size menu (PRD F-25 / F-41): the eight sizes 12/14/18/24/36/48/72/96. The
 * current size of the object is marked; an old size (e.g. 16) stays the current value and
 * no entry is marked (PRD A-20).
 */
import { FONT_SIZE_OPTIONS } from './boardPalettes'

const props = withDefaults(defineProps<{ current?: number | null; auto?: boolean }>(), { current: null, auto: false })
const emit = defineEmits<{ (e: 'select', size: number): void }>()
</script>

<template>
  <div class="font-size-menu" data-font-size-menu role="menu" aria-label="字号">
    <button v-for="size in FONT_SIZE_OPTIONS" :key="size" type="button" class="fs-item"
            :class="{ 'is-active': !props.auto && props.current === size }" role="menuitemradio"
            :data-font-size="size" :aria-checked="!props.auto && props.current === size ? 'true' : 'false'"
            :aria-pressed="!props.auto && props.current === size" :title="`${size}`" :aria-label="`字号 ${size}`"
            @click="emit('select', size)">{{ size }}</button>
  </div>
</template>

<style scoped>
.font-size-menu {
  width: 74px;
  padding: 4px 0;
  border: 1px solid #dee0e3;
  border-radius: 6px;
  background: #fff;
  box-shadow: 0 6px 16px rgba(31, 35, 41, 0.16);
  display: flex;
  flex-direction: column;
}
.fs-item {
  height: 30px;
  padding: 0 10px;
  border: 0;
  background: transparent;
  color: #1f2329;
  font-size: 14px;
  text-align: left;
  cursor: pointer;
}
.fs-item:hover { background: #eff0f1; }
.fs-item.is-active { color: #1456f0; background: rgba(20, 86, 240, 0.08); font-weight: 500; }
</style>
