<script setup lang="ts">
type IconName =
  | 'merge'
  | 'split'
  | 'brush'
  | 'align'
  | 'copy'
  | 'more'
  | 'delete-row'
  | 'delete-column'
  | 'table'
  | 'chevron'
  | 'check'

withDefaults(defineProps<{ name: IconName; size?: number }>(), { size: 16 })

const paths: Record<IconName, string[]> = {
  merge: [
    'M2.5 2.5h11v11h-11z',
    'M8 2.5v3.2M8 10.3v3.2M2.5 8h3.2M10.3 8h3.2',
    'M6.4 8h3.2',
  ],
  split: [
    'M2.5 2.5h11v11h-11z',
    'M8 2.5v11M2.5 8h11',
    'M6.3 6.3 4.7 4.7M9.7 9.7l1.6 1.6',
  ],
  brush: [
    'M11.6 2.6 13.4 4.4 7 10.8 5.2 9z',
    'M5.2 9 3.2 10.4c-.8.5-1 1.4-.6 2.1.4.7 1.3.9 2 .4l2-1.3',
  ],
  align: [
    'M2.5 4h11M2.5 8h7.5M2.5 12h11',
  ],
  copy: [
    'M5.5 5.5h7v7h-7z',
    'M3.5 10.5v-7h7',
  ],
  more: [],
  'delete-row': [
    'M2.5 3.5h11v9h-11z',
    'M2.5 8h11',
    'M6 10.3h4',
  ],
  'delete-column': [
    'M2.5 3.5h11v9h-11z',
    'M8 3.5v9',
    'M10.6 8h1.9',
  ],
  table: [
    'M2.25 2.75h11.5v10.5H2.25z',
    'M2.25 6.2h11.5M6.2 6.2v7.05M9.9 6.2v7.05',
  ],
  chevron: [
    'M4.5 6.5 8 10l3.5-3.5',
  ],
  check: [
    'M3.2 8.4 6.4 11.6 12.8 4.6',
  ],
}
</script>

<template>
  <svg class="table-tool-icon" :width="size" :height="size" viewBox="0 0 16 16" fill="none"
       stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round"
       aria-hidden="true" focusable="false">
    <template v-if="name === 'more'">
      <circle cx="3.5" cy="8" r="1.15" fill="currentColor" stroke="none" />
      <circle cx="8" cy="8" r="1.15" fill="currentColor" stroke="none" />
      <circle cx="12.5" cy="8" r="1.15" fill="currentColor" stroke="none" />
    </template>
    <path v-for="(d, index) in paths[name]" v-else :key="index" :d="d" />
  </svg>
</template>
