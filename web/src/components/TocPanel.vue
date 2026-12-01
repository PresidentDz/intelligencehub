<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import type { TocHeading } from '../types'

const props = withDefaults(defineProps<{
  headings: TocHeading[]
  activeIndex?: number
}>(), { activeIndex: -1 })
const emit = defineEmits<{ jump: [index: number] }>()

interface TocGroup {
  key: number
  h1: TocHeading | null
  children: TocHeading[]
}

function storedOpen(): boolean {
  try {
    return localStorage.getItem('zhixu.toc.open') !== 'closed'
  } catch {
    return true
  }
}

const panelOpen = ref(storedOpen())
const collapsedH1 = ref<Set<number>>(new Set())
const listRef = ref<HTMLElement | null>(null)

watch(panelOpen, (open) => {
  try {
    localStorage.setItem('zhixu.toc.open', open ? 'open' : 'closed')
  } catch {
    /* localStorage may be unavailable in private mode */
  }
})

/** H1 starts a section; H2/H3 before the first H1 form an untitled leading section. */
const groups = computed<TocGroup[]>(() => {
  const result: TocGroup[] = []
  let current: TocGroup | null = null
  for (const h of props.headings) {
    if (h.level === 1) {
      current = { key: h.index, h1: h, children: [] }
      result.push(current)
    } else {
      if (!current) {
        current = { key: -result.length - 1, h1: null, children: [] }
        result.push(current)
      }
      current.children.push(h)
    }
  }
  return result
})

function isCollapsed(group: TocGroup): boolean {
  return !!group.h1 && collapsedH1.value.has(group.h1.index)
}

function toggleGroup(group: TocGroup) {
  if (!group.h1) return
  const next = new Set(collapsedH1.value)
  if (next.has(group.h1.index)) next.delete(group.h1.index)
  else next.add(group.h1.index)
  collapsedH1.value = next
  void scrollActiveIntoView()
}

function jump(index: number) {
  emit('jump', index)
}

/** Keeps the active chapter visible without scrolling the article itself. */
async function scrollActiveIntoView() {
  await nextTick()
  const list = listRef.value
  const active = list?.querySelector<HTMLElement>('.toc-item.active')
  if (!list || !active) return
  const listRect = list.getBoundingClientRect()
  const rect = active.getBoundingClientRect()
  if (rect.top < listRect.top) list.scrollTop -= listRect.top - rect.top + 8
  else if (rect.bottom > listRect.bottom) list.scrollTop += rect.bottom - listRect.bottom + 8
}

watch(() => props.activeIndex, () => void scrollActiveIntoView())
watch(panelOpen, (open) => {
  if (open) void scrollActiveIntoView()
})
</script>

<template>
  <aside v-if="headings.length" class="toc-panel" :class="{ closed: !panelOpen }">
    <template v-if="panelOpen">
      <header class="toc-head">
        <button class="toc-toggle" title="收起" aria-label="收起" @click="panelOpen = false">
          <svg class="toc-glyph" viewBox="0 0 20 20" aria-hidden="true">
            <path d="M9 5 4 10l5 5M16 5l-5 5 5 5" />
          </svg>
        </button>
      </header>

      <nav ref="listRef" class="toc-list" aria-label="文章目录">
        <section v-for="group in groups" :key="group.key" class="toc-group">
          <button v-if="group.h1" class="toc-item toc-h1" :class="{ active: group.h1.index === activeIndex }"
                  :aria-current="group.h1.index === activeIndex ? 'location' : undefined"
                  :title="group.h1.text" @click="jump(group.h1.index)">
            <span class="toc-caret" :class="{ open: !isCollapsed(group), muted: !group.children.length }"
                  @click.stop="toggleGroup(group)">▸</span>
            <span class="toc-text ellipsis">{{ group.h1.text }}</span>
          </button>

          <div v-if="group.children.length && !isCollapsed(group)" class="toc-children">
            <button v-for="h in group.children" :key="h.index" class="toc-item"
                    :class="[`toc-h${h.level}`, { active: h.index === activeIndex }]"
                    :aria-current="h.index === activeIndex ? 'location' : undefined"
                    :title="h.text" @click="jump(h.index)">
              <span class="toc-text ellipsis">{{ h.text }}</span>
            </button>
          </div>
        </section>
      </nav>
    </template>

    <button v-else class="toc-rail" title="展开" aria-label="展开" @click="panelOpen = true">
      <span class="toc-rail-icon">
        <svg class="toc-glyph" viewBox="0 0 20 20" aria-hidden="true">
          <path d="M3 5h14M3 10h14M3 15h9" />
        </svg>
      </span>
    </button>
  </aside>
</template>

<style scoped>
.toc-panel {
  width: 240px;
  flex: none;
  display: flex;
  flex-direction: column;
  min-height: 0;
  background: transparent;
  transition: width 0.16s ease;
}
.toc-panel.closed { width: 36px; }

.toc-head {
  display: flex;
  align-items: center;
  justify-content: flex-start;
  height: 36px;
  padding: 0 4px;
  flex: none;
}
.toc-toggle {
  display: inline-flex; align-items: center; justify-content: center;
  width: 28px; height: 28px; border: 0; border-radius: 4px;
  background: transparent; color: var(--text-3); line-height: 1;
  transition: color 0.12s ease;
}
.toc-toggle:hover { color: var(--primary); }

.toc-glyph {
  width: 20px;
  height: 20px;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.8;
  stroke-linecap: round;
  stroke-linejoin: round;
}

.toc-list {
  flex: 1;
  overflow-y: auto;
  padding: 0 8px 16px;
  scrollbar-width: thin;
}
.toc-group + .toc-group { margin-top: 2px; }

.toc-item {
  position: relative;
  display: flex;
  align-items: center;
  gap: 6px;
  width: 100%;
  min-height: 30px;
  padding: 5px 8px;
  border: 0;
  border-radius: 6px;
  background: none;
  text-align: left;
  font-size: 13px;
  line-height: 1.45;
  color: var(--text);
  transition: background 0.12s ease, color 0.12s ease;
}
.toc-item:focus-visible { background: var(--hover); outline: none; }
.toc-item.active { color: var(--primary); font-weight: 500; }
.toc-h1 { min-height: 32px; font-weight: 600; }
.toc-h1.active { font-weight: 600; }
.toc-text { min-width: 0; }

.toc-caret {
  flex: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 16px;
  height: 16px;
  border-radius: 4px;
  color: var(--text-3);
  font-size: 10px;
  transition: transform 0.15s ease, background 0.12s ease, color 0.12s ease;
}
.toc-caret.open { transform: rotate(90deg); }
.toc-caret.muted { visibility: hidden; }

.toc-children { margin-left: 22px; }
.toc-children .toc-item { padding-left: 8px; color: var(--text-2); font-size: 12.5px; }
.toc-children .toc-item.active { color: var(--primary); }
.toc-children .toc-h3 { padding-left: 20px; color: var(--text-3); font-size: 12px; }

.toc-rail {
  flex: 1;
  display: flex;
  justify-content: flex-start;
  align-items: flex-start;
  padding: 4px 0 0 4px;
  border: 0;
  background: transparent;
}
.toc-rail-icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  border-radius: 4px;
  color: var(--text-3);
  transition: color 0.12s ease;
}
.toc-rail:hover .toc-rail-icon { color: var(--primary); }

@media (max-width: 1100px) {
  .toc-panel { width: 208px; }
}
</style>
