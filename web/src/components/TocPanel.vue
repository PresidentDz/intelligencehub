<script setup lang="ts">
import { computed, ref } from 'vue'
import type { TocHeading } from '../types'

const props = defineProps<{ headings: TocHeading[] }>()
const emit = defineEmits<{ jump: [index: number] }>()

const panelOpen = ref(true)
const collapsedH1 = ref<Set<number>>(new Set())

const h1HasChildren = computed(() => {
  const map = new Map<number, boolean>()
  for (let i = 0; i < props.headings.length; i++) {
    const h = props.headings[i]
    if (h.level === 1) map.set(h.index, i + 1 < props.headings.length && props.headings[i + 1].level > 1)
  }
  return map
})

const visible = computed(() => {
  const result: TocHeading[] = []
  let collapsed = false
  for (const h of props.headings) {
    if (h.level === 1) {
      collapsed = collapsedH1.value.has(h.index)
      result.push(h)
    } else if (!collapsed) {
      result.push(h)
    }
  }
  return result
})

function toggleH1(index: number) {
  const s = new Set(collapsedH1.value)
  if (s.has(index)) s.delete(index)
  else s.add(index)
  collapsedH1.value = s
}

function jump(index: number) {
  emit('jump', index)
}
</script>

<template>
  <aside v-if="headings.length" class="toc-panel" :class="{ closed: !panelOpen }">
    <header class="toc-head">
      <h3 v-if="panelOpen">目录</h3>
      <button class="icon-btn" :title="panelOpen ? '收起目录' : '展开目录'" @click="panelOpen = !panelOpen">
        {{ panelOpen ? '›' : '‹' }}
      </button>
    </header>
    <nav v-if="panelOpen" class="toc-list">
      <button v-for="h in visible" :key="h.index" class="toc-item" :class="`toc-h${h.level}`"
              :style="{ paddingLeft: 10 + (h.level - 1) * 16 + 'px' }" @click="jump(h.index)">
        <span v-if="h.level === 1" class="toc-caret" :class="{ muted: !h1HasChildren.get(h.index) }"
              @click.stop="h1HasChildren.get(h.index) && toggleH1(h.index)">
          {{ collapsedH1.has(h.index) ? '▸' : '▾' }}
        </span>
        <span class="ellipsis">{{ h.text }}</span>
      </button>
    </nav>
  </aside>
</template>

<style scoped>
.toc-panel { width: 220px; flex: none; display: flex; flex-direction: column; border-right: 1px solid var(--line-soft); background: #fff; }
.toc-panel.closed { width: auto; }
.toc-head { display: flex; align-items: center; justify-content: space-between; height: 52px; padding: 0 10px 0 16px; border-bottom: 1px solid var(--line-soft); }
.toc-head h3 { margin: 0; font-size: 15px; }
.toc-list { flex: 1; overflow-y: auto; padding: 8px 0; }
.toc-item { display: flex; align-items: center; gap: 4px; width: 100%; padding: 5px 10px; border: 0; background: none; text-align: left; color: var(--text); font-size: 13px; line-height: 1.5; cursor: pointer; }
.toc-item:hover { background: var(--hover); }
.toc-caret { flex: none; width: 14px; color: var(--text-3); font-size: 11px; }
.toc-caret.muted { opacity: 0.3; }
.toc-h1 { font-weight: 600; }
.toc-h2 { color: var(--text-2); }
.toc-h3 { color: var(--text-3); font-size: 12px; }
</style>