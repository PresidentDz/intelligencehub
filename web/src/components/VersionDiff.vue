<script setup lang="ts">
import { computed, ref } from 'vue'
import { articleDiff, type DiffBlock } from '../editor/articleDiff'

const props = defineProps<{
  oldHtml: string
  newHtml: string
  oldLabel: string
  newLabel: string
  oldTitle?: string
  newTitle?: string
}>()

const CONTEXT = 3
const expandedRuns = ref<Set<number>>(new Set())

const diff = computed(() => articleDiff(props.oldHtml, props.newHtml))
const titleChanged = computed(() => (props.oldTitle ?? '') !== (props.newTitle ?? ''))

type Row =
  | { type: 'block'; block: DiffBlock }
  | { type: 'gap'; count: number; run: number }

const rows = computed<Row[]>(() => {
  const out: Row[] = []
  let index = 0
  let run = 0
  while (index < diff.value.blocks.length) {
    const first = diff.value.blocks[index]
    if (first.kind !== 'same') {
      out.push({ type: 'block', block: first })
      index++
      continue
    }
    let end = index
    while (end < diff.value.blocks.length && diff.value.blocks[end].kind === 'same') end++
    const count = end - index
    if (count <= CONTEXT * 2 + 1 || expandedRuns.value.has(run)) {
      for (let i = index; i < end; i++) out.push({ type: 'block', block: diff.value.blocks[i] })
    } else {
      for (let i = index; i < index + CONTEXT; i++) out.push({ type: 'block', block: diff.value.blocks[i] })
      out.push({ type: 'gap', count: count - CONTEXT * 2, run })
      for (let i = end - CONTEXT; i < end; i++) out.push({ type: 'block', block: diff.value.blocks[i] })
    }
    run++
    index = end
  }
  return out
})

function expand(run: number) {
  const next = new Set(expandedRuns.value)
  next.add(run)
  expandedRuns.value = next
}
</script>

<template>
  <div class="version-diff">
    <div class="version-diff-legend">
      <span class="diff-chip removed">− {{ oldLabel }}</span>
      <span class="diff-chip added">+ {{ newLabel }}</span>
      <span class="diff-summary">
        {{ titleChanged ? '标题已修改 · ' : '' }}{{ diff.added === 0 && diff.removed === 0 ? '正文一致' : `+${diff.added} 段 / −${diff.removed} 段` }}
      </span>
    </div>
    <div v-if="titleChanged" class="diff-title-change">
      <span class="diff-title-label">标题</span>
      <del>{{ oldTitle || '无标题' }}</del>
      <span class="diff-title-arrow">→</span>
      <ins>{{ newTitle || '无标题' }}</ins>
    </div>
    <div class="doc-body version-diff-body">
      <template v-for="(row, index) in rows" :key="index">
        <button v-if="row.type === 'gap'" class="diff-context-gap" @click="expand(row.run)">
          ⋯ 展开 {{ row.count }} 个未修改段落
        </button>
        <div v-else class="diff-block" :class="`diff-${row.block.kind}`" :data-sign="row.block.kind === 'added' ? '+' : row.block.kind === 'removed' ? '−' : ''">
          <div class="diff-block-content" v-html="row.block.html" />
        </div>
      </template>
    </div>
  </div>
</template>
