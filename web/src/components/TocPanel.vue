<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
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

const NARROW_QUERY = '(max-width: 1100px)'
const narrowMedia = typeof window !== 'undefined' && typeof window.matchMedia === 'function'
  ? window.matchMedia(NARROW_QUERY)
  : null
const isNarrow = ref(narrowMedia?.matches ?? false)
const desktopOpen = ref(storedOpen())
const drawerOpen = ref(false)
const panelOpen = computed(() => isNarrow.value ? drawerOpen.value : desktopOpen.value)
const showBackdrop = computed(() => isNarrow.value && drawerOpen.value)
const collapsedH1 = ref<Set<number>>(new Set())
const listRef = ref<HTMLElement | null>(null)
const surfaceRef = ref<HTMLElement | null>(null)
const closeButtonRef = ref<HTMLButtonElement | null>(null)
const railRef = ref<HTMLButtonElement | null>(null)

watch(desktopOpen, (open) => {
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

function openPanel() {
  if (isNarrow.value) drawerOpen.value = true
  else desktopOpen.value = true
}

function closePanel(restoreFocus = true) {
  if (isNarrow.value) {
    if (!drawerOpen.value) return
    drawerOpen.value = false
    if (restoreFocus) void nextTick(() => railRef.value?.focus())
  } else {
    desktopOpen.value = false
  }
}

function jump(index: number) {
  emit('jump', index)
  if (isNarrow.value) closePanel(false)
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

watch([isNarrow, drawerOpen], async ([narrow, open]) => {
  if (!narrow || !open) return
  await nextTick()
  closeButtonRef.value?.focus()
})

function onViewportChange(event: MediaQueryListEvent) {
  isNarrow.value = event.matches
  if (event.matches) drawerOpen.value = false
}

function onTocKeydown(event: KeyboardEvent) {
  if (!isNarrow.value || !drawerOpen.value) return
  if (event.key === 'Escape') {
    event.preventDefault()
    event.stopPropagation()
    closePanel()
    return
  }
  if (event.key !== 'Tab') return
  const surface = surfaceRef.value
  if (!surface) return
  const focusable = Array.from(surface.querySelectorAll<HTMLElement>('button:not([disabled])'))
  if (!focusable.length) return
  const first = focusable[0]
  const last = focusable[focusable.length - 1]
  const active = document.activeElement
  if (event.shiftKey && (active === first || !surface.contains(active))) {
    event.preventDefault()
    last.focus()
  } else if (!event.shiftKey && (active === last || !surface.contains(active))) {
    event.preventDefault()
    first.focus()
  }
}

onMounted(() => {
  narrowMedia?.addEventListener('change', onViewportChange)
  window.addEventListener('keydown', onTocKeydown, true)
})

onBeforeUnmount(() => {
  narrowMedia?.removeEventListener('change', onViewportChange)
  window.removeEventListener('keydown', onTocKeydown, true)
})
</script>

<template>
  <aside v-if="headings.length" id="article-toc-panel" class="toc-panel"
         :class="{ closed: !panelOpen, narrow: isNarrow }"
         aria-label="文章目录">
    <Transition name="toc-backdrop">
      <button v-if="showBackdrop" type="button" class="toc-backdrop" aria-label="关闭目录"
              @click="closePanel()"></button>
    </Transition>
    <Transition name="toc-drawer">
      <div v-if="panelOpen" ref="surfaceRef" class="toc-surface"
           :role="isNarrow ? 'dialog' : undefined" :aria-modal="isNarrow ? 'true' : undefined"
           :aria-label="isNarrow ? '文章目录' : undefined">
        <header class="toc-head">
          <button ref="closeButtonRef" type="button" class="toc-toggle" title="收起目录" aria-label="收起目录"
                  @click="closePanel()">
            <svg class="toc-glyph" viewBox="0 0 20 20" aria-hidden="true">
              <path d="M9 5 4 10l5 5M16 5l-5 5 5 5" />
            </svg>
          </button>
          <strong class="toc-heading">目录</strong>
        </header>

        <nav id="article-toc-list" ref="listRef" class="toc-list" aria-label="文章目录">
          <section v-for="group in groups" :key="group.key" class="toc-group">
            <div v-if="group.h1" class="toc-h1-row">
              <button v-if="group.children.length" type="button" class="toc-caret-btn"
                      :aria-label="isCollapsed(group) ? `展开「${group.h1.text}」子目录` : `折叠「${group.h1.text}」子目录`"
                      :aria-expanded="!isCollapsed(group)" :aria-controls="`toc-children-${group.key}`"
                      @click="toggleGroup(group)">
                <span class="toc-caret" :class="{ open: !isCollapsed(group) }" aria-hidden="true">▸</span>
              </button>
              <span v-else class="toc-caret-spacer" aria-hidden="true"></span>
              <button type="button" class="toc-item toc-h1" :class="{ active: group.h1.index === activeIndex }"
                      :aria-current="group.h1.index === activeIndex ? 'location' : undefined"
                      :title="group.h1.text" @click="jump(group.h1.index)">
                <span class="toc-text ellipsis">{{ group.h1.text }}</span>
              </button>
            </div>

            <div v-if="group.children.length && !isCollapsed(group)" :id="`toc-children-${group.key}`"
                 class="toc-children">
              <button v-for="h in group.children" :key="h.index" type="button" class="toc-item"
                      :class="[`toc-h${h.level}`, { active: h.index === activeIndex }]"
                      :aria-current="h.index === activeIndex ? 'location' : undefined"
                      :title="h.text" @click="jump(h.index)">
                <span class="toc-text ellipsis">{{ h.text }}</span>
              </button>
            </div>
          </section>
        </nav>
      </div>
    </Transition>

    <button v-if="!panelOpen" ref="railRef" type="button" class="toc-rail" title="展开目录"
            aria-label="展开文章目录" aria-controls="article-toc-panel" :aria-expanded="panelOpen"
            @click="openPanel">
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
  display: flex;
  flex: 0 0 220px;
  flex-direction: column;
  align-self: stretch;
  width: 220px;
  min-width: 0;
  overflow: hidden;
  padding: 10px 0 0 10px;
}
.toc-surface {
  display: flex;
  flex: 1;
  flex-direction: column;
  min-height: 0;
  overflow: hidden;
  background: var(--bg);
  border-right: 1px solid var(--line-soft);
}
.toc-drawer-enter-active,
.toc-drawer-leave-active {
  transition: transform 0.28s cubic-bezier(0.22, 1, 0.36, 1);
  will-change: transform;
}
.toc-drawer-enter-from,
.toc-drawer-leave-to { transform: translateX(calc(-100% - 10px)); }
.toc-backdrop-enter-active,
.toc-backdrop-leave-active { transition: opacity 0.18s ease; }
.toc-backdrop-enter-from,
.toc-backdrop-leave-to { opacity: 0; }
@media (prefers-reduced-motion: reduce) {
  .toc-drawer-enter-active,
  .toc-drawer-leave-active,
  .toc-backdrop-enter-active,
  .toc-backdrop-leave-active { transition: none; }
}
.toc-panel.closed {
  flex-basis: 48px;
  width: 48px;
  padding: 8px 8px 0;
}

.toc-head {
  display: flex;
  align-items: center;
  gap: 2px;
  height: 38px;
  padding: 3px 6px 3px 4px;
  flex: none;
}
.toc-heading { color: var(--text-2); font-size: 13px; font-weight: 600; }
.toc-toggle {
  display: inline-flex; align-items: center; justify-content: center;
  width: 28px; height: 28px; border: 0; border-radius: 7px;
  background: transparent; color: var(--text-3); line-height: 1;
  transition: background 0.14s ease, color 0.14s ease;
}
.toc-toggle:hover { background: #f2f3f5; color: var(--text-2); }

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
  min-height: 0;
  overflow-y: auto;
  padding: 4px 6px 16px 0;
  scrollbar-width: thin;
}
.toc-group + .toc-group { margin-top: 2px; }
.toc-h1-row { display: flex; align-items: center; }
.toc-caret-btn,
.toc-caret-spacer {
  display: inline-flex;
  flex: none;
  align-items: center;
  justify-content: center;
  width: 22px;
  height: 32px;
  padding: 0;
  border: 0;
  border-radius: 6px;
  background: transparent;
}
.toc-caret-btn:hover { background: #f5f6f7; }
.toc-caret-btn:focus-visible { outline: 2px solid rgba(51, 112, 255, 0.28); outline-offset: -2px; }
.toc-h1-row .toc-h1 { flex: 1; width: auto; min-width: 0; padding-left: 2px; }

.toc-item {
  position: relative;
  display: flex;
  align-items: center;
  gap: 6px;
  width: 100%;
  min-height: 32px;
  padding: 5px 9px;
  border: 0;
  border-radius: 7px;
  background: none;
  text-align: left;
  font-size: 13px;
  line-height: 1.45;
  color: #4e535a;
  transition: background 0.13s ease, color 0.13s ease;
}
.toc-item:hover { background: #f5f6f7; }
.toc-item:focus-visible { background: #f5f6f7; outline: 2px solid rgba(51, 112, 255, 0.28); outline-offset: -2px; }
.toc-item.active { background: #eaf0ff; color: #245bdb; font-weight: 500; }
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

.toc-children { margin-left: 16px; }
.toc-children .toc-item { padding-left: 9px; color: #737980; font-size: 12.5px; }
.toc-children .toc-item:hover { color: #373c43; }
.toc-children .toc-item.active { color: #245bdb; }
.toc-children .toc-h3 { padding-left: 20px; color: var(--text-3); font-size: 12px; }

.toc-rail {
  display: flex;
  flex: none;
  align-items: center;
  justify-content: center;
  width: 32px;
  height: 32px;
  padding: 0;
  border: 0;
  border-radius: 7px;
  background: var(--bg);
  box-shadow: 0 1px 4px rgba(31, 35, 41, 0.12);
  transition: box-shadow 0.12s ease, color 0.12s ease;
}
.toc-rail:hover { box-shadow: 0 2px 8px rgba(31, 35, 41, 0.18); }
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
  .toc-panel,
  .toc-panel.closed {
    flex-basis: 48px;
    width: 48px;
    padding: 8px 8px 0;
    overflow: visible;
  }
  .toc-backdrop {
    position: absolute;
    inset: 0;
    z-index: 130;
    padding: 0;
    border: 0;
    background: rgba(31, 35, 41, 0.22);
    cursor: pointer;
  }
  .toc-surface {
    position: absolute;
    top: 0;
    bottom: 0;
    left: 0;
    z-index: 131;
    width: min(300px, 100%);
    max-width: 100%;
    border-right: 1px solid var(--line-soft);
    box-shadow: 12px 0 32px rgba(31, 35, 41, 0.16);
  }
}
@media (prefers-reduced-motion: reduce) {
  .toc-caret,
  .toc-item,
  .toc-toggle,
  .toc-rail,
  .toc-rail-icon { transition: none; }
}
</style>
