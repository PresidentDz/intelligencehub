import { Node } from '@tiptap/core'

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

  renderMarkdown: (node) => `@${node.attrs?.label ?? ''}`,
})
