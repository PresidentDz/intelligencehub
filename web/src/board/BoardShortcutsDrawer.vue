<script setup lang="ts">
/**
 * The shortcuts drawer (PRD F-17, AC-17): slides in from the right, 314px wide, only the
 * keys this build handles (the groups come from the shortcut registry).
 */
import { onBeforeUnmount, onMounted } from 'vue'
import { SHORTCUT_GROUPS } from './boardShortcuts'

const emit = defineEmits<{ (e: 'close'): void }>()

function onKey(event: KeyboardEvent) {
  if (event.key !== 'Escape') return
  event.preventDefault()
  event.stopPropagation()
  emit('close')
}

onMounted(() => window.addEventListener('keydown', onKey, true))
onBeforeUnmount(() => window.removeEventListener('keydown', onKey, true))
</script>

<template>
  <aside class="board-shortcuts-drawer" role="dialog" aria-label="快捷键" data-shortcuts-drawer>
    <header class="board-shortcuts-head">
      <span class="board-shortcuts-title">快捷键</span>
      <button type="button" class="board-shortcuts-close" title="关闭" aria-label="关闭快捷键"
              data-action="close-shortcuts" @click="emit('close')">
        <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M6 6l12 12M18 6L6 18" /></svg>
      </button>
    </header>
    <div class="board-shortcuts-body">
      <section v-for="group in SHORTCUT_GROUPS" :key="group.title" class="board-shortcut-group"
               :data-shortcut-group="group.title">
        <h4 class="board-shortcut-group-title">{{ group.title }}</h4>
        <div v-for="row in group.rows" :key="`${group.title}-${row.label}`" class="board-shortcut-row"
             data-shortcut-row>
          <span class="board-shortcut-label">{{ row.label }}</span>
          <span class="board-shortcut-keys">{{ row.keys }}</span>
        </div>
      </section>
    </div>
  </aside>
</template>

<style scoped>
.board-shortcuts-drawer {
  position: fixed;
  top: 0;
  right: 0;
  bottom: 0;
  z-index: 980;
  display: flex;
  flex-direction: column;
  width: 314px;
  box-sizing: border-box;
  background: #fff;
  border-left: 1px solid #dee0e3;
  box-shadow: 0 8px 24px 8px rgba(31, 35, 41, 0.04), 0 6px 12px 0 rgba(31, 35, 41, 0.04);
  color: #1f2329;
}
.board-shortcuts-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  height: 44px;
  padding: 0 12px 0 16px;
  flex: none;
  border-bottom: 1px solid #dee0e3;
}
.board-shortcuts-title { font-size: 14px; font-weight: 600; }
.board-shortcuts-close {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  padding: 0;
  border: 0;
  border-radius: 4px;
  background: transparent;
  color: #2b2f36;
  font-size: 18px;
  line-height: 1;
  cursor: pointer;
}
.board-shortcuts-close:hover { background: #eff0f1; }
.board-shortcuts-body {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 8px 12px 20px;
}
.board-shortcut-group { margin-bottom: 8px; }
.board-shortcut-group-title {
  margin: 10px 0 2px;
  font-size: 12px;
  font-weight: 600;
  color: #646a73;
}
.board-shortcut-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  height: 41px;
  box-sizing: border-box;
  border-bottom: 1px solid #dee0e3;
  font-size: 14px;
  color: #1f2329;
}
.board-shortcut-label { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.board-shortcut-keys { flex: none; color: #646a73; font-size: 13px; }
</style>
