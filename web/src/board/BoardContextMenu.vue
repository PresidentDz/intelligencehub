<script setup lang="ts">
/**
 * The custom right-click menu (PRD F-18). Renders the pure model from `boardMenu.ts`:
 * 30px rows, 14px text, shortcuts right-aligned, submenus (层级 / 旋转) open on hover or
 * click. The editor closes it on an outside press or Esc.
 */
import { computed, ref } from 'vue'
import type { ContextMenuItem, ContextMenuModel } from './boardMenu'

const props = defineProps<{ model: ContextMenuModel; x: number; y: number }>()
const emit = defineEmits<{ (e: 'select', id: string): void; (e: 'close'): void }>()

const openSubmenu = ref<string | null>(null)

const style = computed(() => {
  const width = 192
  const height = Math.min(window.innerHeight - 16, props.model.items.reduce((sum, entry) => sum + (entry.kind === 'divider' ? 9 : 30), 0) + 16)
  const left = Math.max(8, Math.min(props.x, window.innerWidth - width - 8))
  const top = Math.max(8, Math.min(props.y, window.innerHeight - height - 8))
  return { left: `${left}px`, top: `${top}px`, width: `${width}px` }
})

function onEnter(item: ContextMenuItem) {
  openSubmenu.value = item.submenu ? item.id : null
}

function choose(item: ContextMenuItem) {
  if (item.disabled) return
  if (item.submenu) {
    // Hover already opens the submenu; clicking the parent keeps it open instead of toggling it shut.
    openSubmenu.value = item.id
    return
  }
  emit('select', item.id)
}
</script>

<template>
  <div class="board-context-menu" role="menu" :style="style" :data-menu="model.kind"
       data-board-context-menu @contextmenu.prevent>
    <template v-for="(entry, index) in model.items" :key="entry.kind === 'item' ? entry.id : `d-${index}`">
      <div v-if="entry.kind === 'divider'" class="board-context-divider" role="separator" />
      <div v-else class="board-context-row-wrap" @mouseenter="onEnter(entry)">
        <button type="button" role="menuitem" class="board-context-row"
                :class="{ 'is-disabled': entry.disabled, 'is-open': openSubmenu === entry.id }"
                :disabled="entry.disabled" :aria-disabled="entry.disabled ? 'true' : 'false'"
                :data-menu-item="entry.id" :aria-haspopup="entry.submenu ? 'menu' : undefined"
                :aria-expanded="entry.submenu ? (openSubmenu === entry.id ? 'true' : 'false') : undefined"
                @click="choose(entry)">
          <span class="board-context-label">{{ entry.label }}</span>
          <span v-if="entry.shortcut" class="board-context-shortcut">{{ entry.shortcut }}</span>
          <svg v-if="entry.submenu" class="board-context-arrow" viewBox="0 0 24 24" width="14" height="14" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M9 6l6 6-6 6" /></svg>
        </button>
        <div v-if="entry.submenu && openSubmenu === entry.id" class="board-context-submenu" role="menu"
             :data-submenu="entry.id">
          <button v-for="child in entry.submenu" :key="child.kind === 'item' ? child.id : 'd'"
                  v-show="child.kind === 'item'" type="button" role="menuitem" class="board-context-row"
                  :class="{ 'is-disabled': child.kind === 'item' && child.disabled }"
                  :disabled="child.kind === 'item' && child.disabled"
                  :data-menu-item="child.kind === 'item' ? child.id : undefined"
                  @click="child.kind === 'item' && choose(child)">
            <template v-if="child.kind === 'item'">
              <span class="board-context-label">{{ child.label }}</span>
              <span v-if="child.shortcut" class="board-context-shortcut">{{ child.shortcut }}</span>
            </template>
          </button>
        </div>
      </div>
    </template>
  </div>
</template>

<style scoped>
.board-context-menu {
  position: fixed;
  z-index: 1400;
  padding: 8px 0;
  box-sizing: border-box;
  border: 1px solid #dee0e3;
  border-radius: 8px;
  background: #fff;
  box-shadow: rgba(31, 35, 41, 0.04) 0 8px 24px 8px, rgba(31, 35, 41, 0.04) 0 6px 12px 0, rgba(31, 35, 41, 0.06) 0 4px 8px -8px;
  color: #1f2329;
}
.board-context-row-wrap { position: relative; }
.board-context-row {
  display: flex;
  align-items: center;
  gap: 8px;
  width: calc(100% - 16px);
  height: 30px;
  margin: 0 8px;
  padding: 0 8px;
  box-sizing: border-box;
  border: 0;
  border-radius: 4px;
  background: transparent;
  color: #1f2329;
  font-size: 14px;
  text-align: left;
  cursor: pointer;
}
.board-context-row:hover:not(:disabled), .board-context-row.is-open { background: #eff0f1; }
.board-context-row.is-disabled, .board-context-row:disabled { color: #bbb fc4; color: #bbbfc4; cursor: default; }
.board-context-label { flex: 1; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.board-context-shortcut { flex: none; color: #8f959e; font-size: 12px; }
.board-context-arrow { flex: none; display: block; color: #646a73; }
.board-context-divider { height: 1px; margin: 4px 0; background: #dee0e3; }
.board-context-submenu {
  position: absolute;
  top: -8px;
  left: 100%;
  z-index: 1401;
  min-width: 192px;
  padding: 8px 0;
  border: 1px solid #dee0e3;
  border-radius: 8px;
  background: #fff;
  box-shadow: rgba(31, 35, 41, 0.04) 0 8px 24px 8px, rgba(31, 35, 41, 0.04) 0 6px 12px 0, rgba(31, 35, 41, 0.06) 0 4px 8px -8px;
}
</style>
