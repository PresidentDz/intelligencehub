<script setup lang="ts">
import AppIcon from './AppIcon.vue'
import CommentImageButton from './CommentImageButton.vue'

const props = withDefaults(defineProps<{
  modelValue: string[]
  max?: number
  disabled?: boolean
  showPicker?: boolean
}>(), {
  max: 6,
  disabled: false,
  showPicker: true,
})
const emit = defineEmits<{
  'update:modelValue': [value: string[]]
  uploading: [value: boolean]
}>()

function remove(index: number): void {
  emit('update:modelValue', props.modelValue.filter((_, itemIndex) => itemIndex !== index))
}
</script>

<template>
  <div class="comment-image-editor">
    <div v-if="modelValue.length" class="comment-image-editor-grid">
      <div v-for="(url, index) in modelValue" :key="`${url}-${index}`" class="comment-image-editor-thumb">
        <img :src="url" alt="待发送的评论图片" />
        <button type="button" :disabled="disabled" aria-label="移除图片" title="移除图片" @click="remove(index)">
          <AppIcon name="close" :size="12" />
        </button>
      </div>
    </div>
    <CommentImageButton v-if="showPicker" :model-value="modelValue" :max="max" :disabled="disabled"
                        @update:model-value="emit('update:modelValue', $event)"
                        @uploading="emit('uploading', $event)" />
  </div>
</template>
