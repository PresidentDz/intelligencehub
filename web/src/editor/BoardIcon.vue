<script setup lang="ts">
withDefaults(defineProps<{ size?: number }>(), { size: 18 })
</script>

<template>
  <svg :width="size" :height="size" :style="{ width: `${size}px`, height: `${size}px` }"
       class="board-icon" viewBox="0 0 20 20"
       fill="none" stroke="currentColor" stroke-width="1.5"
       stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <path d="M1.7 17.6V4.9Q1.7 1.8 4.8 1.8H15.2Q18.3 1.8 18.3 4.9V17.6C15.8 15.6 12.9 15.6 10 17.6C7.1 19.6 4.2 19.6 1.7 17.6Z" />
    <g transform="translate(-2.991 -1.373) scale(1.22)">
      <path d="M9.8 8.4 14.2 4A1.1 1.1 0 0 1 15.75 5.55L11.35 9.95Z"
            fill="currentColor" stroke="none" />
      <path d="M9.2 8.25 11.95 11C11.9 12.05 10.2 13.6 6.55 14.65 6.55 13.1 7.15 10.75 9.2 8.25Z"
            fill="currentColor" stroke="none" />
    </g>
  </svg>
</template>

<style scoped>
.board-icon {
  flex: none;
}
</style>
