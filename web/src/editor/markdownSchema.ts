import type { AnyExtension } from '@tiptap/core'

/**
 * Markdown import accepts H1-H6 and clamps headings above H3 after parsing.
 *
 * The editor schema disables StarterKit's built-in heading/paragraph nodes in favour of
 * IndentHeading / IndentParagraph. Only the dedicated `heading` extension is widened here:
 * re-configuring StarterKit's heading option would re-enable its duplicate default Heading.
 */
export function markdownParseExtensions(extensions: AnyExtension[]): AnyExtension[] {
  return extensions.map((extension) =>
    extension.name === 'heading' ? extension.configure({ levels: [1, 2, 3, 4, 5, 6] }) : extension,
  )
}
