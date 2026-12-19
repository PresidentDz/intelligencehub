<script setup lang="ts">
import { computed } from 'vue'
import type { BlockCommandIcon } from './commands'

const props = defineProps<{ name: BlockCommandIcon }>()

const tone = computed(() => {
  if (props.name === 'code' || props.name === 'board') return 'green'
  if (props.name === 'divider') return 'orange'
  if (props.name === 'image') return 'yellow'
  return 'blue'
})
</script>

<template>
  <svg class="slash-icon" :class="`slash-icon--${tone}`" viewBox="0 0 20 20"
       fill="none" stroke="currentColor" stroke-width="1.5"
       stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <template v-if="props.name === 'text'">
      <path d="M4.2 4.5h11.6M10 4.5v11.2" />
    </template>
    <template v-else-if="props.name === 'heading-1'">
      <path d="M3.3 4.5v11M8.8 4.5v11M3.3 10h5.5" />
      <path d="m12.4 8.3 1.7-1.4v8.1M12 15h4.3" />
    </template>
    <template v-else-if="props.name === 'heading-2'">
      <path d="M2.8 4.5v11M8.3 4.5v11M2.8 10h5.5" />
      <path d="M11.9 7.5c.2-1.1 1.1-1.8 2.2-1.8 1.3 0 2.2.8 2.2 2 0 1.1-.7 1.8-1.8 2.8l-2.6 2.3h4.6" />
    </template>
    <template v-else-if="props.name === 'heading-3'">
      <path d="M2.8 4.5v11M8.3 4.5v11M2.8 10h5.5" />
      <path d="M12 7.5c.3-.9 1.1-1.5 2.2-1.5 1.2 0 2.1.7 2.1 1.8 0 .9-.6 1.5-1.5 1.8.9.2 1.7.8 1.7 1.8 0 1.2-1 2-2.3 2-1.1 0-2-.6-2.3-1.5" />
    </template>
    <template v-else-if="props.name === 'bullet-list'">
      <circle cx="4" cy="5.8" r="1" fill="currentColor" stroke="none" />
      <circle cx="4" cy="10" r="1" fill="currentColor" stroke="none" />
      <circle cx="4" cy="14.2" r="1" fill="currentColor" stroke="none" />
      <path d="M7.5 5.8h9M7.5 10h9M7.5 14.2h9" />
    </template>
    <template v-else-if="props.name === 'ordered-list'">
      <path d="M7.5 5.8h9M7.5 10h9M7.5 14.2h9" />
      <text x="2.4" y="7.6" font-size="5.4" font-weight="700" fill="currentColor" stroke="none">1</text>
      <text x="2.4" y="11.8" font-size="5.4" font-weight="700" fill="currentColor" stroke="none">2</text>
      <text x="2.4" y="16" font-size="5.4" font-weight="700" fill="currentColor" stroke="none">3</text>
    </template>
    <template v-else-if="props.name === 'task'">
      <rect x="3" y="3.4" width="14" height="13.2" rx="2.4" />
      <path d="m6.3 10 2.5 2.4 5-5.2" />
    </template>
    <template v-else-if="props.name === 'quote'">
      <path d="M3.3 8.1c0-1.7 1-3.1 2.8-3.9l.6 1.2c-1 .5-1.5 1.2-1.6 2h1.7v4H3.3z" fill="currentColor" stroke="none" />
      <path d="M10.7 8.1c0-1.7 1-3.1 2.8-3.9l.6 1.2c-1 .5-1.5 1.2-1.6 2h1.7v4h-3.5z" fill="currentColor" stroke="none" />
    </template>
    <template v-else-if="props.name === 'code'">
      <path d="M8.1 4.2c-1.8 0-2.3 1-2.3 2.5v1.6c0 .8-.3 1.4-.9 1.7.6.3.9.9.9 1.7v1.6c0 1.5.5 2.5 2.3 2.5" />
      <path d="M11.9 4.2c1.8 0 2.3 1 2.3 2.5v1.6c0 .8.3 1.4.9 1.7-.6.3-.9.9-.9 1.7v1.6c0 1.5-.5 2.5-2.3 2.5" />
    </template>
    <template v-else-if="props.name === 'divider'">
      <path d="M3.5 5.5h13M3.5 10h13M3.5 14.5h13" />
    </template>
    <template v-else-if="props.name === 'table'">
      <rect x="3" y="3.8" width="14" height="12.4" rx="1.4" />
      <path d="M3 7.8h14M3 12.1h14M7.7 3.8v12.4M12.3 3.8v12.4" />
    </template>
    <template v-else-if="props.name === 'image'">
      <rect x="2.8" y="3.5" width="14.4" height="13" rx="2" />
      <circle cx="7" cy="7.4" r="1.25" fill="currentColor" stroke="none" />
      <path d="m4.1 14.8 4.2-4.3 3.1 3.1 2-2 2.6 3.2" />
    </template>
    <template v-else-if="props.name === 'board'">
      <rect x="2.5" y="2.7" width="15" height="14.6" rx="2.4" transform="rotate(-3 10 10)" />
      <path d="M9.8 8.4 14.2 4A1.1 1.1 0 0 1 15.75 5.55L11.35 9.95Z"
            fill="currentColor" stroke="none" />
      <path d="M9.2 8.25 11.95 11C11.9 12.05 10.2 13.6 6.55 14.65 6.55 13.1 7.15 10.75 9.2 8.25Z"
            fill="currentColor" stroke="none" />
    </template>
  </svg>
</template>
