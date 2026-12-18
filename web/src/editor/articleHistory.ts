import { redoDepth, undoDepth } from '@tiptap/pm/history'
import type { EditorState } from '@tiptap/pm/state'

/**
 * Whether the body editor can undo or redo right now (PRD article-undo F-3).
 *
 * ProseMirror's history plugin is the only source of the two stacks advertised by the
 * article editor. Remote collaboration steps are applied with `addToHistory: false`, so
 * they never increase these depths: only the local editor's own steps count.
 */
export function historyAvailability(state: EditorState | null | undefined): {
  canUndo: boolean
  canRedo: boolean
} {
  if (!state) return { canUndo: false, canRedo: false }
  return { canUndo: undoDepth(state) > 0, canRedo: redoDepth(state) > 0 }
}
