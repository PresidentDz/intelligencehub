import { Node } from '@tiptap/core'

/** Text is emitted as inline HTML so Markdown export/import can restore the mention target. */
function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

/**
 * Inline @mention. The id is stored alongside the label so a mention still points at the
 * right person, and pasted/exported HTML can be recognised when it comes back.
 */
export const MentionNode = Node.create({
  name: 'mention',
  group: 'inline',
  inline: true,
  atom: true,
  selectable: false,

  addAttributes() {
    return {
      id: {
        default: null,
        parseHTML: (element) => {
          const id = Number(element.getAttribute('data-mention-id'))
          return Number.isInteger(id) && id > 0 ? id : null
        },
        renderHTML: (attributes) => (attributes.id == null ? {} : { 'data-mention-id': String(attributes.id) }),
      },
      label: {
        default: '',
        parseHTML: (element) => element.getAttribute('data-mention-name') || (element.textContent ?? '').replace(/^@/, ''),
        renderHTML: (attributes) => (attributes.label ? { 'data-mention-name': String(attributes.label) } : {}),
      },
    }
  },

  parseHTML() {
    return [{ tag: 'span[data-mention-id]' }]
  },

  renderHTML({ node, HTMLAttributes }) {
    return ['span', HTMLAttributes, `@${node.attrs.label}`]
  },

  renderText({ node }) {
    return `@${node.attrs.label}`
  },

  // Plain "@name" cannot be mapped back to a person when the file is imported or synced.
  // Inline HTML survives Markdown round-trips through our parser and stays readable in
  // editors that render raw HTML.
  renderMarkdown: (node) => {
    const id = node.attrs?.id
    const label = String(node.attrs?.label ?? '')
    if (id == null || !label) return `@${label}`
    return `<span data-mention-id="${escapeHtml(String(id))}" data-mention-name="${escapeHtml(label)}">@${escapeHtml(label)}</span>`
  },
})
