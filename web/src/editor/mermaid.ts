import CodeBlock, { type CodeBlockOptions } from '@tiptap/extension-code-block'
import type { Node as ProseMirrorNode } from '@tiptap/pm/model'
import { TextSelection } from '@tiptap/pm/state'
import type { ViewMutationRecord } from '@tiptap/pm/view'

/**
 * Draws ```mermaid fences as diagrams.
 *
 * The fence stays a regular code block, so the stored HTML, the server-side sanitizer and
 * the Markdown import/export are all untouched; only the browser turns the source into a
 * picture. The server safelist has no SVG tags, so a rendered diagram is never sent back.
 */

type MermaidApi = typeof import('mermaid').default

let mermaidApi: Promise<MermaidApi> | null = null

/** Mermaid is loaded on demand, so pages without a diagram never download the bundle. */
function loadMermaid(): Promise<MermaidApi> {
  mermaidApi ??= import('mermaid').then(({ default: mermaid }) => {
    mermaid.initialize({
      startOnLoad: false,
      securityLevel: 'strict',
      suppressErrorRendering: true,
      theme: 'default',
      fontFamily: 'inherit',
    })
    return mermaid
  })
  return mermaidApi
}

let diagramSeq = 0

function failureText(error: unknown): string {
  const raw = error instanceof Error ? error.message : String(error)
  const line = raw.split('\n').map((part) => part.trim()).find(Boolean) ?? 'Unknown error'
  return line.length > 160 ? `${line.slice(0, 160)}…` : line
}

const CODE_LANGUAGES = [
  { value: '', label: '纯文本' },
  { value: 'javascript', label: 'JavaScript' },
  { value: 'typescript', label: 'TypeScript' },
  { value: 'python', label: 'Python' },
  { value: 'java', label: 'Java' },
  { value: 'go', label: 'Go' },
  { value: 'rust', label: 'Rust' },
  { value: 'c', label: 'C' },
  { value: 'cpp', label: 'C++' },
  { value: 'csharp', label: 'C#' },
  { value: 'php', label: 'PHP' },
  { value: 'ruby', label: 'Ruby' },
  { value: 'kotlin', label: 'Kotlin' },
  { value: 'swift', label: 'Swift' },
  { value: 'html', label: 'HTML' },
  { value: 'css', label: 'CSS' },
  { value: 'json', label: 'JSON' },
  { value: 'yaml', label: 'YAML' },
  { value: 'xml', label: 'XML' },
  { value: 'sql', label: 'SQL' },
  { value: 'bash', label: 'Shell' },
  { value: 'markdown', label: 'Markdown' },
  { value: 'mermaid', label: 'Mermaid' },
]

const COPY_ICON = `<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.25" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="2.75" y="5.25" width="8" height="8" rx="1.25"/><path d="M5.75 5.25V3.5c0-.69.56-1.25 1.25-1.25h5c.69 0 1.25.56 1.25 1.25v5c0 .69-.56 1.25-1.25 1.25h-1.75"/></svg>`
const COPIED_ICON = `<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m3.25 8.5 3.1 3.1 6.4-7.2"/></svg>`
const FOLD_ICON = `<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 11.4 4.2 5.2h7.6z" fill="currentColor"/></svg>`

export const MermaidCodeBlock = CodeBlock.extend({
  addOptions() {
    const options = this.parent?.() as CodeBlockOptions
    return {
      ...options,
      // Blank lines are common in code; pressing Enter three times must not eject the
      // caret from the block. Arrow keys and clicking outside remain available exits.
      exitOnTripleEnter: false,
    }
  },

  addAttributes() {
    return {
      ...this.parent?.(),
      title: {
        default: '代码块',
        parseHTML: (element: HTMLElement) =>
          element.getAttribute('data-code-title')?.trim() || '代码块',
        renderHTML: (attributes: Record<string, unknown>) => {
          const title = String(attributes.title ?? '').trim()
          return title && title !== '代码块' ? { 'data-code-title': title } : {}
        },
      },
      collapsed: {
        default: false,
        parseHTML: (element: HTMLElement) => element.classList.contains('kb-code-collapsed'),
        renderHTML: (attributes: Record<string, unknown>) =>
          attributes.collapsed ? { class: 'kb-code-collapsed' } : {},
      },
    }
  },

  addNodeView() {
    return ({ node, view, getPos }) => {
      const language = String(node.attrs.language ?? '')
      const isDiagram = language.toLowerCase() === 'mermaid'
      const pre = document.createElement('pre')
      const code = document.createElement('code')
      if (language) code.classList.add(`language-${language}`)
      pre.appendChild(code)

      const dom = document.createElement('div')
      dom.className = isDiagram ? 'kb-code-block kb-mermaid-block' : 'kb-code-block'
      const header = document.createElement('div')
      header.className = 'kb-code-header'
      header.contentEditable = 'false'
      const titleInput = document.createElement('input')
      titleInput.type = 'text'
      titleInput.className = 'kb-code-title'
      titleInput.placeholder = '代码块'
      titleInput.maxLength = 80
      titleInput.value = String(node.attrs.title ?? '代码块')
      titleInput.readOnly = !view.editable
      titleInput.setAttribute('aria-label', '代码块标题')
      const meta = document.createElement('div')
      meta.className = 'kb-code-meta'
      const languageSelect = document.createElement('select')
      languageSelect.className = 'kb-code-language'
      languageSelect.setAttribute('aria-label', '代码块内容类型')
      languageSelect.disabled = !view.editable
      for (const option of CODE_LANGUAGES) {
        languageSelect.add(new Option(option.label, option.value))
      }
      if (language && !CODE_LANGUAGES.some((option) => option.value === language)) {
        languageSelect.add(new Option(language, language))
      }
      languageSelect.value = language
      const foldButton = document.createElement('button')
      foldButton.type = 'button'
      foldButton.className = 'kb-code-fold'
      foldButton.contentEditable = 'false'
      foldButton.innerHTML = FOLD_ICON
      const copyButton = document.createElement('button')
      copyButton.type = 'button'
      copyButton.className = 'kb-code-copy'
      copyButton.contentEditable = 'false'
      copyButton.innerHTML = `${COPY_ICON}<span class="kb-code-copy-label">复制</span>`
      copyButton.title = '复制'
      copyButton.setAttribute('aria-label', '复制代码')
      const divider = document.createElement('span')
      divider.className = 'kb-code-divider'
      meta.append(languageSelect, divider, copyButton)
      header.append(foldButton, titleInput, meta)
      dom.append(header)

      let preview: HTMLElement | null = null
      let source = node.textContent
      let currentNode = node
      let collapsed = Boolean(node.attrs.collapsed)
      let timer: number | undefined
      let titleTimer: number | undefined
      let copyTimer: number | undefined
      let lineTotal = 0
      let token = 0
      const measureCanvas = document.createElement('canvas')
      const uiFont = getComputedStyle(document.body).fontFamily

      if (isDiagram) {
        preview = document.createElement('div')
        preview.className = 'kb-mermaid-preview'
        preview.contentEditable = 'false'
        dom.append(preview)

        preview.addEventListener('click', () => {
          if (!view.editable) return
          if (dom.dataset.sourceVisible === 'true') {
            delete dom.dataset.sourceVisible
            return
          }
          dom.dataset.sourceVisible = 'true'
          const position = getPos()
          if (typeof position === 'number') {
            const cursor = Math.min(position + 1, view.state.doc.content.size)
            view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, cursor)))
            view.focus()
          }
        })
      }
      const body = document.createElement('div')
      body.className = 'kb-code-body'
      const gutter = document.createElement('div')
      gutter.className = 'kb-code-gutter'
      gutter.contentEditable = 'false'
      body.append(gutter, pre)
      dom.append(body)

      function titleOf(current: ProseMirrorNode): string {
        return String(current.attrs.title ?? '').trim() || '代码块'
      }

      function textWidth(text: string, size: number, weight: number): number | null {
        const context = measureCanvas.getContext('2d')
        if (!context) return null
        context.font = `${weight} ${size}px ${uiFont}`
        return Math.ceil(context.measureText(text).width)
      }

      function fitTitle() {
        const width = textWidth(titleInput.value || '代码块', 14, 500)
        if (width != null) titleInput.style.width = `${Math.max(48, width + 12)}px`
      }

      function applyState() {
        dom.classList.toggle('is-collapsed', collapsed)
        const total = (currentNode.textContent.match(/\n/g)?.length ?? 0) + 1
        if (total !== lineTotal) {
          lineTotal = total
          const fragment = document.createDocumentFragment()
          for (let line = 1; line <= total; line++) {
            const number = document.createElement('span')
            number.textContent = String(line)
            fragment.append(number)
          }
          gutter.replaceChildren(fragment)
        }
        if (document.activeElement !== titleInput) {
          titleInput.value = titleOf(currentNode)
          fitTitle()
        }
        foldButton.classList.toggle('is-collapsed', collapsed)
        foldButton.title = collapsed ? '展开代码块' : '折叠代码块'
        foldButton.setAttribute('aria-label', foldButton.title)
        foldButton.setAttribute('aria-expanded', String(!collapsed))
      }

      function updateAttrs(attributes: Record<string, unknown>): void {
        const position = getPos()
        if (!view.editable || typeof position !== 'number') return
        const active = view.state.doc.nodeAt(position)
        if (!active || active.type.name !== 'codeBlock') return
        view.dispatch(view.state.tr.setNodeMarkup(position, undefined, {
          ...active.attrs,
          ...attributes,
        }))
      }

      function commitTitle() {
        window.clearTimeout(titleTimer)
        titleTimer = undefined
        const title = titleInput.value.trim() || '代码块'
        titleInput.value = title
        fitTitle()
        if (title === titleOf(currentNode)) return
        updateAttrs({ title })
      }

      function scheduleTitleCommit() {
        window.clearTimeout(titleTimer)
        titleTimer = window.setTimeout(commitTitle, 300)
      }

      function toggleCollapsed(event: MouseEvent) {
        event.preventDefault()
        event.stopPropagation()
        const next = !collapsed
        if (!view.editable) {
          collapsed = next
          applyState()
          return
        }
        const position = getPos()
        if (typeof position !== 'number') return
        const active = view.state.doc.nodeAt(position)
        if (!active || active.type.name !== 'codeBlock') return
        const end = position + active.nodeSize
        const selection = view.state.selection
        const selectionInside = selection.from < end && selection.to > position
        const transaction = view.state.tr.setNodeMarkup(position, undefined, {
          ...active.attrs,
          collapsed: next,
        })
        if (next && selectionInside) {
          transaction.setSelection(TextSelection.near(transaction.doc.resolve(end), 1))
        }
        view.dispatch(transaction)
        if (next && selectionInside) view.dom.blur()
      }

      function fitLanguage() {
        const label = languageSelect.selectedOptions[0]?.textContent ?? ''
        const width = textWidth(label, 13, 400)
        if (width != null) languageSelect.style.width = `${width + 38}px`
      }

      async function copyCode(event: MouseEvent) {
        event.preventDefault()
        event.stopPropagation()
        const text = currentNode.textContent
        try {
          await navigator.clipboard.writeText(text)
        } catch {
          const area = document.createElement('textarea')
          area.value = text
          area.style.position = 'fixed'
          area.style.opacity = '0'
          document.body.appendChild(area)
          area.select()
          document.execCommand('copy')
          area.remove()
        }
        copyButton.innerHTML = `${COPIED_ICON}<span class="kb-code-copy-label">已复制</span>`
        copyButton.title = '已复制'
        copyButton.classList.add('is-copied')
        window.clearTimeout(copyTimer)
        copyTimer = window.setTimeout(() => {
          copyButton.innerHTML = `${COPY_ICON}<span class="kb-code-copy-label">复制</span>`
          copyButton.title = '复制'
          copyButton.classList.remove('is-copied')
        }, 1600)
      }

      titleInput.addEventListener('input', () => {
        fitTitle()
        scheduleTitleCommit()
      })
      titleInput.addEventListener('blur', commitTitle)
      titleInput.addEventListener('keydown', (event) => {
        event.stopPropagation()
        if (event.key === 'Enter') {
          event.preventDefault()
          commitTitle()
          titleInput.blur()
        } else if (event.key === 'Escape') {
          window.clearTimeout(titleTimer)
          titleInput.value = titleOf(currentNode)
          titleInput.blur()
        }
      })
      languageSelect.addEventListener('change', () => {
        window.clearTimeout(titleTimer)
        updateAttrs({ title: titleInput.value.trim() || '代码块', language: languageSelect.value || null })
        fitLanguage()
      })
      foldButton.addEventListener('click', toggleCollapsed)
      copyButton.addEventListener('click', copyCode)
      fitTitle()
      fitLanguage()
      applyState()

      async function draw(current: number) {
        if (!preview) return
        try {
          const mermaid = await loadMermaid()
          const { svg } = await mermaid.render(`kb-mermaid-${++diagramSeq}`, source)
          if (current !== token) return
          preview.innerHTML = svg
          preview.removeAttribute('data-error')
          delete dom.dataset.error
        } catch (error) {
          if (current !== token) return
          preview.replaceChildren()
          preview.dataset.error = failureText(error)
          dom.dataset.error = 'true'
        }
      }

      function schedule() {
        window.clearTimeout(timer)
        const current = ++token
        timer = window.setTimeout(() => void draw(current), 200)
      }

      if (isDiagram) schedule()

      return {
        dom,
        contentDOM: code,
        update(updated: ProseMirrorNode) {
          if (updated.type.name !== 'codeBlock') return false
          const nextLanguage = String(updated.attrs.language ?? '')
          if (nextLanguage.toLowerCase() !== language.toLowerCase()) return false
          currentNode = updated
          collapsed = Boolean(updated.attrs.collapsed)
          applyState()
          const nextSource = updated.textContent
          if (nextSource !== source) {
            source = nextSource
            schedule()
          }
          return true
        },
        stopEvent(event: Event) {
          const target = event.target as Node
          if (header.contains(target)) return true
          if (gutter.contains(target)) return true
          return preview ? !code.contains(target) : false
        },
        ignoreMutation(mutation: ViewMutationRecord) {
          if (mutation.type === 'selection') return false
          const target = mutation.target
          if (header.contains(target)) return true
          if (gutter.contains(target)) return true
          if (preview?.contains(target)) return true
          return target === dom && mutation.type === 'attributes'
        },
        destroy() {
          window.clearTimeout(timer)
          window.clearTimeout(titleTimer)
          window.clearTimeout(copyTimer)
          token++
        },
      }
    }
  },
})
