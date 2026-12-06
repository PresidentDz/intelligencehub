<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { Extension } from '@tiptap/core'
import { NodeSelection, Plugin, PluginKey, TextSelection } from '@tiptap/pm/state'
import type { Selection } from '@tiptap/pm/state'
import { Step } from '@tiptap/pm/transform'
import { CellSelection } from '@tiptap/pm/tables'
import type { Node as PMNode } from '@tiptap/pm/model'
import { Decoration, DecorationSet } from '@tiptap/pm/view'
import { collab, getVersion, receiveTransaction, sendableSteps } from 'prosemirror-collab'
import { EditorContent, useEditor, type Editor } from '@tiptap/vue-3'
import { BubbleMenu } from '@tiptap/vue-3/menus'
import { Placeholder } from '@tiptap/extensions'
import { ApiError, api, uploadImage, errorMessage } from '../api'
import { toast } from '../utils'
import { blockCommands, pickImage, type BlockCommand } from './commands'
import { SlashCommands } from './slashCommands'
import SlashMenu from './SlashMenu.vue'
import { MentionCommands } from './MentionCommands'
import { schemaExtensions } from './schema'
import { flatOffsetWithin, flatSize, type DomPoint } from './cursorPosition'
import AppIcon from '../components/AppIcon.vue'
import type { CommentAnchor, TextAnchor } from '../types'

const props = withDefaults(defineProps<{
  content: string
  editable: boolean
  /** Lets the @ picker offer only people who can open this space. */
  spaceId?: number
  /** The signed-in user, so their own @mentions can be emphasised. */
  currentUserId?: number
  commentAnchors?: CommentAnchor[]
  /** Read-only previews (version history) should not offer the comment action. */
  commentable?: boolean
  /** Collaborative mode: the page whose step stream this editor follows. */
  pageId?: number
  /** One id per tab, so the server can confirm this editor's own steps. */
  clientId?: string
  /** Version of the stored body this editor starts from. */
  collabVersion?: number
  /** Sent with snapshots; title/icon stay outside the document step stream. */
  title?: string
  icon?: string
}>(), { commentable: true })
const emit = defineEmits<{
  update: [html: string]
  commentSelection: [anchor: TextAnchor]
  imageComment: [anchor: TextAnchor]
  commentClick: [commentId: number]
  /** Where this person is editing, so other readers can draw their caret or selection. */
  cursor: [cursor: {
    blockIndex: number
    offset: number
    /** Selection anchor; blockIndex/offset is the moving caret (selection head). */
    endBlockIndex?: number
    endOffset?: number
  } | null]
  /** A click on an @mention, so the article can show that person's profile card. */
  mentionClick: [mention: {
    id: number
    name: string
    rect: { top: number; bottom: number; left: number; right: number }
  }]
  /** A debounced collaborative snapshot reached the database. */
  collabSaved: [saved: { revision: number; updatedAt?: string }]
  /** The local step history is too far behind; the page must reload the stored body. */
  collabReset: []
}>()

interface CollabPayload {
  version: number
  snapshotVersion?: number
  steps?: unknown[]
  clientIds?: string[]
  reset?: boolean
}

/**
 * Operational Transformation over ProseMirror steps. Each tab applies its own edits
 * immediately, sends the resulting steps, and rebases any unconfirmed steps when the server
 * broadcasts someone else's accepted batch. The server is only a sequencer: it accepts one
 * batch at a time in a strict version order, so no transformation has to happen there.
 */
const collabClientId = props.clientId || `tab-${Math.random().toString(36).slice(2, 10)}`
const COLLAB_SEND_DELAY = 90
const COLLAB_SNAPSHOT_DELAY = 500
let collabSendTimer: ReturnType<typeof setTimeout> | undefined
let collabSnapshotTimer: ReturnType<typeof setTimeout> | undefined
let collabSending = false
let collabResend = false
let collabSnapshotting = false
let collabReset = false

function collabOn(): boolean {
  return props.pageId != null
}

function scheduleCollabSend() {
  if (!collabOn() || !props.editable || collabReset || collabSendTimer) return
  collabSendTimer = setTimeout(() => {
    collabSendTimer = undefined
    void sendCollabSteps()
  }, COLLAB_SEND_DELAY)
}

async function sendCollabSteps(): Promise<void> {
  const current = editor.value
  if (!current || !collabOn() || !props.editable || collabReset) return
  const payload = sendableSteps(current.state)
  if (!payload) return
  if (collabSending) {
    collabResend = true
    return
  }
  collabSending = true
  try {
    const result = await api.post<CollabPayload>(`/pages/${props.pageId}/collab/steps`, {
      clientId: collabClientId,
      version: payload.version,
      steps: payload.steps.map((step) => step.toJSON()),
    })
    applyCollabPayload(result)
  } catch (e) {
    if (e instanceof ApiError && e.status === 409) {
      const data = e.data as CollabPayload | undefined
      if (data && typeof data.version === 'number') applyCollabPayload(data)
    } else {
      // The server may be restarting; keep the steps and retry shortly.
      setTimeout(() => {
        collabResend = true
        scheduleCollabSend()
      }, 1500)
    }
  } finally {
    collabSending = false
    if (collabResend) {
      collabResend = false
      scheduleCollabSend()
    } else if (editor.value && sendableSteps(editor.value.state)) {
      scheduleCollabSend()
    }
  }
}

/**
 * Applies a server batch in order. A hole (a batch that starts after this tab's version)
 * cannot be gap-filled from the payload alone, so the page reloads its stored body.
 */
function applyCollabPayload(data: CollabPayload): boolean {
  const current = editor.value
  if (!current) return false
  const currentVersion = getVersion(current.state)
  if (data.reset) {
    // The 409's base can be older than this tab's applied version (its own request was in
    // flight while it already received the batch that trimmed the log). If the stored
    // snapshot is exactly what this editor has, there is nothing to reload. A lower version
    // means the server lost steps this tab already applied (restart), and a higher one means
    // this tab is behind; both need the stored body.
    if (typeof data.version === 'number' && data.version === currentVersion) return true
    requestCollabReset()
    return false
  }
  if (data.version <= currentVersion) return true
  const steps = data.steps ?? []
  const clientIds = data.clientIds ?? []
  if (data.version - currentVersion !== steps.length || clientIds.length !== steps.length) {
    requestCollabReset()
    return false
  }
  try {
    const parsed = steps.map((json) => Step.fromJSON(current.state.schema, json))
    const tr = receiveTransaction(current.state, parsed, clientIds)
    suppressCursor = true
    current.view.dispatch(tr)
    return true
  } catch {
    requestCollabReset()
    return false
  } finally {
    queueMicrotask(() => { suppressCursor = false })
    // A tab that merely follows someone else's batch has nothing new to persist.
    const ownBatch = clientIds.some((id) => id === collabClientId)
    if (ownBatch && editor.value && !sendableSteps(editor.value.state)) scheduleCollabSnapshot()
  }
}

function requestCollabReset() {
  if (collabReset) return
  collabReset = true
  clearTimeout(collabSendTimer)
  clearTimeout(collabSnapshotTimer)
  emit('collabReset')
}

/**
 * Persists the body once every local step is confirmed. Only then does the editor document
 * equal the server document at this version, so a new reader can bootstrap from the snapshot.
 */
function scheduleCollabSnapshot(delay = COLLAB_SNAPSHOT_DELAY) {
  if (!collabOn() || !props.editable || collabReset) return
  clearTimeout(collabSnapshotTimer)
  collabSnapshotTimer = setTimeout(() => {
    collabSnapshotTimer = undefined
    void saveCollabSnapshot()
  }, delay)
}

async function saveCollabSnapshot(): Promise<boolean> {
  const current = editor.value
  if (!current || !collabOn() || !props.editable || collabReset || collabSnapshotting) return false
  if (sendableSteps(current.state)) {
    scheduleCollabSend()
    return false
  }
  collabSnapshotting = true
  try {
    const saved = await api.post<{ revision: number; updatedAt?: string }>(`/pages/${props.pageId}/collab/snapshot`, {
      clientId: collabClientId,
      version: getVersion(current.state),
      content: current.getHTML(),
      title: props.title ?? '',
      icon: props.icon ?? '',
    })
    emit('collabSaved', saved)
    return true
  } catch (e) {
    if (e instanceof ApiError && e.status === 409) {
      const data = e.data as CollabPayload | undefined
      if (data && typeof data.version === 'number') applyCollabPayload(data)
    }
    return false
  } finally {
    collabSnapshotting = false
  }
}

/** Sends anything pending and then snapshots; used before exports, history and reloads. */
async function flushCollab(): Promise<void> {
  if (!collabOn() || !props.editable || collabReset) return
  clearTimeout(collabSendTimer)
  collabSendTimer = undefined
  for (let attempt = 0; attempt < 8; attempt++) {
    if (collabSending) {
      await new Promise((resolve) => setTimeout(resolve, 60))
      continue
    }
    if (!editor.value || !sendableSteps(editor.value.state)) break
    await sendCollabSteps()
  }
  clearTimeout(collabSnapshotTimer)
  collabSnapshotTimer = undefined
  await saveCollabSnapshot()
}

function collabVersionNow(): number {
  return editor.value ? getVersion(editor.value.state) : props.collabVersion ?? 0
}

function collabHasPending(): boolean {
  return !!editor.value && !!sendableSteps(editor.value.state)
}

const CollabBridge = Extension.create({
  name: 'zhixuCollab',
  addProseMirrorPlugins() {
    return [collab({ version: Math.max(0, props.collabVersion ?? 0), clientID: collabClientId })]
  },
  onTransaction({ transaction }) {
    if (transaction.docChanged) scheduleCollabSend()
  },
})

const commentAnchorsKey = new PluginKey<DecorationSet>('commentAnchors')
const editorRoot = ref<HTMLElement>()
const imageAction = ref<{ anchor: TextAnchor; top: number; left: number } | null>(null)

function resolveAnchor(doc: Parameters<typeof DecorationSet.create>[0], anchor: TextAnchor): TextAnchor | null {
  if (anchor.start >= 1 && anchor.end > anchor.start && anchor.end <= doc.content.size &&
      doc.textBetween(anchor.start, anchor.end, '\n', '\n') === anchor.quote) return anchor

  const matches: TextAnchor[] = []
  doc.descendants((node, pos) => {
    if (!node.isTextblock || !anchor.quote) return
    const text = node.textBetween(0, node.content.size, '\n', '\n')
    let index = text.indexOf(anchor.quote)
    while (index >= 0) {
      matches.push({ start: pos + 1 + index, end: pos + 1 + index + anchor.quote.length, quote: anchor.quote })
      index = text.indexOf(anchor.quote, index + 1)
    }
  })
  return matches.sort((a, b) => Math.abs(a.start - anchor.start) - Math.abs(b.start - anchor.start))[0] ?? null
}

function resolveImageAnchor(
  doc: Parameters<typeof DecorationSet.create>[0],
  anchor: Pick<TextAnchor, 'start' | 'quote'>,
): { start: number; end: number; quote: string } | null {
  if (!anchor.quote) return null
  let best: { start: number; end: number; quote: string } | null = null
  let distance = Number.POSITIVE_INFINITY
  doc.descendants((node, pos) => {
    if (node.type.name !== 'image' || String(node.attrs.src ?? '') !== anchor.quote) return
    const current = Math.abs(pos - anchor.start)
    if (current < distance) {
      best = { start: pos, end: pos + node.nodeSize, quote: anchor.quote }
      distance = current
    }
  })
  return best
}

const CommentAnchors = Extension.create({
  name: 'commentAnchors',
  addProseMirrorPlugins() {
    return [new Plugin<DecorationSet>({
      key: commentAnchorsKey,
      state: {
        init: () => DecorationSet.empty,
        apply(transaction, decorations) {
          const anchors = transaction.getMeta(commentAnchorsKey) as CommentAnchor[] | undefined
          if (anchors) {
            const ranges = anchors.flatMap((anchor) => {
              if (anchor.scope === 'image') {
                const range = resolveImageAnchor(transaction.doc, anchor)
                return range ? [Decoration.node(range.start, range.end, {
                  class: `comment-image-anchor${anchor.active ? ' comment-image-anchor-active' : ''}`,
                  'data-comment-id': String(anchor.id),
                })] : []
              }
              const range = resolveAnchor(transaction.doc, anchor)
              return range ? [Decoration.inline(range.start, range.end, {
                class: `comment-anchor${anchor.active ? ' comment-anchor-active' : ''}`,
                'data-comment-id': String(anchor.id),
              })] : []
            })
            return DecorationSet.create(transaction.doc, ranges)
          }
          return decorations.map(transaction.mapping, transaction.doc)
        },
      },
      props: {
        decorations(state) {
          return commentAnchorsKey.getState(state) ?? DecorationSet.empty
        },
      },
    })]
  },
})

const headingFoldKey = new PluginKey<{ collapsed: Set<number> }>('headingFold')
type FoldMeta = { toggle: number } | { open: number[] } | { reset: true }

interface HeadingInfo {
  pos: number
  level: number
  node: PMNode
}

/** Top-level headings, in document order. The TOC uses the same order. */
function collectHeadings(doc: PMNode): HeadingInfo[] {
  const headings: HeadingInfo[] = []
  doc.forEach((node, offset) => {
    if (node.type.name === 'heading') headings.push({ pos: offset, level: Number(node.attrs.level), node })
  })
  return headings
}

/** Position of the next heading at the same or a higher level, or the end of the document. */
function sectionEnd(doc: PMNode, headings: HeadingInfo[], index: number): number {
  const level = headings[index].level
  for (let i = index + 1; i < headings.length; i++) {
    if (headings[i].level <= level) return headings[i].pos
  }
  return doc.content.size
}

/**
 * Folds the blocks that belong to a heading. Fold state is decoration-only, so it is never
 * written into the saved HTML, and Tiptap redraws cannot drop it.
 */
const HeadingFold = Extension.create({
  name: 'headingFold',
  addProseMirrorPlugins() {
    return [new Plugin<{ collapsed: Set<number> }>({
      key: headingFoldKey,
      state: {
        init: () => ({ collapsed: new Set<number>() }),
        apply(transaction, value) {
          const collapsed = new Set<number>()
          for (const pos of value.collapsed) {
            const mapped = transaction.mapping.mapResult(pos)
            if (!mapped.deleted) collapsed.add(mapped.pos)
          }
          const meta = transaction.getMeta(headingFoldKey) as FoldMeta | undefined
          if (meta) {
            if ('reset' in meta) collapsed.clear()
            else if ('open' in meta) meta.open.forEach((pos) => collapsed.delete(pos))
            else if (collapsed.has(meta.toggle)) collapsed.delete(meta.toggle)
            else collapsed.add(meta.toggle)
          }
          return { collapsed }
        },
      },
      props: {
        decorations(state) {
          const foldState = headingFoldKey.getState(state)
          if (!foldState) return DecorationSet.empty
          const headings = collectHeadings(state.doc)
          const blocks: { pos: number; size: number }[] = []
          state.doc.forEach((node, offset) => blocks.push({ pos: offset, size: node.nodeSize }))
          const hidden = new Set<number>()
          const decorations: Decoration[] = []

          headings.forEach((heading, index) => {
            const end = sectionEnd(state.doc, headings, index)
            const headingEnd = heading.pos + heading.node.nodeSize
            const isCollapsed = foldState.collapsed.has(heading.pos)

            if (end > headingEnd) {
              decorations.push(Decoration.widget(heading.pos + 1, (view, getPos) => {
                const toggle = document.createElement('span')
                toggle.className = 'fold-toggle'
                toggle.contentEditable = 'false'
                toggle.setAttribute('role', 'button')
                toggle.setAttribute('aria-label', '折叠或展开内容')
                toggle.title = '折叠 / 展开'
                toggle.innerHTML = '<svg viewBox="0 0 12 12" aria-hidden="true"><path d="M3.5 2 9.5 6 3.5 10z"/></svg>'
                toggle.addEventListener('mousedown', (event) => {
                  event.preventDefault()
                  event.stopPropagation()
                  const current = headingFoldKey.getState(view.state)
                  if (!current) return
                  const widgetPos = getPos()
                  if (widgetPos == null) return
                  const headingPos = widgetPos - 1
                  let tr = view.state.tr.setMeta(headingFoldKey, { toggle: headingPos }).setMeta('addToHistory', false)
                  if (!current.collapsed.has(headingPos)) {
                    const siblings = collectHeadings(view.state.doc)
                    const at = siblings.findIndex((item) => item.pos === headingPos)
                    if (at >= 0) {
                      const end = sectionEnd(view.state.doc, siblings, at)
                      const selection = view.state.selection
                      if (selection.to > headingPos + siblings[at].node.nodeSize && selection.from < end) {
                        tr = tr.setSelection(TextSelection.create(view.state.doc, headingPos + siblings[at].node.nodeSize - 1))
                      }
                    }
                  }
                  view.dispatch(tr)
                })
                return toggle
              }, {
                side: -1,
                key: `fold-${heading.pos}`,
                ignoreSelection: true,
                stopEvent: (event) => event.target instanceof Element && !!event.target.closest('.fold-toggle'),
              }))
            }

            if (isCollapsed) {
              decorations.push(Decoration.node(heading.pos, headingEnd, { class: 'heading-folded' }))
              for (const block of blocks) {
                if (block.pos >= headingEnd && block.pos < end) hidden.add(block.pos)
              }
            }
          })

          for (const block of blocks) {
            if (hidden.has(block.pos)) decorations.push(Decoration.node(block.pos, block.pos + block.size, { class: 'fold-hidden' }))
          }
          return DecorationSet.create(state.doc, decorations)
        },
      },
    })]
  },
})

const IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/gif', 'image/webp']

/** Locate the inline image node the reader just clicked, using its src and visible position. */
function imageAnchorAt(
  view: Editor['view'],
  image: HTMLImageElement,
  clientX: number,
  clientY: number,
): TextAnchor | null {
  const src = image.getAttribute('src')
  if (!src) return null
  const point = view.posAtCoords({ left: clientX, top: clientY })?.pos
  let best: TextAnchor | null = null
  let distance = Number.POSITIVE_INFINITY
  view.state.doc.descendants((node, pos) => {
    if (node.type.name !== 'image' || String(node.attrs.src ?? '') !== src) return
    const current = point == null ? 0 : Math.abs(pos - point)
    if (current < distance) {
      best = { scope: 'image', start: pos, end: pos + node.nodeSize, quote: src }
      distance = current
    }
  })
  return best
}

function showImageAction(view: Editor['view'], image: HTMLImageElement, clientX: number, clientY: number): void {
  const anchor = imageAnchorAt(view, image, clientX, clientY)
  const root = editorRoot.value
  if (!anchor || !root) return
  const rootRect = root.getBoundingClientRect()
  const rect = image.getBoundingClientRect()
  imageAction.value = {
    anchor,
    top: Math.max(4, rect.top - rootRect.top + 8),
    left: Math.max(4, rect.right - rootRect.left - 96),
  }
}

function startImageComment(): void {
  const action = imageAction.value
  if (!action) return
  imageAction.value = null
  emit('imageComment', action.anchor)
}

async function insertFiles(editor: Editor, files: File[], pos?: number) {
  for (const file of files.filter((f) => IMAGE_TYPES.includes(f.type))) {
    try {
      const src = await uploadImage(file)
      const chain = editor.chain().focus()
      ;(pos != null ? chain.insertContentAt(pos, { type: 'image', attrs: { src, alt: file.name } }) : chain.setImage({ src, alt: file.name })).run()
    } catch (e) {
      toast(`图片上传失败：${errorMessage(e)}`, 'error')
    }
  }
}

async function chooseImage(editor: Editor) {
  const file = await pickImage()
  if (file) await insertFiles(editor, [file])
}

interface BlockInsertTarget {
  top: number
  left: number
  menuTop: number
  menuLeft: number
  start: number
  end: number
  empty: boolean
  safeTop: number
  safeBottom: number
  safeLeft: number
  safeRight: number
}

const insertCommands = blockCommands(chooseImage)
const insertTarget = ref<BlockInsertTarget | null>(null)
const insertMenuOpen = ref(false)
const insertMenuPanel = ref<HTMLElement>()
const insertMenuRef = ref<InstanceType<typeof SlashMenu>>()
const INSERT_BUTTON_SIZE = 24
const INSERT_BUTTON_GAP = 8
let insertHideTimer: ReturnType<typeof setTimeout> | undefined

function updateInsertTarget(event: PointerEvent): void {
  cancelHideInsertTarget()
  const current = editor.value
  const root = editorRoot.value
  if (!props.editable || !current || !root || insertMenuOpen.value) return
  const target = event.target instanceof Element ? event.target : null
  if (!target?.closest('.doc-body')) return
  const hit = current.view.posAtCoords({ left: event.clientX, top: event.clientY })
  if (hit == null) return
  const resolved = current.state.doc.resolve(hit.pos)
  if (resolved.depth < 1) return
  const start = resolved.before(1)
  const node = resolved.node(1)
  const dom = current.view.nodeDOM(start)
  if (!(dom instanceof HTMLElement)) return
  const rootRect = root.getBoundingClientRect()
  const rect = dom.getBoundingClientRect()
  if (rect.height <= 0) return
  const line = current.view.coordsAtPos(start + 1)
  const lineTop = line.top - rootRect.top
  const lineHeight = Math.max(INSERT_BUTTON_SIZE, line.bottom - line.top)
  insertTarget.value = {
    top: Math.max(0, lineTop + (lineHeight - INSERT_BUTTON_SIZE) / 2),
    left: Math.max(2, rect.left - rootRect.left - INSERT_BUTTON_SIZE - INSERT_BUTTON_GAP),
    menuTop: Math.max(0, line.bottom - rootRect.top + 4),
    menuLeft: Math.max(0, rect.left - rootRect.left),
    start,
    end: start + node.nodeSize,
    empty: node.content.size === 0,
    safeTop: line.top - 12,
    safeBottom: line.bottom + 12,
    safeLeft: rect.left - 56,
    safeRight: rect.left + 4,
  }
}

function cancelHideInsertTarget(): void {
  clearTimeout(insertHideTimer)
  insertHideTimer = undefined
}

function scheduleHideInsertTarget(): void {
  cancelHideInsertTarget()
  insertHideTimer = setTimeout(() => {
    insertHideTimer = undefined
    if (!insertMenuOpen.value) insertTarget.value = null
  }, 320)
}

function onWindowPointerMove(event: PointerEvent): void {
  const target = insertTarget.value
  if (!target || insertMenuOpen.value) return
  const element = event.target instanceof Element ? event.target : null
  if (element?.closest('.doc-body, .block-insert-trigger, .block-insert-panel')) {
    cancelHideInsertTarget()
    return
  }
  const inLeftRail =
    event.clientX >= target.safeLeft &&
    event.clientX <= target.safeRight &&
    event.clientY >= target.safeTop &&
    event.clientY <= target.safeBottom
  if (inLeftRail) cancelHideInsertTarget()
  else scheduleHideInsertTarget()
}

function openInsertMenu(): void {
  if (!insertTarget.value) return
  insertMenuOpen.value = true
  void nextTick(() => insertMenuPanel.value?.focus())
}

function closeInsertMenu(): void {
  insertMenuOpen.value = false
  insertTarget.value = null
}

function chooseInsertCommand(item: BlockCommand): void {
  const current = editor.value
  const target = insertTarget.value
  if (!current || !target) return
  let position = target.start + 1
  if (!target.empty) {
    current.chain().focus().insertContentAt(target.end, { type: 'paragraph' }).run()
    position = target.end + 1
  }
  closeInsertMenu()
  current.chain().focus().setTextSelection(position).run()
  item.run(current, { from: position, to: position })
}

function onInsertMenuKeyDown(event: KeyboardEvent): void {
  if (event.key === 'Escape') {
    event.preventDefault()
    closeInsertMenu()
    editor.value?.commands.focus()
    return
  }
  if (insertMenuRef.value?.onKeyDown(event)) {
    event.preventDefault()
    event.stopPropagation()
  }
}

function onInsertMenuOutsidePointer(event: PointerEvent): void {
  const target = event.target instanceof Element ? event.target : null
  if (target?.closest('.block-insert-panel, .block-insert-trigger')) return
  closeInsertMenu()
}

function onInsertMenuEscape(event: KeyboardEvent): void {
  if (event.key !== 'Escape') return
  event.preventDefault()
  closeInsertMenu()
  editor.value?.commands.focus()
}

watch(insertMenuOpen, (open) => {
  if (open) {
    window.addEventListener('pointerdown', onInsertMenuOutsidePointer, true)
    window.addEventListener('keydown', onInsertMenuEscape, true)
  } else {
    window.removeEventListener('pointerdown', onInsertMenuOutsidePointer, true)
    window.removeEventListener('keydown', onInsertMenuEscape, true)
  }
})

watch(insertTarget, (target) => {
  window.removeEventListener('pointermove', onWindowPointerMove, true)
  if (target) window.addEventListener('pointermove', onWindowPointerMove, true)
})

interface CellClick {
  /** Outer position of the cell that was pressed. */
  targetCell: number
  /** Text position nearest to the press point, inside that cell. */
  pos: number
  x: number
  y: number
  moved: boolean
}
let cellClick: CellClick | null = null

/** Outer position of the table cell containing `pos`, if any. */
function cellPosAround(doc: PMNode, pos: number): number | null {
  if (pos < 0 || pos > doc.content.size) return null
  const $pos = doc.resolve(pos)
  for (let depth = $pos.depth; depth > 0; depth--) {
    const role = ($pos.node(depth).type.spec as { tableRole?: string }).tableRole
    if (role === 'cell' || role === 'header_cell') return $pos.before(depth)
  }
  return null
}

/**
 * Chrome puts the caret in the next cell when a click lands in the padding below a cell's
 * last line. Remember where the press happened and, for a simple click, move the caret back
 * into that cell at the nearest text position.
 */
const cellClickHandlers = {
  mousedown: (view: Editor['view'], event: Event) => {
    cellClick = null
    if (!view.editable) return false
    const e = event as MouseEvent
    if (e.button !== 0 || e.shiftKey || e.ctrlKey || e.metaKey || e.altKey) return false
    const target = e.target instanceof Element ? e.target : null
    if (!target || target.closest('.column-resize-handle')) return false
    const cell = target.closest('td, th')
    if (!(cell instanceof HTMLElement) || !view.dom.contains(cell)) return false
    const rect = cell.getBoundingClientRect()
    const pac = view.posAtCoords({
      left: Math.min(Math.max(e.clientX, rect.left + 1), rect.right - 1),
      top: Math.min(Math.max(e.clientY, rect.top + 1), rect.bottom - 2),
    })
    const targetCell = pac ? cellPosAround(view.state.doc, pac.pos) : null
    if (!pac || targetCell == null) return false
    cellClick = { targetCell, pos: pac.pos, x: e.clientX, y: e.clientY, moved: false }
    return false
  },
  mousemove: (_view: Editor['view'], event: Event) => {
    if (!cellClick || cellClick.moved) return false
    const e = event as MouseEvent
    if (Math.abs(e.clientX - cellClick.x) > 4 || Math.abs(e.clientY - cellClick.y) > 4) cellClick.moved = true
    return false
  },
  mouseup: (view: Editor['view'], event: Event) => {
    const pending = cellClick
    cellClick = null
    if (!pending || pending.moved || (event as MouseEvent).detail > 1) return false
    if (cellPosAround(view.state.doc, view.state.selection.head) === pending.targetCell) return false
    const $pos = view.state.doc.resolve(pending.pos)
    let selection = TextSelection.near($pos, -1)
    if (cellPosAround(view.state.doc, selection.from) !== pending.targetCell) selection = TextSelection.near($pos, 1)
    if (cellPosAround(view.state.doc, selection.from) !== pending.targetCell) return false
    view.dispatch(view.state.tr.setSelection(selection))
    return false
  },
}

/**
 * Shares the caret as a top-level block index plus a flattened character offset, which stays
 * stable across the small serialisation differences between clients. Only an editable, focused
 * editor broadcasts a cursor; read mode and blur clear it.
 */
let suppressCursor = false

/**
 * Converts a ProseMirror selection position to a top-level block index and an offset inside it.
 * The offset is measured on this editor's rendered DOM (not on the ProseMirror text), so empty
 * table cells and empty paragraphs get their own positions instead of sharing the previous
 * cell's end offset; see cursorPosition.ts.
 */
function cursorPositionAt(pos: number): { blockIndex: number; offset: number } | null {
  const current = editor.value
  if (!current) return null
  const root = current.view.dom
  let point: DomPoint
  try {
    point = current.view.domAtPos(pos)
  } catch {
    return null
  }
  let block: Node = point.node
  // A position between top-level blocks can resolve to the editor element itself.
  if (block === root) {
    const index = Math.min(Math.max(point.offset, 0), root.childNodes.length)
    if (index >= root.childNodes.length) {
      const last = root.lastElementChild
      if (!last) return null
      return { blockIndex: root.childNodes.length - 1, offset: flatSize(last) }
    }
    const target = root.childNodes[index]
    if (target.nodeType !== Node.ELEMENT_NODE) return null
    return { blockIndex: index, offset: 0 }
  }
  while (block.parentNode && block.parentNode !== root) block = block.parentNode
  if (block.parentNode !== root || block.nodeType !== Node.ELEMENT_NODE) return null
  const blockIndex = Array.prototype.indexOf.call(root.childNodes, block)
  if (blockIndex < 0) return null
  const offset = flatOffsetWithin(block as Element, point)
  if (offset == null) return null
  return { blockIndex, offset }
}

/**
 * The moving side of a selection, which is where the caret is drawn. For cell selections the
 * base anchor/head points at the first selected cell, so use the head cell instead.
 */
function selectionHead(selection: Selection): number {
  if (selection instanceof CellSelection) return selection.$headCell.pos
  return selection.head
}

/** The fixed side of a selection; together with the head it describes the highlighted range. */
function selectionAnchor(selection: Selection): number {
  if (selection instanceof CellSelection) return selection.$anchorCell.pos
  return selection.anchor
}

function emitCursor() {
  if (suppressCursor) return
  const current = editor.value
  if (!current || !props.editable || !current.view.hasFocus()) {
    emit('cursor', null)
    return
  }
  const { selection } = current.state
  // The editor's visible caret sits at the head, not at the lower bound `from`: dragging a
  // selection left-to-right must put the remote caret on the right, like the local one.
  const head = cursorPositionAt(selectionHead(selection))
  if (!head) {
    emit('cursor', null)
    return
  }
  const cursor: { blockIndex: number; offset: number; endBlockIndex?: number; endOffset?: number } = {
    blockIndex: head.blockIndex,
    offset: head.offset,
  }
  if (!selection.empty) {
    const anchor = cursorPositionAt(selectionAnchor(selection))
    if (anchor && (anchor.blockIndex !== head.blockIndex || anchor.offset !== head.offset)) {
      cursor.endBlockIndex = anchor.blockIndex
      cursor.endOffset = anchor.offset
    }
  }
  emit('cursor', cursor)
}

const editor = useEditor({
  content: props.content,
  editable: props.editable,
  extensions: [
    ...schemaExtensions,
    ...(collabOn() ? [CollabBridge] : []),
    CommentAnchors,
    HeadingFold,
    Placeholder.configure({
      placeholder: ({ node }) => (node.type.name === 'heading' ? '标题' : '输入 / 插入内容块'),
    }),
    SlashCommands.configure({ insertImage: chooseImage }),
    MentionCommands.configure({ spaceId: props.spaceId }),
  ],
  editorProps: {
    attributes: { class: 'doc-body', spellcheck: 'false' },
    handleDOMEvents: cellClickHandlers,
    handleClick: (_view, _pos, event) => {
      const eventTarget = event.target
      const target = eventTarget instanceof Element ? eventTarget : eventTarget instanceof Node ? eventTarget.parentElement : null
      if (!target) return false
      const mention = target.closest<HTMLElement>('[data-mention-id]')
      if (mention) {
        const id = Number(mention.getAttribute('data-mention-id'))
        if (Number.isInteger(id) && id > 0) {
          const rect = mention.getBoundingClientRect()
          emit('mentionClick', {
            id,
            name: mention.getAttribute('data-mention-name') || (mention.textContent ?? '').replace(/^@/, ''),
            rect: { top: rect.top, bottom: rect.bottom, left: rect.left, right: rect.right },
          })
        }
        return false
      }
      const marker = target.closest<HTMLElement>('[data-comment-id]')
      if (marker) {
        imageAction.value = null
        const commentId = Number(marker.dataset.commentId)
        if (Number.isFinite(commentId)) emit('commentClick', commentId)
        return false
      }
      const image = target.closest('img')
      if (image && props.commentable && _view.dom.contains(image)) {
        showImageAction(_view, image, event.clientX, event.clientY)
        return false
      }
      imageAction.value = null
      return false
    },
    handlePaste: (_view, event) => {
      const files = Array.from(event.clipboardData?.files ?? [])
      if (!files.some((f) => IMAGE_TYPES.includes(f.type)) || !editor.value) return false
      insertFiles(editor.value, files)
      return true
    },
    handleDrop: (view, event, _slice, moved) => {
      const files = Array.from(event.dataTransfer?.files ?? [])
      if (moved || !files.some((f) => IMAGE_TYPES.includes(f.type)) || !editor.value) return false
      const pos = view.posAtCoords({ left: event.clientX, top: event.clientY })?.pos
      insertFiles(editor.value, files, pos)
      return true
    },
  },
  onUpdate: ({ editor }) => {
    emit('update', editor.getHTML())
    markMyMentions()
    emitCursor()
  },
  onSelectionUpdate: () => emitCursor(),
  onFocus: () => emitCursor(),
  onBlur: () => emit('cursor', null),
  onCreate: ({ editor }) => {
    editor.view.dispatch(editor.state.tr.setMeta(commentAnchorsKey, props.commentAnchors ?? []))
    markMyMentions()
    observeMentions(editor.view.dom)
  },
})

/**
 * The mention the reader was brought to from a notification. It keeps its highlight for as
 * long as this page stays open, so the passage can still be found after scrolling away.
 */
let pinnedMention: { userId: number; occurrence: number } | null = null

/**
 * Emphasises the signed-in user's own @mentions and keeps the notification target pinned.
 * The classes are applied to the live DOM only; getHTML() serialises the stored attributes,
 * so every reader still saves identical content.
 */
function markMyMentions() {
  const current = editor.value
  if (!current) return
  const me = props.currentUserId
  const seen = new Map<number, number>()
  current.view.dom.querySelectorAll<HTMLElement>('span[data-mention-id]').forEach((el) => {
    const id = Number(el.getAttribute('data-mention-id'))
    const occurrence = seen.get(id) ?? 0
    seen.set(id, occurrence + 1)
    el.classList.toggle('mention-me', me != null && id === me)
    el.classList.toggle('mention-pinned',
      pinnedMention != null && pinnedMention.userId === id && pinnedMention.occurrence === occurrence)
  })
}

/**
 * Tiptap may redraw a node (remote sync, structural edits) and drop the classes above.
 * Re-apply them after any DOM change; attribute changes are not observed, so toggling the
 * classes cannot loop.
 */
let mentionObserver: MutationObserver | undefined
let mentionFrame = 0

function scheduleMarkMyMentions() {
  if (mentionFrame) return
  mentionFrame = requestAnimationFrame(() => {
    mentionFrame = 0
    markMyMentions()
  })
}

function observeMentions(dom: HTMLElement | undefined = editor.value?.view.dom) {
  if (!dom) return
  mentionObserver?.disconnect()
  mentionObserver = new MutationObserver(scheduleMarkMyMentions)
  mentionObserver.observe(dom, { childList: true, subtree: true, characterData: true })
}

watch(() => props.currentUserId, markMyMentions)

const tableMenuOptions = computed(() => ({
  placement: 'top' as const,
  offset: 8,
  scrollTarget: editor.value?.view.dom.closest<HTMLElement>('.page-scroll') ?? window,
}))

/** The `.tableWrapper` DOM node of the table containing the selection, if any. */
function tableDom(): HTMLElement | null {
  const current = editor.value
  if (!current) return null
  const { state, view } = current
  const { $from } = state.selection
  let tablePos: number | null = null
  for (let depth = $from.depth; depth > 0; depth--) {
    const role = ($from.node(depth).type.spec as { tableRole?: string }).tableRole
    if (role === 'table') {
      tablePos = $from.before(depth)
      break
    }
  }
  if (tablePos == null && ($from.nodeAfter?.type.spec as { tableRole?: string } | undefined)?.tableRole === 'table') {
    tablePos = $from.pos
  }
  if (tablePos == null) return null
  const dom = view.nodeDOM(tablePos)
  return dom instanceof HTMLElement ? dom : null
}

/**
 * Anchor the table toolbar to the whole table (its wrapper), not to the current cell or
 * selection, so it stays put above the table while the caret moves between cells.
 */
function tableVirtualElement() {
  const dom = tableDom()
  if (!dom) return null
  return {
    getBoundingClientRect: () => dom.getBoundingClientRect(),
    getClientRects: () => [dom.getBoundingClientRect()],
  }
}

watch(() => props.editable, (value) => {
  editor.value?.setEditable(value)
  if (!value) emit('cursor', null)
  else emitCursor()
})
watch(() => props.commentAnchors, (anchors) => {
  if (editor.value) editor.value.view.dispatch(editor.value.state.tr.setMeta(commentAnchorsKey, anchors ?? []))
}, { deep: true })

// Content is replaced from outside only when another version is loaded (restore, reload, live sync).
watch(() => props.content, (html) => {
  if (editor.value && html !== editor.value.getHTML()) {
    // The replacement resets the selection; do not broadcast that as a caret move.
    suppressCursor = true
    try {
      editor.value.commands.setContent(html, { emitUpdate: false })
      editor.value.view.dispatch(editor.value.state.tr.setMeta(headingFoldKey, { reset: true }).setMeta('addToHistory', false))
      markMyMentions()
    } finally {
      queueMicrotask(() => { suppressCursor = false })
    }
  }
})

onBeforeUnmount(() => {
  clearTimeout(insertHideTimer)
  window.removeEventListener('pointermove', onWindowPointerMove, true)
  window.removeEventListener('pointerdown', onInsertMenuOutsidePointer, true)
  window.removeEventListener('keydown', onInsertMenuEscape, true)
  clearTimeout(collabSendTimer)
  clearTimeout(collabSnapshotTimer)
  mentionObserver?.disconnect()
  if (mentionFrame) cancelAnimationFrame(mentionFrame)
  editor.value?.destroy()
})

function setLink() {
  if (!editor.value) return
  const previous = editor.value.getAttributes('link').href as string | undefined
  const url = window.prompt('链接地址', previous ?? 'https://')
  if (url === null) return
  if (url.trim() === '') editor.value.chain().focus().extendMarkRange('link').unsetLink().run()
  else editor.value.chain().focus().extendMarkRange('link').setLink({ href: url.trim() }).run()
}

function focusEnd() {
  editor.value?.commands.focus('end')
}

function setCellBg(color: string | null) {
  editor.value?.chain().focus().setCellAttribute('backgroundColor', color).run()
}

function setCellAlign(align: string) {
  editor.value?.chain().focus().setCellAttribute('textAlign', align).run()
}

function commentSelection() {
  if (!editor.value) return
  const { from, to, empty } = editor.value.state.selection
  if (empty) return
  const quote = editor.value.state.doc.textBetween(from, to, '\n', '\n')
  if (!quote.trim()) return
  emit('commentSelection', { start: from, end: to, quote })
}

function focusAnchor(anchor: TextAnchor) {
  if (!editor.value) return
  if (anchor.scope === 'image') {
    const resolution = resolveImageAnchor(editor.value.state.doc, anchor)
    if (!resolution) return
    const node = editor.value.view.nodeDOM(resolution.start)
    if (node instanceof Element) node.scrollIntoView({ behavior: 'smooth', block: 'center' })
    try {
      editor.value.view.dispatch(editor.value.state.tr.setSelection(
        NodeSelection.create(editor.value.state.doc, resolution.start),
      ))
    } catch {
      // The image may have been removed between resolution and selection.
    }
    return
  }
  const range = resolveAnchor(editor.value.state.doc, anchor)
  if (!range) return
  editor.value.view.dispatch(editor.value.state.tr.setSelection(TextSelection.create(editor.value.state.doc, range.start, range.end)))
  editor.value.commands.focus()
}

function anchorTop(anchor: TextAnchor): number | null {
  if (!editor.value) return null
  if (anchor.scope === 'image') {
    const resolution = resolveImageAnchor(editor.value.state.doc, anchor)
    if (!resolution) return null
    const node = editor.value.view.nodeDOM(resolution.start)
    return node instanceof Element
      ? node.getBoundingClientRect().top
      : editor.value.view.coordsAtPos(resolution.start).top
  }
  const range = resolveAnchor(editor.value.state.doc, anchor)
  if (!range) return null
  return editor.value.view.coordsAtPos(range.start).top
}

/** Expands folded sections that contain {@code pos}, so a jump target becomes visible. */
function openFoldsContaining(pos: number) {
  const current = editor.value
  if (!current) return
  const foldState = headingFoldKey.getState(current.state)
  if (!foldState || !foldState.collapsed.size) return
  const headings = collectHeadings(current.state.doc)
  const open: number[] = []
  headings.forEach((heading, at) => {
    if (foldState.collapsed.has(heading.pos) && pos > heading.pos && pos < sectionEnd(current.state.doc, headings, at)) {
      open.push(heading.pos)
    }
  })
  if (open.length) {
    current.view.dispatch(current.state.tr.setMeta(headingFoldKey, { open }).setMeta('addToHistory', false))
  }
}

/** Expands folded ancestors so a heading picked from the TOC becomes visible. */
function revealHeading(index: number) {
  const current = editor.value
  if (!current) return
  const headings = collectHeadings(current.state.doc)
  const target = headings[index]
  if (!target) return
  openFoldsContaining(target.pos)
}

/**
 * Scrolls to the recipient's Nth mention and flashes it. Used when a mention notification
 * is clicked; falls back to the last mention when the passage was edited or removed.
 */
function revealMention(userId: number, occurrence: number): boolean {
  const current = editor.value
  if (!current) return false
  const nodes = Array.from(current.view.dom.querySelectorAll<HTMLElement>(`span[data-mention-id="${userId}"]`))
  if (!nodes.length) return false
  const at = Math.max(0, Math.min(occurrence, nodes.length - 1))
  const target = nodes[at]
  pinnedMention = { userId, occurrence: at }
  markMyMentions()
  try {
    openFoldsContaining(current.view.posAtDOM(target, 0))
  } catch {
    // The DOM node may not be known to the view during a transient render; scrolling still works.
  }
  requestAnimationFrame(() => {
    target.scrollIntoView({ behavior: 'smooth', block: 'center' })
    target.classList.remove('mention-flash')
    void target.offsetWidth
    target.classList.add('mention-flash')
    // The pulse is brief; the mention-pinned class keeps the target highlighted afterwards.
    window.setTimeout(() => target.classList.remove('mention-flash'), 2400)
  })
  return true
}

defineExpose({
  focusEnd,
  focusAnchor,
  anchorTop,
  revealHeading,
  revealMention,
  applyCollabPayload,
  collabVersionNow,
  collabHasPending,
  flushCollab,
})
</script>

<template>
  <div ref="editorRoot" class="block-editor"
       @pointermove="updateInsertTarget" @pointerleave="scheduleHideInsertTarget">
    <button v-if="editable && insertTarget" class="block-insert-trigger" type="button"
            :style="{ top: `${insertTarget.top}px`, left: `${insertTarget.left}px` }"
            title="插入内容块" aria-label="插入内容块" aria-haspopup="menu"
            :aria-expanded="insertMenuOpen" @pointerenter="cancelHideInsertTarget"
            @pointerleave="scheduleHideInsertTarget" @pointerdown.prevent.stop @click.stop="openInsertMenu">
      <AppIcon name="plus" :size="15" />
    </button>
    <div v-if="editable && insertTarget && insertMenuOpen" ref="insertMenuPanel"
         class="block-insert-panel" tabindex="-1"
         :style="{ top: `${insertTarget.menuTop}px`, left: `${insertTarget.menuLeft}px` }"
         @pointerdown.stop @keydown="onInsertMenuKeyDown">
      <SlashMenu ref="insertMenuRef" :items="insertCommands" :command="chooseInsertCommand" />
    </div>
    <BubbleMenu v-if="editor && editable" :editor="editor" class="bubble-menu"
                :should-show="({ editor: ed, state }) => !state.selection.empty && !(state.selection instanceof CellSelection) && !ed.isActive('image') && !ed.isActive('codeBlock')">
      <button :class="{ on: editor.isActive('heading', { level: 1 }) }" title="一级标题" @click="editor.chain().focus().toggleHeading({ level: 1 }).run()">H1</button>
      <button :class="{ on: editor.isActive('heading', { level: 2 }) }" title="二级标题" @click="editor.chain().focus().toggleHeading({ level: 2 }).run()">H2</button>
      <button :class="{ on: editor.isActive('heading', { level: 3 }) }" title="三级标题" @click="editor.chain().focus().toggleHeading({ level: 3 }).run()">H3</button>
      <span class="sep" />
      <button :class="{ on: editor.isActive('bold') }" title="加粗 Ctrl+B" @click="editor.chain().focus().toggleBold().run()"><b>B</b></button>
      <button :class="{ on: editor.isActive('italic') }" title="斜体 Ctrl+I" @click="editor.chain().focus().toggleItalic().run()"><i>I</i></button>
      <button :class="{ on: editor.isActive('underline') }" title="下划线 Ctrl+U" @click="editor.chain().focus().toggleUnderline().run()"><u>U</u></button>
      <button :class="{ on: editor.isActive('strike') }" title="删除线" @click="editor.chain().focus().toggleStrike().run()"><s>S</s></button>
      <button :class="{ on: editor.isActive('code') }" title="行内代码" @click="editor.chain().focus().toggleCode().run()">&lt;/&gt;</button>
      <button :class="{ on: editor.isActive('link') }" title="链接" @click="setLink"><AppIcon name="link" :size="15" /></button>
      <button class="bubble-comment" title="评论选中内容" @mousedown.prevent="commentSelection">
        <AppIcon name="comment" :size="15" />评论
      </button>
    </BubbleMenu>
    <BubbleMenu v-if="editor && !editable && commentable" :editor="editor" class="bubble-menu"
                :should-show="({ editor: ed, state }) => !state.selection.empty && !(state.selection instanceof CellSelection) && !ed.isActive('image') && !ed.isActive('codeBlock')">
      <button class="bubble-comment" title="评论选中内容" @mousedown.prevent="commentSelection">
        <AppIcon name="comment" :size="15" />评论
      </button>
    </BubbleMenu>

    <button v-if="imageAction" class="image-comment-trigger" type="button"
            :style="{ top: `${imageAction.top}px`, left: `${imageAction.left}px` }"
            @mousedown.prevent @click="startImageComment">
      <AppIcon name="comment" :size="14" />评论图片
    </button>

    <BubbleMenu v-if="editor && editable" :editor="editor" class="table-tools" plugin-key="tableTools"
                :should-show="({ editor: ed, state }) => ed.isActive('table') && (state.selection.empty || state.selection instanceof CellSelection)" :options="tableMenuOptions"
                :get-referenced-virtual-element="tableVirtualElement">
      <button @click="editor.chain().focus().addRowAfter().run()">＋行</button>
      <button @click="editor.chain().focus().addColumnAfter().run()">＋列</button>
      <button @click="editor.chain().focus().deleteRow().run()">－行</button>
      <button @click="editor.chain().focus().deleteColumn().run()">－列</button>
      <span class="sep"></span>
      <button title="合并选中单元格" @click="editor.chain().focus().mergeCells().run()">合并</button>
      <button title="拆分单元格" @click="editor.chain().focus().splitCell().run()">拆分</button>
      <span class="sep"></span>
      <button class="bg-dot" title="背景·黄" @click="setCellBg('#fff2cc')"></button>
      <button class="bg-dot" title="背景·绿" @click="setCellBg('#d9ead3')"></button>
      <button class="bg-dot" title="背景·蓝" @click="setCellBg('#cfe2f3')"></button>
      <button title="清除背景" @click="setCellBg(null)">⬜</button>
      <span class="sep"></span>
      <button title="左对齐" @click="setCellAlign('left')">⬅</button>
      <button title="居中" @click="setCellAlign('center')">⏺</button>
      <button title="右对齐" @click="setCellAlign('right')">➡</button>
      <span class="sep"></span>
      <button @click="editor.chain().focus().deleteTable().run()">删除表格</button>
    </BubbleMenu>

    <EditorContent :editor="editor" />
  </div>
</template>
