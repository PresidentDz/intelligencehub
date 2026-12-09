<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { NodeViewContent, NodeViewWrapper } from '@tiptap/vue-3'
import type { Node as PMNode } from '@tiptap/pm/model'
import type { DecorationSource, EditorView } from '@tiptap/pm/view'
import type { DecorationWithType, Editor } from '@tiptap/core'
import type { Node as TiptapNode } from '@tiptap/core'
import AppIcon from './AppIcon.vue'
import { api } from '../api'
import { documentEditable } from '../board/boardEvents'
import type { DirectoryUser } from '../types'

const props = defineProps<{
  node: PMNode
  view: EditorView
  editor: Editor
  updateAttributes: (attributes: Record<string, any>) => void
  deleteNode: () => void
  getPos: () => number | undefined
  selected: boolean
  decorations: readonly DecorationWithType[]
  innerDecorations: DecorationSource
  HTMLAttributes: Record<string, unknown>
  extension: TiptapNode
}>()

type Panel = 'menu' | 'assignee' | 'date'

const panel = ref<Panel | null>(null)
const anchor = ref<DOMRect | null>(null)
const popover = ref<HTMLElement>()
const userInput = ref<HTMLInputElement>()
const timeMenu = ref<HTMLElement>()
const reminderMenu = ref<HTMLElement>()

const editable = computed(() => documentEditable.value)
const checked = computed(() => Boolean(props.node.attrs.checked))
const taskId = computed(() => String(props.node.attrs.taskId ?? '').trim())
const assigneeId = computed(() => {
  const value = Number(props.node.attrs.assigneeId)
  return Number.isInteger(value) && value > 0 ? value : null
})
const assigneeName = computed(() => String(props.node.attrs.assigneeName ?? '').trim())
const dueAt = computed(() => (typeof props.node.attrs.dueAt === 'string' ? props.node.attrs.dueAt : ''))
const reminder = computed(() => {
  const raw = props.node.attrs.reminder
  if (raw == null || raw === '') return null
  const value = Number(raw)
  return Number.isInteger(value) && value >= 0 ? value : null
})
const hasDetails = computed(() => Boolean(assigneeName.value || dueAt.value || reminder.value != null))
const checkboxLabel = computed(() => {
  const text = props.node.firstChild?.textContent.trim() || '空任务'
  return `${checked.value ? '取消完成' : '完成任务'}：${text}`
})
const reminderTitle = computed(() => (reminder.value == null ? '' : reminderText(reminder.value)))

const popoverStyle = computed(() => {
  const rect = anchor.value
  if (!rect) return {}
  const width = panel.value === 'menu' ? 208 : panel.value === 'assignee' ? 292 : 392
  const height = panel.value === 'menu' ? 190 : panel.value === 'assignee' ? 360 : 640
  const left = Math.max(8, Math.min(rect.left, window.innerWidth - width - 10))
  const top = Math.max(8, Math.min(rect.bottom + 6, window.innerHeight - height - 10))
  return { left: `${left}px`, top: `${top}px`, width: `${width}px` }
})

function toggleChecked(event: Event): void {
  if (!editable.value) return
  props.updateAttributes({ checked: (event.target as HTMLInputElement).checked })
}

function parseDue(value: string): Date | null {
  if (!value) return null
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? null : date
}

const dueDate = computed(() => parseDue(dueAt.value))
const dueHasTime = computed(() => props.node.attrs.dueHasTime !== false)
const dueLabel = computed(() => (dueDate.value ? formatDue(dueDate.value, dueHasTime.value) : ''))
const overdue = computed(() => !checked.value && dueDate.value != null && dueDate.value.getTime() < Date.now())

const weekdayNames = ['日', '一', '二', '三', '四', '五', '六']

function startOfDay(date: Date): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate())
}

function startOfWeek(date: Date): Date {
  const start = startOfDay(date)
  start.setDate(start.getDate() - ((start.getDay() + 6) % 7))
  return start
}

function pad(value: number): string {
  return String(value).padStart(2, '0')
}

/** Feishu uses relative day names for nearby deadlines and a calendar date further out. */
function formatDue(date: Date, withTime: boolean): string {
  const now = new Date()
  const days = Math.round((startOfDay(date).getTime() - startOfDay(now).getTime()) / 86_400_000)
  const time = withTime ? ` ${pad(date.getHours())}:${pad(date.getMinutes())}` : ''
  if (days === -1) return `昨天${time}`
  if (days === 0) return `今天${time}`
  if (days === 1) return `明天${time}`
  if (days === 2) return `后天${time}`
  const weeks = Math.round(
    (startOfWeek(date).getTime() - startOfWeek(now).getTime()) / (7 * 86_400_000),
  )
  if (weeks === 0) return `周${weekdayNames[date.getDay()]}${time}`
  if (weeks === 1) return `下周${weekdayNames[date.getDay()]}${time}`
  if (date.getFullYear() === now.getFullYear()) {
    return `${date.getMonth() + 1}月${date.getDate()}日${time}`
  }
  return `${date.getFullYear()}年${date.getMonth() + 1}月${date.getDate()}日${time}`
}

function reminderText(minutes: number): string {
  if (minutes === 0) return '准时提醒'
  if (minutes % 1440 === 0) return `提前${minutes / 1440}天提醒`
  if (minutes % 60 === 0) return `提前${minutes / 60}小时提醒`
  return `提前${minutes}分钟提醒`
}

function dateInputValue(date: Date): string {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

function timeInputValue(date: Date): string {
  return `${pad(date.getHours())}:${pad(date.getMinutes())}`
}

function defaultDueDate(): Date {
  const date = new Date()
  date.setHours(18, 0, 0, 0)
  if (date.getTime() < Date.now()) date.setDate(date.getDate() + 1)
  return date
}

const draftDate = ref('')
const draftTime = ref('18:00')
const dueTimeEnabled = ref(true)
const draftReminder = ref(30)
const calendarView = ref(new Date(new Date().getFullYear(), new Date().getMonth(), 1))
const calendarMode = ref<'days' | 'years'>('days')
const yearPage = ref(Math.floor(new Date().getFullYear() / 20) * 20)
const openDateSelect = ref<'time' | 'reminder' | null>(null)

function syncDateDraft(): void {
  const date = dueDate.value ?? defaultDueDate()
  draftDate.value = dateInputValue(date)
  draftTime.value = timeInputValue(date)
  dueTimeEnabled.value = dueAt.value ? dueHasTime.value : true
  draftReminder.value = reminder.value ?? 30
  calendarView.value = new Date(date.getFullYear(), date.getMonth(), 1)
  calendarMode.value = 'days'
  yearPage.value = Math.floor(date.getFullYear() / 20) * 20
  openDateSelect.value = null
}

function draftDay(): Date | null {
  const parts = draftDate.value.split('-').map(Number)
  if (parts.length !== 3 || parts.some((part) => !Number.isFinite(part))) return null
  const date = new Date(parts[0], parts[1] - 1, parts[2])
  return Number.isNaN(date.getTime()) ? null : date
}

function commitDue(day = draftDay()): void {
  if (!day) return
  const clock = draftTime.value.split(':').map(Number)
  const hours = dueTimeEnabled.value && Number.isFinite(clock[0]) ? clock[0] : 9
  const minutes = dueTimeEnabled.value && Number.isFinite(clock[1]) ? clock[1] : 0
  const date = new Date(day.getFullYear(), day.getMonth(), day.getDate(), hours, minutes, 0, 0)
  props.updateAttributes({ dueAt: date.toISOString(), dueHasTime: dueTimeEnabled.value })
}

const calendarDays = computed(() => {
  const year = calendarView.value.getFullYear()
  const month = calendarView.value.getMonth()
  const first = new Date(year, month, 1)
  const start = new Date(year, month, 1 - first.getDay())
  return Array.from({ length: 42 }, (_, index) =>
    new Date(start.getFullYear(), start.getMonth(), start.getDate() + index),
  )
})

const calendarTitle = computed(
  () => `${calendarView.value.getFullYear()}年 ${calendarView.value.getMonth() + 1}月`,
)
const yearPageTitle = computed(() => `${yearPage.value} - ${yearPage.value + 19}`)
const yearOptions = computed(() =>
  Array.from({ length: 20 }, (_, index) => yearPage.value + index),
)

const timeOptions = computed(() => {
  const options = Array.from({ length: 48 }, (_, index) => `${pad(Math.floor(index / 2))}:${index % 2 ? '30' : '00'}`)
  if (!options.includes(draftTime.value)) options.push(draftTime.value)
  return options.sort()
})

function sameDay(left: Date, right: Date): boolean {
  return left.getFullYear() === right.getFullYear() && left.getMonth() === right.getMonth()
    && left.getDate() === right.getDate()
}

function isSelectedDay(day: Date): boolean {
  const selected = draftDay()
  return selected != null && sameDay(day, selected)
}

function chooseDay(day: Date): void {
  draftDate.value = dateInputValue(day)
  calendarView.value = new Date(day.getFullYear(), day.getMonth(), 1)
  commitDue(day)
  openDateSelect.value = null
}

function shiftCalendarMonth(offset: number): void {
  calendarView.value = new Date(
    calendarView.value.getFullYear(),
    calendarView.value.getMonth() + offset,
    1,
  )
}

function openYearPicker(): void {
  yearPage.value = Math.floor(calendarView.value.getFullYear() / 20) * 20
  calendarMode.value = 'years'
  openDateSelect.value = null
}

function shiftYearPage(offset: number): void {
  yearPage.value += offset * 20
}

function chooseYear(year: number): void {
  calendarView.value = new Date(year, calendarView.value.getMonth(), 1)
  calendarMode.value = 'days'
}

function toggleDueTime(event: Event): void {
  dueTimeEnabled.value = (event.target as HTMLInputElement).checked
  openDateSelect.value = null
  commitDue()
}

function chooseTime(value: string): void {
  draftTime.value = value
  openDateSelect.value = null
  commitDue()
}

function toggleReminder(event: Event): void {
  const enabled = (event.target as HTMLInputElement).checked
  openDateSelect.value = null
  if (!enabled) {
    props.updateAttributes({ reminder: null })
    return
  }
  commitDue()
  props.updateAttributes({ reminder: draftReminder.value })
}

function toggleDateSelect(select: 'time' | 'reminder'): void {
  const opening = openDateSelect.value !== select
  openDateSelect.value = opening ? select : null
  if (!opening) return
  void nextTick(() => {
    const menu = select === 'time' ? timeMenu.value : reminderMenu.value
    const active = menu?.querySelector<HTMLElement>('.active')
    if (!menu || !active) return
    menu.scrollTop = Math.max(0, active.offsetTop - menu.clientHeight / 2 + active.offsetHeight / 2)
  })
}

function closeDateSelect(event: MouseEvent): void {
  const target = event.target
  if (target instanceof Element && target.closest('.task-select')) return
  openDateSelect.value = null
}

function clearDue(): void {
  props.updateAttributes({ dueAt: null, dueHasTime: true, reminder: null })
  draftReminder.value = 30
  closePanel()
}

const users = ref<DirectoryUser[]>([])
const userQuery = ref('')
const usersLoading = ref(false)
let usersTimer: ReturnType<typeof setTimeout> | undefined

async function loadUsers(): Promise<void> {
  usersLoading.value = true
  try {
    const data = await api.get<{ users: DirectoryUser[] }>(
      `/auth/users?q=${encodeURIComponent(userQuery.value.trim())}`,
    )
    users.value = data.users
  } catch {
    users.value = []
  } finally {
    usersLoading.value = false
  }
}

function queueUserSearch(): void {
  clearTimeout(usersTimer)
  usersTimer = setTimeout(() => void loadUsers(), 160)
}

function chooseAssignee(user: DirectoryUser): void {
  props.updateAttributes({ assigneeId: user.id, assigneeName: user.name })
  closePanel()
}

function clearAssignee(): void {
  props.updateAttributes({ assigneeId: null, assigneeName: '' })
  closePanel()
}

const reminderOptions = computed(() => {
  const options: { value: number | null; label: string }[] = [
    { value: 0, label: '事件发生时' },
    { value: 5, label: '提前 5 分钟' },
    { value: 15, label: '提前 15 分钟' },
    { value: 30, label: '提前 30 分钟' },
    { value: 60, label: '提前 1 小时' },
    { value: 120, label: '提前 2 小时' },
    { value: 1440, label: '提前 1 天' },
    { value: 2880, label: '提前 2 天' },
    { value: 10080, label: '提前 1 周' },
  ]
  if (reminder.value != null && !options.some((option) => option.value === reminder.value)) {
    options.push({ value: reminder.value, label: reminderText(reminder.value) })
  }
  return options
})

const reminderLabel = computed(() => {
  if (reminder.value == null) return '事件发生时'
  return reminderOptions.value.find((option) => option.value === reminder.value)?.label
    ?? reminderText(reminder.value)
})

function chooseReminder(value: number | null): void {
  if (value == null) return
  draftReminder.value = value
  commitDue()
  props.updateAttributes({ reminder: value })
  openDateSelect.value = null
}

function openPanel(next: Panel, event: MouseEvent): void {
  if (!editable.value) return
  const target = event.currentTarget
  if (target instanceof HTMLElement) anchor.value = target.getBoundingClientRect()
  panel.value = next
  if (next === 'assignee') {
    userQuery.value = ''
    void loadUsers()
    void nextTick(() => userInput.value?.focus())
  }
  if (next === 'date') syncDateDraft()
}

function closePanel(): void {
  panel.value = null
}

function onDocumentPointerDown(event: PointerEvent): void {
  const target = event.target
  if (!(target instanceof Node)) return
  if (popover.value?.contains(target)) return
  if (target instanceof Element && target.closest('.task-meta-trigger')) return
  closePanel()
}

function onViewportChange(event: Event): void {
  const target = event.target
  if (target instanceof Node && popover.value?.contains(target)) return
  closePanel()
}

watch(panel, (value) => {
  if (value) {
    document.addEventListener('pointerdown', onDocumentPointerDown, true)
    window.addEventListener('scroll', onViewportChange, true)
    window.addEventListener('resize', onViewportChange)
  } else {
    document.removeEventListener('pointerdown', onDocumentPointerDown, true)
    window.removeEventListener('scroll', onViewportChange, true)
    window.removeEventListener('resize', onViewportChange)
  }
})

watch(editable, (value) => {
  if (!value) closePanel()
})

onBeforeUnmount(() => {
  clearTimeout(usersTimer)
  document.removeEventListener('pointerdown', onDocumentPointerDown, true)
  window.removeEventListener('scroll', onViewportChange, true)
  window.removeEventListener('resize', onViewportChange)
})
</script>

<template>
  <NodeViewWrapper
    as="li"
    class="task-item"
    data-type="taskItem"
    :data-checked="checked ? 'true' : 'false'"
    :data-task-id="taskId || undefined"
    :data-assignee-id="assigneeId ?? undefined"
    :data-assignee-name="assigneeName || undefined"
    :data-due-at="dueAt || undefined"
    :data-due-has-time="dueHasTime ? undefined : 'false'"
    :data-reminder="reminder ?? undefined"
  >
    <label class="task-item-check" contenteditable="false">
      <input
        type="checkbox"
        :checked="checked"
        :disabled="!editable"
        :aria-label="checkboxLabel"
        @mousedown.prevent
        @change="toggleChecked"
      />
    </label>

    <div class="task-item-body">
      <NodeViewContent as="div" class="task-item-content" />

      <div
        v-if="editable || hasDetails"
        class="task-item-meta"
        :class="{ 'has-details': hasDetails }"
        contenteditable="false"
      >
        <button
          v-if="assigneeName"
          type="button"
          class="task-chip task-chip-assignee task-meta-trigger"
          :disabled="!editable"
          :aria-label="`负责人：${assigneeName}`"
          @mousedown.prevent
          @click.stop="openPanel('assignee', $event)"
        >
          <span class="task-assignee-avatar">{{ assigneeName.slice(0, 1) }}</span>
          <span class="task-chip-text">@{{ assigneeName }}</span>
        </button>

        <button
          v-if="dueAt"
          type="button"
          class="task-chip task-chip-date task-meta-trigger"
          :class="{ 'is-overdue': overdue }"
          :disabled="!editable"
          :aria-label="`截止日期：${dueLabel}`"
          @mousedown.prevent
          @click.stop="openPanel('date', $event)"
        >
          <AppIcon name="calendar" :size="13" />
          <span class="task-chip-text">{{ dueLabel }}</span>
        </button>

        <button
          v-if="reminder != null"
          type="button"
          class="task-chip task-chip-reminder task-meta-trigger"
          :disabled="!editable"
          :title="reminderTitle"
          :aria-label="reminderTitle"
          @mousedown.prevent
          @click.stop="openPanel('date', $event)"
        >
          <AppIcon name="bell" :size="13" />
        </button>

        <button
          v-if="editable"
          type="button"
          class="task-meta-add task-meta-trigger"
          aria-label="设置负责人、截止日期或提醒"
          title="任务详情"
          @mousedown.prevent
          @click.stop="openPanel('menu', $event)"
        >
          <AppIcon name="plus" :size="14" />
        </button>
      </div>
    </div>

    <Teleport to="body">
      <div
        v-if="panel"
        ref="popover"
        class="task-popover"
        :class="`task-popover--${panel}`"
        :style="popoverStyle"
        contenteditable="false"
        @pointerdown.stop
        @mousedown.stop
        @keydown.esc.stop="closePanel"
      >
        <template v-if="panel === 'menu'">
          <div class="task-popover-head">
            <strong>任务详情</strong>
          </div>
          <div class="task-detail-menu">
            <button type="button" @click="openPanel('assignee', $event)">
              <AppIcon name="user" :size="15" />
              <span>{{ assigneeName ? '更换负责人' : '添加负责人' }}</span>
            </button>
            <button type="button" @click="openPanel('date', $event)">
              <AppIcon name="calendar" :size="15" />
              <span>{{ dueAt ? '修改截止日期' : '添加截止日期' }}</span>
            </button>
            <button type="button" @click="openPanel('date', $event)">
              <AppIcon name="bell" :size="15" />
              <span>{{ reminder != null ? '修改提醒' : '添加提醒' }}</span>
            </button>
            <button v-if="dueAt" type="button" class="danger" @click="clearDue">
              <AppIcon name="trash" :size="15" />
              <span>清除截止日期</span>
            </button>
          </div>
        </template>

        <template v-else-if="panel === 'assignee'">
          <div class="task-popover-head">
            <strong>负责人</strong>
            <button type="button" class="task-popover-close" aria-label="关闭" @click="closePanel">×</button>
          </div>
          <label class="task-user-search">
            <AppIcon name="search" :size="14" />
            <input
              ref="userInput"
              v-model="userQuery"
              type="search"
              placeholder="搜索成员"
              @input="queueUserSearch"
            />
          </label>
          <div class="task-user-list">
            <button
              v-for="user in users"
              :key="user.id"
              type="button"
              class="task-user-row"
              :class="{ active: assigneeId === user.id }"
              @click="chooseAssignee(user)"
            >
              <span class="task-user-avatar">{{ user.name.slice(0, 1) }}</span>
              <span class="task-user-name">{{ user.name }}</span>
              <span v-if="user.department" class="task-user-dept">{{ user.department }}</span>
              <span v-if="assigneeId === user.id" class="task-user-check">✓</span>
            </button>
            <div v-if="usersLoading" class="task-popover-empty">加载中…</div>
            <div v-else-if="!users.length" class="task-popover-empty">没有匹配的成员</div>
          </div>
          <button v-if="assigneeId" type="button" class="task-popover-clear" @click="clearAssignee">
            移除负责人
          </button>
        </template>

        <template v-else-if="panel === 'date'">
          <div class="task-date-panel" @click="closeDateSelect">
            <template v-if="calendarMode === 'days'">
              <div class="task-cal-head">
                <button type="button" class="task-cal-title" @click.stop="openYearPicker">
                  <span>{{ calendarTitle }}</span>
                  <svg viewBox="0 0 16 16" aria-hidden="true">
                    <path d="m4.5 6.25 3.5 3.5 3.5-3.5" />
                  </svg>
                </button>
                <div class="task-cal-nav">
                  <button type="button" aria-label="上个月" @click.stop="shiftCalendarMonth(-1)">
                    <svg viewBox="0 0 16 16" aria-hidden="true"><path d="m9.5 4-4 4 4 4" /></svg>
                  </button>
                  <button type="button" aria-label="下个月" @click.stop="shiftCalendarMonth(1)">
                    <svg viewBox="0 0 16 16" aria-hidden="true"><path d="m6.5 4 4 4-4 4" /></svg>
                  </button>
                </div>
              </div>
              <div class="task-cal-week">
                <span v-for="name in weekdayNames" :key="name">{{ name }}</span>
              </div>
              <div class="task-cal-grid">
                <button
                  v-for="day in calendarDays"
                  :key="day.toISOString()"
                  type="button"
                  class="task-cal-day"
                  :class="{
                    'is-outside': day.getMonth() !== calendarView.getMonth(),
                    'is-today': sameDay(day, new Date()),
                    'is-selected': isSelectedDay(day),
                  }"
                  @click.stop="chooseDay(day)"
                >
                  {{ day.getDate() }}
                </button>
              </div>
            </template>

            <template v-else>
              <div class="task-cal-head">
                <span class="task-cal-range">{{ yearPageTitle }}</span>
                <div class="task-cal-nav">
                  <button type="button" aria-label="前20年" @click.stop="shiftYearPage(-1)">
                    <svg viewBox="0 0 16 16" aria-hidden="true"><path d="m9 4-4 4 4 4M12.5 4l-4 4 4 4" /></svg>
                  </button>
                  <button type="button" aria-label="后20年" @click.stop="shiftYearPage(1)">
                    <svg viewBox="0 0 16 16" aria-hidden="true"><path d="m7 4 4 4-4 4M3.5 4l4 4-4 4" /></svg>
                  </button>
                </div>
              </div>
              <div class="task-year-grid">
                <button
                  v-for="year in yearOptions"
                  :key="year"
                  type="button"
                  :class="{ 'is-selected': year === calendarView.getFullYear() }"
                  @click.stop="chooseYear(year)"
                >
                  {{ year }}
                </button>
              </div>
            </template>

            <div class="task-date-footer">
              <div class="task-date-group">
                <label class="task-date-toggle">
                  <input type="checkbox" :checked="dueTimeEnabled" @change="toggleDueTime" />
                  <span>设置时间</span>
                </label>
                <div v-if="dueTimeEnabled" class="task-select" :class="{ open: openDateSelect === 'time' }">
                  <button
                    type="button"
                    class="task-select-trigger"
                    aria-label="设置时间"
                    @click.stop="toggleDateSelect('time')"
                  >
                    <span>{{ draftTime }}</span>
                    <svg viewBox="0 0 16 16" aria-hidden="true"><path d="m4.5 6.25 3.5 3.5 3.5-3.5" /></svg>
                  </button>
                  <div v-if="openDateSelect === 'time'" ref="timeMenu" class="task-select-menu" @click.stop>
                    <button
                      v-for="option in timeOptions"
                      :key="option"
                      type="button"
                      :class="{ active: option === draftTime }"
                      @click="chooseTime(option)"
                    >
                      <span>{{ option }}</span>
                      <svg v-if="option === draftTime" viewBox="0 0 16 16" aria-hidden="true">
                        <path d="m3.5 8 3 3 6-6" />
                      </svg>
                    </button>
                  </div>
                </div>
              </div>

              <div class="task-date-group">
                <label class="task-date-toggle">
                  <input
                    type="checkbox"
                    :checked="reminder != null"
                    @change="toggleReminder"
                  />
                  <span>提醒</span>
                </label>
                <div v-if="reminder != null" class="task-select" :class="{ open: openDateSelect === 'reminder' }">
                  <button
                    type="button"
                    class="task-select-trigger"
                    aria-label="提醒时间"
                    @click.stop="toggleDateSelect('reminder')"
                  >
                    <span>{{ reminderLabel }}</span>
                    <svg viewBox="0 0 16 16" aria-hidden="true"><path d="m4.5 6.25 3.5 3.5 3.5-3.5" /></svg>
                  </button>
                  <div v-if="openDateSelect === 'reminder'" ref="reminderMenu" class="task-select-menu" @click.stop>
                    <button
                      v-for="option in reminderOptions"
                      :key="String(option.value)"
                      type="button"
                      :class="{ active: reminder === option.value }"
                      @click="chooseReminder(option.value)"
                    >
                      <span>{{ option.label }}</span>
                      <svg v-if="reminder === option.value" viewBox="0 0 16 16" aria-hidden="true">
                        <path d="m3.5 8 3 3 6-6" />
                      </svg>
                    </button>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </template>
      </div>
    </Teleport>
  </NodeViewWrapper>
</template>
