<script setup lang="ts">
import { computed, ref } from 'vue'
import { errorMessage, uploadImage } from '../api'
import { toast } from '../utils'
import AppIcon from './AppIcon.vue'

const props = withDefaults(defineProps<{
  modelValue: string[]
  max?: number
  disabled?: boolean
}>(), {
  max: 6,
  disabled: false,
})
const emit = defineEmits<{
  'update:modelValue': [value: string[]]
  uploading: [value: boolean]
}>()

const input = ref<HTMLInputElement>()
const uploading = ref(false)
const canAdd = computed(() => !props.disabled && !uploading.value && props.modelValue.length < props.max)

function choose(): void {
  if (canAdd.value) input.value?.click()
}

function remove(index: number): void {
  emit('update:modelValue', props.modelValue.filter((_, itemIndex) => itemIndex !== index))
}

async function onFiles(event: Event): Promise<void> {
  const target = event.target as HTMLInputElement
  const files = Array.from(target.files ?? [])
  target.value = ''
  const remaining = Math.max(0, props.max - props.modelValue.length)
  const selected = files.slice(0, remaining)
  if (!selected.length) return
  if (files.length > remaining) toast(`每条评论最多添加 ${props.max} 张图片`, 'error')
  const images = [...props.modelValue]
  uploading.value = true
  emit('uploading', true)
  try {
    for (const file of selected) {
      if (!['image/png', 'image/jpeg', 'image/gif', 'image/webp'].includes(file.type)) {
        toast(`${file.name} 不是支持的图片格式`, 'error')
        continue
      }
      try {
        images.push(await uploadImage(file))
        emit('update:modelValue', [...images])
      } catch (e) {
        toast(errorMessage(e), 'error')
      }
    }
  } finally {
    uploading.value = false
    emit('uploading', false)
  }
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
    <button v-if="modelValue.length < max" class="comment-image-picker" type="button"
            :disabled="!canAdd" :aria-label="uploading ? '图片上传中' : '添加图片'"
            :title="uploading ? '图片上传中' : '添加图片'" @click="choose">
      <AppIcon name="image" :size="15" />
      <span>{{ uploading ? '上传中…' : '图片' }}</span>
    </button>
    <input ref="input" class="comment-image-input" type="file" accept="image/png,image/jpeg,image/gif,image/webp"
           multiple @change="onFiles" />
  </div>
</template>
