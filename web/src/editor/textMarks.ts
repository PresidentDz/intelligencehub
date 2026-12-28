import { Mark, mergeAttributes } from '@tiptap/core'
import {
  normalizeTextColor,
  normalizeTextHighlight,
  textColorCss,
  textHighlightCss,
} from './textPalette'

/**
 * Feishu-style text colour mark. The stored form is a symbolic
 * `<span data-text-color="red">` as the canonical stored form. A fixed-palette
 * inline style is emitted only as a copy/export fallback; the server sanitizer
 * strips it while keeping the validated data attribute, and editor.css renders
 * from the attribute, so persistence never depends on arbitrary inline CSS.
 */
export const TextColor = Mark.create({
  name: 'textColor',
  excludes: 'textColor',

  addAttributes() {
    return {
      value: {
        default: null,
        parseHTML: (element: HTMLElement) => normalizeTextColor(element.getAttribute('data-text-color')),
        renderHTML: (attributes: Record<string, unknown>) => {
          const value = normalizeTextColor(attributes.value)
          const css = textColorCss(value)
          return value ? { 'data-text-color': value, ...(css ? { style: `color: ${css}` } : {}) } : {}
        },
      },
    }
  },

  parseHTML() {
    return [{ tag: 'span[data-text-color]' }]
  },

  renderHTML({ HTMLAttributes }) {
    return ['span', mergeAttributes(HTMLAttributes), 0]
  },
})

/** Text background highlight, independent from TextColor (own mark + own undo step). */
export const TextHighlight = Mark.create({
  name: 'textHighlight',
  excludes: 'textHighlight',

  addAttributes() {
    return {
      value: {
        default: null,
        parseHTML: (element: HTMLElement) => normalizeTextHighlight(element.getAttribute('data-text-highlight')),
        renderHTML: (attributes: Record<string, unknown>) => {
          const value = normalizeTextHighlight(attributes.value)
          const css = textHighlightCss(value)
          return value
            ? {
                'data-text-highlight': value,
                ...(css ? { style: `background-color: ${css}; border-radius: 2px` } : {}),
              }
            : {}
        },
      },
    }
  },

  parseHTML() {
    return [{ tag: 'span[data-text-highlight]' }]
  },

  renderHTML({ HTMLAttributes }) {
    return ['span', mergeAttributes(HTMLAttributes), 0]
  },
})
