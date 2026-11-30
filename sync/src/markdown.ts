import { JSDOM } from 'jsdom'
import type { ParsedMarkdown as ParsedMarkdownType } from '../../web/src/transfer/markdown'

/**
 * The frontend Markdown converter uses Tiptap's HTML serializer, which expects a DOM.
 * Give Node a minimal jsdom window before importing it. Keep this module as the single
 * entry point for all Markdown conversion so the sync engine never imports the browser
 * modules directly.
 */
const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'https://kb.invalid/' })
const window = dom.window as unknown as Record<string, unknown> & { document: Document }
globalThis.window = window as unknown as Window & typeof globalThis
globalThis.document = window.document
globalThis.Node = window.Node as typeof Node
globalThis.Element = window.Element as typeof Element
globalThis.HTMLElement = window.HTMLElement as typeof HTMLElement
globalThis.DOMParser = window.DOMParser as typeof DOMParser
globalThis.location = window.location as Location

const core = await import('../../web/src/transfer/markdown')

export const parseMarkdown = core.parseMarkdown
export const docToHtml = core.docToHtml
export const htmlToDoc = core.htmlToDoc
export const pageToMarkdown = core.pageToMarkdown
export type ParsedMarkdown = ParsedMarkdownType
