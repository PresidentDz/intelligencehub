<script setup lang="ts">
withDefaults(defineProps<{ size?: number }>(), { size: 18 })
</script>

<template>
  <svg :width="size" :height="size" :style="{ width: `${size}px`, height: `${size}px` }"
       class="board-icon" viewBox="0 0 20 20"
       fill="none" stroke="currentColor" stroke-width="1.5"
       stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <rect x="2.5" y="2.7" width="15" height="14.6" rx="2.4" transform="rotate(-3 10 10)" />
    <path d="M9.8 8.4 14.2 4A1.1 1.1 0 0 1 15.75 5.55L11.35 9.95Z"
          fill="currentColor" stroke="none" />
    <path d="M9.2 8.25 11.95 11C11.9 12.05 10.2 13.6 6.55 14.65 6.55 13.1 7.15 10.75 9.2 8.25Z"
          fill="currentColor" stroke="none" />
  </svg>
</template>

<style scoped>
.board-icon {
  flex: none;
}
</style>
