<script setup lang="ts">
withDefaults(defineProps<{ size?: number }>(), { size: 18 })
</script>

<template>
  <svg :width="size" :height="size" :style="{ width: `${size}px`, height: `${size}px` }"
       class="board-icon" viewBox="0 0 20 20"
       fill="none" stroke="currentColor" stroke-width="1.5"
       stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <path d="M2.6 17.8V5.9Q2.6 2.7 5.8 2.7H14.2Q17.4 2.7 17.4 5.9V17.8" />
    <path d="M9.8 8.4 14.2 4A1.1 1.1 0 0 1 15.75 5.55L11.35 9.95Z"
          fill="currentColor" stroke="none" />
    <path d="M9.2 8.25 11.95 11C11.9 12.05 10.2 13.6 6.55 14.65 6.55 13.1 7.15 10.75 9.2 8.25Z"
          fill="currentColor" stroke="none" />
    <path d="M9.8 15.7C10.6 13.4 11.7 13.4 12.4 15.3 13.1 17.2 14.3 17.2 15.3 14.8"
          stroke-width="1.35" />
  </svg>
</template>

<style scoped>
.board-icon {
  flex: none;
}
</style>
