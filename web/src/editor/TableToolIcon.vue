<script setup lang="ts">
type IconName =
  | 'merge'
  | 'split'
  | 'brush'
  | 'align'
  | 'align-left'
  | 'align-center'
  | 'align-right'
  | 'align-top'
  | 'align-middle'
  | 'align-bottom'
  | 'bold'
  | 'italic'
  | 'underline'
  | 'strike'
  | 'code'
  | 'link'
  | 'comment'
  | 'fontcolor'
  | 'copy'
  | 'cut'
  | 'equalize'
  | 'more'
  | 'delete'
  | 'delete-row'
  | 'delete-column'
  | 'table'
  | 'chevron'
  | 'check'

withDefaults(defineProps<{ name: IconName; size?: number }>(), { size: 16 })

/**
 * Feishu-style 24px linear icon set. Table text controls share one stroke
 * weight and rounded joins so the toolbar reads as one visual family.
 */
const paths: Record<IconName, string[]> = {
  merge: [
    'M4 5.5h16v13H4z',
    'M4 9h16M4 15h16',
    'M8 12h8',
    'M10 10l-2 2 2 2M14 10l2 2-2 2',
  ],
  split: [
    'M4 5.5h16v13H4z',
    'M12 4.5v15',
    'M8.5 9 6 12l2.5 3M15.5 9l2.5 3-2.5 3',
  ],
  brush: [
    'M16.8 4.2 19.8 7.2 11 16 8 13z',
    'M8 13 5.2 15.3c-1.1.9-1.3 2.3-.5 3.3.8 1 2.2 1.1 3.2.4L11 16',
  ],
  align: [
    'M4 6h16M4 12h10M4 18h16',
  ],
  'align-left': [
    'M4 5v14',
    'M8 7.5h12M8 12h8M8 16.5h12',
  ],
  'align-center': [
    'M12 4v16',
    'M6 7.5h12M8 12h8M6 16.5h12',
  ],
  'align-right': [
    'M20 5v14',
    'M4 7.5h12M8 12h8M4 16.5h12',
  ],
  'align-top': [
    'M5 4h14',
    'M8 8v12M12 8v8M16 8v12',
  ],
  'align-middle': [
    'M4 12h16',
    'M8 6v12M12 8v8M16 6v12',
  ],
  'align-bottom': [
    'M5 20h14',
    'M8 4v12M12 8v8M16 4v12',
  ],
  bold: [
    'M7 5h5a3.5 3.5 0 0 1 0 7H7z',
    'M7 12h5.8a3.5 3.5 0 0 1 0 7H7z',
  ],
  italic: [
    'M10 5h7M7 19h7',
    'M14 5l-4 14',
  ],
  underline: [
    'M7 4v7a5 5 0 0 0 10 0V4',
    'M5 20h14',
  ],
  strike: [
    'M5 12h14',
    'M15.5 8.4C15 7 13.5 6 11.6 6 9.6 6 8 7.1 8 8.7c0 1 .6 1.7 1.8 2.2',
    'M8.5 15.6C9 17 10.5 18 12.4 18c2 0 3.6-1.1 3.6-2.7 0-1-.6-1.7-1.8-2.2',
  ],
  code: [
    'm8 8-4 4 4 4M16 8l4 4-4 4',
    'M13.5 5l-3 14',
  ],
  link: [
    'M10.2 13.8a4 4 0 0 0 5.6 0l2.7-2.7a4 4 0 0 0-5.6-5.6l-1.4 1.4',
    'M13.8 10.2a4 4 0 0 0-5.6 0l-2.7 2.7a4 4 0 0 0 5.6 5.6l1.4-1.4',
  ],
  comment: [
    'M4 5.5h16v10H9l-5 3.5z',
  ],
  fontcolor: [
    'M5 16 9.6 5.5h4.8L19 16',
    'M7.2 12.5h9.6',
    'M4.5 20h15',
  ],
  copy: [
    'M8.5 8.5h10v10h-10z',
    'M5.5 15.5v-10h10',
  ],
  cut: [
    'M6 5l12 12M18 5 6 17',
    'M6.5 19a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5zM17.5 19a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5z',
  ],
  equalize: [
    'M4 7h16M4 17h16',
    'M8 10l-4 2 4 2M16 10l4 2-4 2',
    'M12 5v14',
  ],
  more: [],
  delete: [
    'M5 7h14M9.5 7V4.8h5V7',
    'M7 7l.7 12h8.6L17 7',
    'M10 10.5v5M14 10.5v5',
  ],
  'delete-row': [
    'M4 5h16v14H4z',
    'M4 13.5h16',
    'M9 18h6',
  ],
  'delete-column': [
    'M4 5h16v14H4z',
    'M14 5v14',
    'M18.5 11v5',
  ],
  table: [
    'M4 5h16v14H4z',
    'M4 9.5h16M4 14.5h16M9.3 5v14M14.7 5v14',
  ],
  chevron: [
    'm7 10 5 5 5-5',
  ],
  check: [
    'm5 12.5 4.5 4.5L19 7',
  ],
}
</script>

<template>
  <svg class="table-tool-icon" :width="size" :height="size" viewBox="0 0 24 24" fill="none"
       stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"
       aria-hidden="true" focusable="false">
    <template v-if="name === 'more'">
      <circle cx="6" cy="12" r="1.6" fill="currentColor" stroke="none" />
      <circle cx="12" cy="12" r="1.6" fill="currentColor" stroke="none" />
      <circle cx="18" cy="12" r="1.6" fill="currentColor" stroke="none" />
    </template>
    <path v-for="(d, index) in paths[name]" v-else :key="index" :d="d" />
  </svg>
</template>
