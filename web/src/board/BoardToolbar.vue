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
      <svg viewBox="0 0 20 20" aria-hidden="true">
        <template v-if="item.tool === 'select'">
          <path d="M5 3l9 8-4 .6 2.2 4.2-1.7.9-2.1-4.2L5 16z" />
        </template>
        <template v-else-if="item.tool === 'rect'">
          <rect x="3.5" y="5" width="13" height="10" />
        </template>
        <template v-else-if="item.tool === 'roundRect'">
          <rect x="3.5" y="5" width="13" height="10" rx="3" />
        </template>
        <template v-else-if="item.tool === 'ellipse'">
          <ellipse cx="10" cy="10" rx="6.5" ry="5.5" />
        </template>
        <template v-else-if="item.tool === 'diamond'">
          <path d="M10 3.5l6.5 6.5-6.5 6.5L3.5 10z" />
        </template>
        <template v-else-if="item.tool === 'line'">
          <path d="M3.5 14.5L16.5 5.5" />
        </template>
        <template v-else-if="item.tool === 'connector'">
          <circle cx="4.5" cy="15" r="1.6" />
          <circle cx="15.5" cy="5" r="1.6" />
          <path d="M5.6 13.9L14.4 6.1" />
        </template>
        <template v-else-if="item.tool === 'sticky'">
          <path d="M4 4.5h12v8.5l-3.5 3H4z" />
          <path d="M12.5 16v-3h3.5" />
        </template>
        <template v-else>
          <path d="M4 4.5h12M10 4.5v11M7 15.5h6" />
        </template>
      </svg>
      <span class="board-tool-label">{{ item.label }}</span>
    </button>
  </div>
</template>
