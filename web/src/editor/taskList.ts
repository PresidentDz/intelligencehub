import { Extension } from '@tiptap/core'
import type { EditorState } from '@tiptap/pm/state'
import { liftListItem } from '@tiptap/pm/schema-list'

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    taskListBehavior: {
      exitTaskList: () => ReturnType
    }
  }
}

/** The caret is alone in a task item with no text and no nested content. */
function isEmptyTaskItem(state: EditorState): boolean {
  const { selection } = state
  if (!selection.empty) return false
  const { $from } = selection
  for (let depth = $from.depth; depth > 0; depth--) {
    const node = $from.node(depth)
    if (node.type.name !== 'taskItem') continue
    if (node.childCount !== 1) return false
    const paragraph = node.firstChild
    if (!paragraph || paragraph.type.name !== 'paragraph' || paragraph.content.size > 0) {
      return false
    }
    return true
  }
  return false
}

/**
 * Feishu ends a checklist when Enter is pressed on a blank item: the empty item becomes
 * a normal paragraph and the following lines stay in their task list. TipTap's default
 * splitListItem would keep creating empty task items forever.
 */
export const TaskListBehavior = Extension.create({
  name: 'taskListBehavior',
  priority: 1000,
  addCommands() {
    return {
      exitTaskList:
        () =>
        ({ state, dispatch }) => {
          if (!isEmptyTaskItem(state)) return false
          return liftListItem(state.schema.nodes.taskItem)(state, dispatch)
        },
    }
  },
  addKeyboardShortcuts() {
    return {
      Enter: () => this.editor.commands.exitTaskList(),
      Backspace: () => this.editor.commands.exitTaskList(),
    }
  },
})
