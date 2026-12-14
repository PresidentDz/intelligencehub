<script setup lang="ts">
import { onBeforeUnmount, onMounted } from 'vue'
import AppIcon from './AppIcon.vue'

defineProps<{ src: string; alt?: string }>()
const emit = defineEmits<{ close: [] }>()

let previousOverflow = ''

function onKey(event: KeyboardEvent) {
  if (event.key !== 'Escape') return
  event.preventDefault()
  event.stopPropagation()
  emit('close')
}

onMounted(() => {
  previousOverflow = document.body.style.overflow
  document.body.style.overflow = 'hidden'
  window.addEventListener('keydown', onKey, true)
})

onBeforeUnmount(() => {
  document.body.style.overflow = previousOverflow
  window.removeEventListener('keydown', onKey, true)
})
</script>

<template>
  <Teleport to="body">
    <div class="image-viewer" role="dialog" aria-modal="true" aria-label="图片预览"
         @mousedown.self="emit('close')">
      <header class="image-viewer-head">
        <span class="image-viewer-title">{{ alt || '图片预览' }}</span>
        <button type="button" class="image-viewer-close" aria-label="关闭图片预览" title="关闭"
                @click="emit('close')">
          <AppIcon name="close" :size="19" />
        </button>
      </header>
      <div class="image-viewer-stage" @mousedown.self="emit('close')">
        <img :src="src" :alt="alt || '图片预览'" draggable="false" @mousedown.stop @click.stop />
      </div>
    </div>
  </Teleport>
</template>

<style scoped>
.image-viewer {
  position: fixed;
  inset: 0;
  z-index: 2000;
  display: flex;
  flex-direction: column;
  background: rgba(14, 16, 20, 0.93);
  backdrop-filter: blur(8px);
  animation: image-viewer-fade 160ms ease-out;
}

.image-viewer-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 24px;
  min-height: 56px;
  padding: 0 20px;
  color: rgba(255, 255, 255, 0.9);
}

.image-viewer-title {
  min-width: 0;
  overflow: hidden;
  font-size: 13px;
  line-height: 1.4;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.image-viewer-close {
  display: inline-flex;
  flex: 0 0 auto;
  align-items: center;
  justify-content: center;
  width: 34px;
  height: 34px;
  border: 0;
  border-radius: 8px;
  background: rgba(255, 255, 255, 0.1);
  color: #fff;
  cursor: pointer;
  transition: background 140ms ease;
}

.image-viewer-close:hover {
  background: rgba(255, 255, 255, 0.18);
}

.image-viewer-stage {
  display: flex;
  flex: 1;
  align-items: center;
  justify-content: center;
  min-height: 0;
  padding: 8px 32px 32px;
}

.image-viewer-stage img {
  max-width: 100%;
  max-height: 100%;
  border-radius: 6px;
  box-shadow: 0 24px 80px rgba(0, 0, 0, 0.42);
  object-fit: contain;
  user-select: none;
  animation: image-viewer-zoom 180ms cubic-bezier(0.2, 0.72, 0.28, 1);
}

@keyframes image-viewer-fade {
  from { opacity: 0; }
}

@keyframes image-viewer-zoom {
  from { opacity: 0; transform: scale(0.96); }
}

@media (max-width: 700px) {
  .image-viewer-head { padding: 0 12px; }
  .image-viewer-stage { padding: 4px 12px 20px; }
}
</style>
