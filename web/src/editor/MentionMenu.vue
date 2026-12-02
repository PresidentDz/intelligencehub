<script setup lang="ts">
import { nextTick, ref, watch } from 'vue'
import type { DirectoryUser } from '../types'

const props = defineProps<{ items: DirectoryUser[]; command: (item: DirectoryUser) => void; query: string }>()
const selected = ref(0)
const list = ref<HTMLElement>()

watch(() => props.items, () => (selected.value = 0))
watch(selected, async () => {
  await nextTick()
  list.value?.querySelector('.selected')?.scrollIntoView({ block: 'nearest' })
})

function choose(i: number) {
  const item = props.items[i]
  if (item) props.command(item)
}

/** Called by the suggestion plugin; returns true when the key was handled. */
function onKeyDown(event: KeyboardEvent): boolean {
  if (!props.items.length) return false
  if (event.key === 'ArrowDown') {
    selected.value = (selected.value + 1) % props.items.length
    return true
  }
  if (event.key === 'ArrowUp') {
    selected.value = (selected.value - 1 + props.items.length) % props.items.length
    return true
  }
  if (event.key === 'Enter') {
    choose(selected.value)
    return true
  }
  return false
}

defineExpose({ onKeyDown })
</script>

<template>
  <div ref="list" class="mention-suggest" role="listbox">
    <div class="mention-suggest-head">{{ query ? `搜索“${query}”` : '提及成员' }}</div>
    <button v-for="(user, i) in items" :key="user.id" type="button" class="mention-suggest-item"
            :class="{ selected: i === selected }" role="option" :aria-selected="i === selected"
            @mouseenter="selected = i" @mousedown.prevent="choose(i)">
      <span class="mention-suggest-avatar">{{ user.name.slice(0, 1) }}</span>
      <span class="mention-suggest-name">{{ user.name }}</span>
      <span class="mention-suggest-username">@{{ user.username }}</span>
      <span v-if="user.department" class="mention-suggest-dept">{{ user.department }}</span>
    </button>
    <div v-if="!items.length" class="mention-suggest-empty">没有匹配的成员</div>
  </div>
</template>
