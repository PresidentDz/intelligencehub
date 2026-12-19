<script setup lang="ts">
/**
 * The vertical toolbar on the left of the board editor (PRD §6.3).
 *
 * The shortcuts follow PRD F-4 and acceptance AC-7: `R` drops a rounded rectangle, `S` a
 * rectangle, `O` a circle and `D` a diamond. The line has no shortcut and is picked from
 * the toolbar, like the other shapes that need a menu.
 */
import type { BoardTool } from './boardModel'

defineProps<{ tool: BoardTool }>()

const emit = defineEmits<{ (e: 'change', tool: BoardTool): void }>()

interface ToolItem {
  tool: BoardTool
  label: string
  shortcut: string
}

const tools: ToolItem[] = [
  { tool: 'select', label: '选择', shortcut: 'V' },
  { tool: 'rect', label: '矩形', shortcut: 'S' },
  { tool: 'roundRect', label: '圆角矩形', shortcut: 'R' },
  { tool: 'ellipse', label: '圆形', shortcut: 'O' },
  { tool: 'diamond', label: '菱形', shortcut: 'D' },
  { tool: 'line', label: '直线', shortcut: '' },
  { tool: 'connector', label: '连线', shortcut: '' },
  { tool: 'sticky', label: '便签', shortcut: '' },
  { tool: 'text', label: '文本', shortcut: 'T' },
]
</script>

<template>
  <div class="board-toolbar" role="toolbar" aria-label="画板工具">
    <button v-for="item in tools" :key="item.tool" type="button" class="board-tool" :data-tool="item.tool"
            :class="{ 'is-active': tool === item.tool }"
            :title="item.shortcut ? `${item.label} (${item.shortcut})` : item.label"
            :aria-label="item.label" :aria-pressed="tool === item.tool"
            @click="emit('change', item.tool)">
      <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">
        <template v-if="item.tool === 'select'">
          <path d="M5 3l13 10-5.6.8 3 5.6-2.4 1.2-3-5.6L5 20z" />
        </template>
        <template v-else-if="item.tool === 'rect'">
          <rect x="4" y="6" width="16" height="12" />
        </template>
        <template v-else-if="item.tool === 'roundRect'">
          <rect x="4" y="6" width="16" height="12" rx="3.5" />
        </template>
        <template v-else-if="item.tool === 'ellipse'">
          <ellipse cx="12" cy="12" rx="8" ry="6.5" />
        </template>
        <template v-else-if="item.tool === 'diamond'">
          <path d="M12 4l8 8-8 8-8-8z" />
        </template>
        <template v-else-if="item.tool === 'line'">
          <path d="M4 18L20 6" />
        </template>
        <template v-else-if="item.tool === 'connector'">
          <circle cx="5.5" cy="18" r="1.8" />
          <circle cx="18.5" cy="6" r="1.8" />
          <path d="M6.8 16.7l10.4-9.4" />
        </template>
        <template v-else-if="item.tool === 'sticky'">
          <path d="M5 5h14v10l-4 4H5z" />
          <path d="M15 19v-4h4" />
        </template>
        <template v-else>
          <path d="M5 6h14M12 6v12M9 18h6" />
        </template>
      </svg>
      <span class="board-tool-label">{{ item.label }}</span>
    </button>
  </div>
</template>
