<script setup lang="ts">
type IconName =
  | 'home'
  | 'bell'
  | 'users'
  | 'departments'
  | 'user'
  | 'trash'
  | 'search'
  | 'key'
  | 'clock'
  | 'calendar'
  | 'star'
  | 'comment'
  | 'like'
  | 'reply'
  | 'image'
  | 'close'
  | 'plus'
  | 'file'
  | 'settings'
  | 'link'
  | 'globe'
  | 'lock'

withDefaults(defineProps<{ name: IconName; size?: number }>(), { size: 18 })

const paths: Record<IconName, string[]> = {
  home: [
    'M3 9.5 10 3l7 6.5',
    'M5 8.5V17h10V8.5',
    'M8 17v-5h4v5',
  ],
  bell: [
    'M5 8a5 5 0 0 1 10 0c0 4.8 2 6 2 6H3s2-1.2 2-6',
    'M8.3 17a1.7 1.7 0 0 0 3.4 0',
  ],
  users: [
    'M7.5 10a3 3 0 1 0 0-6 3 3 0 0 0 0 6Z',
    'M2 17a5.5 5.5 0 0 1 11 0',
    'M13.2 4.4a2.5 2.5 0 0 1 0 4.8',
    'M12.3 11.6A4.5 4.5 0 0 1 18 16',
  ],
  departments: [
    'M4 17V5.5h8V17',
    'M12 9.5h4V17',
    'M2.5 17h15',
    'M7 8.5h2',
    'M7 12h2',
    'M14 12h.1',
  ],
  user: [
    'M10 10a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7Z',
    'M3.5 17a6.5 6.5 0 0 1 13 0',
  ],
  trash: [
    'M4 6h12',
    'M6 6l.7 11h6.6L14 6',
    'M8 6V4h4v2',
    'M8.5 9v5.5',
    'M11.5 9v5.5',
  ],
  search: [
    'M9 16a7 7 0 1 0 0-14 7 7 0 0 0 0 14Z',
    'm14 14 3 3',
  ],
  key: [
    'M8 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7Z',
    'm10.8 9.2 6 6',
    'm14.8 13.2 1.5-1.5',
    'm16.3 14.7 1.5-1.5',
  ],
  clock: [
    'M10 3a7 7 0 1 0 0 14 7 7 0 0 0 0-14Z',
    'M10 6v4l3 2',
  ],
  calendar: [
    'M4.5 5.5h11v11h-11z',
    'M4.5 8.5h11',
    'M7.2 3.8v3.4',
    'M12.8 3.8v3.4',
  ],
  star: [
    'm10 2.8 2.15 4.36 4.8.7-3.48 3.4.82 4.8L10 13.8 5.72 16l.82-4.8-3.48-3.4 4.8-.7z',
  ],
  comment: [
    'M4 4h12a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2H9l-4 3v-3H4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2Z',
  ],
  like: [
    'M4.7 9h-2v7h2z',
    'M4.7 9.7 7.4 4.6c.3-.6 1-.9 1.6-.6.6.2 1 .8 1 1.5v3.2h3.7c1 0 1.8.9 1.6 1.9l-.8 4.6c-.2.9-.9 1.5-1.8 1.5H4.7',
  ],
  reply: [
    'M4.5 3h11A2.5 2.5 0 0 1 18 5.5v7a2.5 2.5 0 0 1-2.5 2.5H9l-2.7 2.1a.65.65 0 0 1-1.05-.5V15H4.5a2.5 2.5 0 0 1-2.5-2.5v-7A2.5 2.5 0 0 1 4.5 3Z'
    + 'M6.6 9.9a1 1 0 1 0 0-2 1 1 0 0 0 0 2Z'
    + 'M10 9.9a1 1 0 1 0 0-2 1 1 0 0 0 0 2Z'
    + 'M13.4 9.9a1 1 0 1 0 0-2 1 1 0 0 0 0 2Z',
  ],
  image: [
    'M3 4.5h14v11H3z',
    'm4.5 14 4-4.5 3 3 2.2-2.4 3 3.9',
    'M12.8 7.4h.1',
  ],
  close: [
    'm5 5 10 10',
    'm15 5-10 10',
  ],
  plus: [
    'M10 4v12',
    'M4 10h12',
  ],
  file: [
    'M5 2.5h6l4 4V17.5H5z',
    'M11 2.5v4h4',
    'M7.5 11h5',
    'M7.5 14h5',
  ],
  settings: [
    'M4 6h12',
    'M4 14h12',
    'M8 4v4',
    'M13 12v4',
  ],
  link: [
    'M8.4 11.6a3.3 3.3 0 0 0 4.7 0l2-2a3.3 3.3 0 0 0-4.7-4.7L9.3 6',
    'M11.6 8.4a3.3 3.3 0 0 0-4.7 0l-2 2a3.3 3.3 0 0 0 4.7 4.7L10.7 14',
  ],
  globe: [
    'M10 3a7 7 0 1 0 0 14 7 7 0 0 0 0-14Z',
    'M3.5 10h13',
    'M10 3c2 2 3 4.4 3 7s-1 5-3 7c-2-2-3-4.4-3-7s1-5 3-7Z',
  ],
  lock: [
    'M5.5 9h9v8h-9z',
    'M7.5 9V6.5a2.5 2.5 0 0 1 5 0V9',
  ],
}
</script>

<template>
  <svg class="app-icon" :width="size" :height="size" viewBox="0 0 20 20" fill-rule="evenodd" aria-hidden="true">
    <path v-for="path in paths[name]" :key="path" :d="path" />
  </svg>
</template>
