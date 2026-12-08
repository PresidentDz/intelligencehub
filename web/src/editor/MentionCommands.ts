import { Extension, VueRenderer, type Editor } from '@tiptap/vue-3'
import Suggestion, { findSuggestionMatch } from '@tiptap/suggestion'
import { PluginKey } from '@tiptap/pm/state'
import { api } from '../api'
import type { DirectoryUser } from '../types'
import MentionMenu from './MentionMenu.vue'

const mentionPluginKey = new PluginKey('mentions')

export interface MentionOptions {
  /** When set, the picker only suggests people who can open this space. */
  spaceKey?: string
}

/** Typing "@" opens the member directory and inserts an inline mention. */
export const MentionCommands = Extension.create<MentionOptions>({
  name: 'mentionCommands',

  addOptions() {
    return { spaceKey: undefined }
  },

  addProseMirrorPlugins() {
    const spaceKey = this.options.spaceKey
    return [
      Suggestion<DirectoryUser, DirectoryUser>({
        editor: this.editor,
        pluginKey: mentionPluginKey,
        char: '@',
        allowSpaces: false,
        // "@" should also work directly after Chinese text, where there is no space.
        allowedPrefixes: null,
        debounce: 180,
        allow: ({ editor }) => editor.isEditable && !editor.isActive('codeBlock'),
        findSuggestionMatch: (config) => {
          const match = findSuggestionMatch(config)
          if (!match) return null
          // Do not treat the "@" in an email address as a mention trigger. Only the same
          // text block matters, so a mention at the start of a paragraph stays usable.
          const $at = config.$position.doc.resolve(match.range.from)
          if ($at.parentOffset > 0) {
            const before = $at.parent.textBetween($at.parentOffset - 1, $at.parentOffset)
            if (/[A-Za-z0-9._%+-]/.test(before)) return null
          }
          return match
        },
        items: async ({ query }) => {
          try {
            const scope = spaceKey == null ? '' : `&spaceKey=${encodeURIComponent(spaceKey)}`
            const { users } = await api.get<{ users: DirectoryUser[] }>(`/auth/users?q=${encodeURIComponent(query.trim())}${scope}`)
            return users
          } catch {
            return []
          }
        },
        command: ({ editor, range, props }) => {
          editor.chain().focus().insertContentAt(range, [
            { type: 'mention', attrs: { id: props.id, label: props.name } },
            { type: 'text', text: ' ' },
          ]).run()
        },
        render: () => {
          let component: VueRenderer | null = null
          let unmount: (() => void) | undefined
          return {
            onStart: (props) => {
              component = new VueRenderer(MentionMenu, { props, editor: props.editor as Editor })
              if (component.element) unmount = props.mount(component.element as HTMLElement)
            },
            onUpdate: (props) => component?.updateProps(props),
            onKeyDown: ({ event }) => (event.key === 'Escape' ? false : component?.ref?.onKeyDown(event) ?? false),
            onExit: () => {
              unmount?.()
              component?.destroy()
              component = null
            },
          }
        },
      }),
    ]
  },
})
