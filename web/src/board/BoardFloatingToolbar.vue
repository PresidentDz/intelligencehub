<script setup lang="ts">
/**
 * The reusable floating capsule toolbar (PRD F-24/F-26, reused by E4).
 *
 * It owns the shell only: it is teleported to the body, positioned above its anchor box (or
 * below it when there is no room above), closes on a press outside it and closes on Escape.
 * The buttons and popovers are the slot's content.
 */
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'

export interface ToolbarAnchor {
  left: number
  top: number
  right: number
  bottom: number
}

const props = withDefaults(defineProps<{
  open: boolean
  anchor: ToolbarAnchor | null
  gap?: number
  dismissOnEscape?: boolean
  /** Close on a press outside the toolbar (connector toolbar's behaviour); object toolbars
   *  follow the selection instead, so dragging the selected object keeps the toolbar. */
  dismissOnOutside?: boolean
  /** Stacking order inside the page; sections sit above the document bubble toolbar (AC-5/6). */
  zIndex?: number
}>(), { gap: 8, dismissOnEscape: true, dismissOnOutside: true, zIndex: 940 })

const emit = defineEmits<{ (e: 'close'): void }>()

const root = ref<HTMLElement | null>(null)
const width = ref(0)
const height = ref(0)

function measure() {
  const element = root.value
  if (!element) return
  width.value = element.offsetWidth
  height.value = element.offsetHeight
}

const placement = computed(() => {
  const anchor = props.anchor
  if (!anchor) return { style: {}, below: false }
  const viewportWidth = typeof window === 'undefined' ? 1440 : window.innerWidth
  const left = Math.min(
    Math.max(8, anchor.left + (anchor.right - anchor.left) / 2 - width.value / 2),
    Math.max(8, viewportWidth - width.value - 8),
  )
  const above = anchor.top - props.gap - height.value >= 8
  const rawTop = above ? anchor.top - props.gap - height.value : anchor.bottom + props.gap
  const viewportHeight = typeof window === 'undefined' ? 900 : window.innerHeight
  // Keep the toolbar on screen when the selection extends past an edge (a large section in a
  // zoomed view): it would otherwise be placed outside the viewport and be unreachable.
  const top = Math.max(8, Math.min(rawTop, Math.max(8, viewportHeight - height.value - 8)))
  return { style: { left: `${left}px`, top: `${top}px`, zIndex: String(props.zIndex) }, below: !above }
})

function onPointerDown(event: PointerEvent) {
  if (!props.open) return
  const target = event.target as Node | null
  if (root.value && target && root.value.contains(target)) return
  // A menu opened from the toolbar (the `···` object menu) sits above it: a press in the
  // menu belongs to the menu, not to closing the toolbar.
  if (target instanceof Element && target.closest('[data-board-context-menu]')) return
  if (props.dismissOnOutside === false) return
  emit('close')
}

function onKeyDown(event: KeyboardEvent) {
  if (!props.open || props.dismissOnEscape === false || event.key !== 'Escape') return
  if (event.isComposing || event.keyCode === 229) return
  // The insert-shape panel sits above every toolbar (PRD F-39/F-46): while it is open, Esc
  // closes it first, so the toolbar leaves the key to the editor's overlay handler.
  if (typeof document !== 'undefined' && document.querySelector('[data-shape-insert]')) return
  event.preventDefault()
  event.stopPropagation()
  emit('close')
}

function attach() {
  document.addEventListener('pointerdown', onPointerDown, true)
  window.addEventListener('keydown', onKeyDown, true)
  window.addEventListener('resize', measure)
}

function detach() {
  document.removeEventListener('pointerdown', onPointerDown, true)
  window.removeEventListener('keydown', onKeyDown, true)
  window.removeEventListener('resize', measure)
}

watch(() => props.open, (open) => {
  if (open) {
    attach()
    void nextTick(() => { measure(); requestAnimationFrame(measure) })
  } else {
    detach()
  }
}, { immediate: true })

watch(() => props.anchor, () => { if (props.open) void nextTick(measure) })

onBeforeUnmount(detach)
</script>

<template>
  <Teleport to="body">
    <div v-if="open && anchor" ref="root" class="board-floating-toolbar" :class="{ 'is-below': placement.below }"
         :style="placement.style" role="toolbar" data-board-floating-toolbar
         @pointerdown.stop @mousedown.stop @click.stop>
      <slot />
    </div>
  </Teleport>
</template>

<style scoped>
.board-floating-toolbar {
  position: fixed;
  z-index: 940;
  display: flex;
  align-items: center;
  gap: 4px;
  padding: 3px;
  border: 1px solid #dee0e3;
  border-radius: 8px;
  background: #fff;
  box-shadow: 0 4px 12px rgba(31, 35, 41, 0.14);
  box-sizing: border-box;
}
</style>
