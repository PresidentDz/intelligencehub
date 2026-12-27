<script setup lang="ts">
import type { CellBlockType } from './tableTextBlocks'

withDefaults(defineProps<{
  type: CellBlockType
  size?: number
}>(), { size: 16 })

function headingLabel(type: CellBlockType): string {
  if (type === 'heading1') return 'H1'
  if (type === 'heading2') return 'H2'
  if (type === 'heading3') return 'H3'
  return ''
}
</script>

<template>
  <span class="block-cursor-icon" :style="{ width: `${size}px`, height: `${size}px` }" aria-hidden="true">
    <template v-if="type === 'paragraph'">T</template>
    <template v-else-if="type.startsWith('heading')">{{ headingLabel(type) }}</template>
    <svg v-else-if="type === 'bulletList'" viewBox="0 0 16 16" fill="none">
      <circle cx="2.4" cy="4" r="1" fill="currentColor" />
      <circle cx="2.4" cy="8" r="1" fill="currentColor" />
      <circle cx="2.4" cy="12" r="1" fill="currentColor" />
      <path d="M5.2 4h8M5.2 8h8M5.2 12h8" stroke="currentColor" stroke-width="1.35" stroke-linecap="round" />
    </svg>
    <svg v-else-if="type === 'orderedList'" viewBox="0 0 16 16" fill="none">
      <path d="M1.3 4.2 2.4 3.6V6M1.3 8.1c.3-.5 1.5-.6 1.5.1 0 .5-.8.8-1.5 1.7h1.7M1.5 11.4c.4-.4 1.4-.5 1.4.2 0 .4-.3.6-.6.7.4.1.7.4.7.9 0 .7-1.1 1-1.7.5"
            stroke="currentColor" stroke-width="1" stroke-linecap="round" stroke-linejoin="round" />
      <path d="M5.6 4h8M5.6 8h8M5.6 12h8" stroke="currentColor" stroke-width="1.35" stroke-linecap="round" />
    </svg>
    <svg v-else-if="type === 'taskList'" viewBox="0 0 16 16" fill="none">
      <rect x="1.2" y="1.5" width="4" height="4" rx="1" stroke="currentColor" stroke-width="1.2" />
      <path d="m2.1 3.5.7.7 1.2-1.4" stroke="currentColor" stroke-width="1.1" stroke-linecap="round" stroke-linejoin="round" />
      <rect x="1.2" y="8.5" width="4" height="4" rx="1" stroke="currentColor" stroke-width="1.2" />
      <path d="M7.2 3.5h7.1M7.2 10.5h7.1" stroke="currentColor" stroke-width="1.35" stroke-linecap="round" />
    </svg>
    <svg v-else-if="type === 'codeBlock'" viewBox="0 0 16 16" fill="none">
      <path d="M5.6 4.4 2.8 8l2.8 3.6M10.4 4.4 13.2 8l-2.8 3.6M8.9 3.7 7.1 12.3"
            stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round" />
    </svg>
    <svg v-else-if="type === 'horizontalRule'" viewBox="0 0 16 16" fill="none">
      <path d="M2.4 8h11.2" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" />
    </svg>
    <svg v-else viewBox="0 0 16 16" fill="none">
      <path d="M2 2.5v10.5" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" />
      <path d="M5.2 4.2h8M5.2 8h7M5.2 11.8h5.5" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" />
    </svg>
  </span>
</template>
