<script setup lang="ts">
import type { CellBlockType } from './tableTextBlocks'

withDefaults(defineProps<{
  type: CellBlockType
  size?: number
}>(), { size: 16 })
</script>

<template>
  <span class="block-cursor-icon" :style="{ width: `${size}px`, height: `${size}px` }" aria-hidden="true">
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7"
         stroke-linecap="round" stroke-linejoin="round" focusable="false">
      <template v-if="type === 'paragraph'">
        <path d="M5 6h14M12 6v13M9.3 19h5.4" />
      </template>
      <template v-else-if="type === 'heading1'">
        <path d="M4 6v12M10 6v12M4 12h6" />
        <path d="m14.6 9.4 2-1.4v10M14 18h5" />
      </template>
      <template v-else-if="type === 'heading2'">
        <path d="M4 6v12M10 6v12M4 12h6" />
        <path d="M13.6 8.8c.3-1.3 1.4-2.1 2.8-2.1 1.6 0 2.8 1 2.8 2.4 0 1.3-.9 2.2-2.2 3.4l-3.2 2.8h5.7" />
      </template>
      <template v-else-if="type === 'heading3'">
        <path d="M4 6v12M10 6v12M4 12h6" />
        <path d="M13.8 8.7c.3-1.1 1.3-1.8 2.7-1.8 1.5 0 2.6.8 2.6 2.1 0 1-.7 1.8-1.8 2.1 1.1.2 2 .9 2 2.1 0 1.4-1.2 2.4-2.8 2.4-1.3 0-2.4-.7-2.8-1.8" />
      </template>
      <template v-else-if="type === 'bulletList'">
        <circle cx="5" cy="7" r="1.4" fill="currentColor" stroke="none" />
        <circle cx="5" cy="12" r="1.4" fill="currentColor" stroke="none" />
        <circle cx="5" cy="17" r="1.4" fill="currentColor" stroke="none" />
        <path d="M9 7h11M9 12h11M9 17h11" />
      </template>
      <template v-else-if="type === 'orderedList'">
        <path d="M8.5 7H20M8.5 12H20M8.5 17H20" />
        <path d="M3.5 6.4 5 5.5v3.2M3.4 10.6c.4-.6 2-.7 2 .1 0 .6-1 1-2 2.1h2.2M3.5 15.2c.5-.5 1.9-.6 1.9.2 0 .5-.4.8-.8.9.5.1.9.5.9 1.1 0 .8-1.4 1.2-2.2.6" />
      </template>
      <template v-else-if="type === 'taskList'">
        <rect x="3.5" y="5" width="6.5" height="6.5" rx="1.5" />
        <path d="m5.1 8.3 1.1 1.1 1.8-2" />
        <rect x="3.5" y="13" width="6.5" height="6.5" rx="1.5" />
        <path d="M13 8.3h7.5M13 16.3h7.5" />
      </template>
      <template v-else-if="type === 'codeBlock'">
        <path d="m8 8-4 4 4 4M16 8l4 4-4 4M13.5 5l-3 14" />
      </template>
      <template v-else-if="type === 'horizontalRule'">
        <path d="M4 12h16" />
      </template>
      <template v-else>
        <path d="M5 4.5v15" />
        <path d="M8.5 7h10.5M8.5 12h9M8.5 17h7" />
      </template>
    </svg>
  </span>
</template>
