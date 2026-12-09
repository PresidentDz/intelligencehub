import { mergeAttributes } from '@tiptap/core'
import { TaskItem as BaseTaskItem } from '@tiptap/extension-list'
import { VueNodeViewRenderer } from '@tiptap/vue-3'
import TaskItemView from '../components/TaskItemView.vue'

function positiveId(value: string | null): number | null {
  if (value == null) return null
  const id = Number(value)
  return Number.isInteger(id) && id > 0 ? id : null
}

function dueValue(value: string | null): string | null {
  if (!value) return null
  return Number.isNaN(Date.parse(value)) ? null : value
}

function reminderValue(value: string | null): number | null {
  if (value == null || value === '') return null
  const minutes = Number(value)
  return Number.isInteger(minutes) && minutes >= 0 ? minutes : null
}

/**
 * Feishu-style checklist item. The task itself stays a normal editable list item; assignee,
 * deadline and reminder live on the item so they survive reloads and collaboration steps.
 */
export const TaskItem = BaseTaskItem.extend({
  addAttributes() {
    return {
      ...this.parent?.(),
      taskId: {
        default: null,
        keepOnSplit: false,
        parseHTML: (element) => {
          const value = element.getAttribute('data-task-id')?.trim()
          return value ? value.slice(0, 64) : null
        },
        renderHTML: (attributes) =>
          attributes.taskId ? { 'data-task-id': String(attributes.taskId) } : {},
      },
      assigneeId: {
        default: null,
        keepOnSplit: false,
        parseHTML: (element) => positiveId(element.getAttribute('data-assignee-id')),
        renderHTML: (attributes) =>
          attributes.assigneeId == null ? {} : { 'data-assignee-id': String(attributes.assigneeId) },
      },
      assigneeName: {
        default: '',
        keepOnSplit: false,
        parseHTML: (element) => element.getAttribute('data-assignee-name') || '',
        renderHTML: (attributes) =>
          attributes.assigneeName ? { 'data-assignee-name': String(attributes.assigneeName) } : {},
      },
      dueAt: {
        default: null,
        keepOnSplit: false,
        parseHTML: (element) => dueValue(element.getAttribute('data-due-at')),
        renderHTML: (attributes) =>
          attributes.dueAt ? { 'data-due-at': String(attributes.dueAt) } : {},
      },
      dueHasTime: {
        default: true,
        keepOnSplit: false,
        parseHTML: (element) => element.getAttribute('data-due-has-time') !== 'false',
        renderHTML: (attributes) =>
          attributes.dueHasTime === false ? { 'data-due-has-time': 'false' } : {},
      },
      reminder: {
        default: null,
        keepOnSplit: false,
        parseHTML: (element) => reminderValue(element.getAttribute('data-reminder')),
        renderHTML: (attributes) =>
          attributes.reminder == null ? {} : { 'data-reminder': String(attributes.reminder) },
      },
    }
  },

  parseHTML() {
    return [{
      tag: `li[data-type="${this.name}"]`,
      priority: 51,
      contentElement: (element) =>
        element.querySelector<HTMLElement>(':scope > div[data-task-content]')
        ?? element.querySelector<HTMLElement>('div')
        ?? element,
    }]
  },

  renderHTML({ node, HTMLAttributes }) {
    return [
      'li',
      mergeAttributes(this.options.HTMLAttributes, HTMLAttributes, {
        'data-type': this.name,
        'data-checked': String(Boolean(node.attrs.checked)),
      }),
      [
        'label',
        ['input', { type: 'checkbox', checked: node.attrs.checked ? 'checked' : null }],
        ['span'],
      ],
      ['div', { 'data-task-content': 'true' }, 0],
    ]
  },

  addNodeView() {
    return VueNodeViewRenderer(TaskItemView)
  },
})
