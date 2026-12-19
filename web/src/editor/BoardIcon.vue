<script setup lang="ts">
withDefaults(defineProps<{ size?: number }>(), { size: 18 })
</script>

<template>
  <svg :width="size" :height="size" :style="{ width: `${size}px`, height: `${size}px` }"
       class="board-icon" viewBox="0 0 20 20"
       fill="none" stroke="currentColor" stroke-width="1.5"
       stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <rect x="2.5" y="2.7" width="15" height="14.6" rx="2.4" transform="rotate(-3 10 10)" />
    <path d="M11.8 8.95 14.2 6.55" stroke-width="2" />
    <path d="M9.5 11.2 10.75 8 12.75 9.9Z" fill="currentColor" stroke="currentColor" stroke-width="0.5" />
    <path d="M9.5 11.2C8.45 11.75 7.45 11.45 6.6 12.7 5.8 13.95 6.85 15 8.65 15 10.45 15 12.15 14.45 13.8 13.4"
          stroke-width="1.6" />
  </svg>
</template>

<style scoped>
.board-icon {
  flex: none;
}
</style>
