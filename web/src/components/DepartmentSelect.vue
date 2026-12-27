<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { api, errorMessage } from '../api'
import { departmentOptionForEnter, filterEnabledDepartments, moveDepartmentOption } from '../departmentRules'
import type { Department } from '../types'
import AppIcon from './AppIcon.vue'

const props = withDefaults(defineProps<{
  modelValue: number | null
  selectedName?: string
  searchText?: string
  inputId?: string
  ariaLabel?: string
  disabled?: boolean
}>(), {
  selectedName: '',
  searchText: '',
  inputId: undefined,
  ariaLabel: '部门',
  disabled: false,
})

const emit = defineEmits<{
  'update:modelValue': [value: number | null]
  'update:selectedName': [value: string]
  'update:searchText': [value: string]
}>()

const root = ref<HTMLElement | null>(null)
const input = ref<HTMLInputElement | null>(null)
const open = ref(false)
const loading = ref(false)
const error = ref('')
const options = ref<Department[]>([])
const activeIndex = ref(-1)
let sequence = 0
let debounce: ReturnType<typeof setTimeout> | undefined

const resolvedSelectedName = computed(() => {
  if (props.modelValue == null) return ''
  return props.selectedName || options.value.find((item) => item.id === props.modelValue)?.name
    || `部门 #${props.modelValue}`
})

function cancelDebounce() {
  if (!debounce) return
  clearTimeout(debounce)
  debounce = undefined
}

async function load(query = props.searchText) {
  const current = ++sequence
  loading.value = true
  error.value = ''
  try {
    const result = await api.get<{ departments: Department[] }>(
      `/admin/departments?active=true&q=${encodeURIComponent(query.trim())}`,
    )
    if (current !== sequence) return
    options.value = filterEnabledDepartments(result.departments, query)
    activeIndex.value = -1
  } catch (cause) {
    if (current !== sequence) return
    options.value = []
    activeIndex.value = -1
    error.value = errorMessage(cause)
  } finally {
    if (current === sequence) loading.value = false
  }
}

function openMenu() {
  if (props.disabled || open.value) return
  open.value = true
  void load()
}

function onFocus() {
  openMenu()
}

function onInput(event: Event) {
  const value = (event.target as HTMLInputElement).value
  sequence += 1
  loading.value = true
  error.value = ''
  options.value = []
  emit('update:searchText', value)
  open.value = true
  activeIndex.value = -1
  cancelDebounce()
  debounce = setTimeout(() => {
    debounce = undefined
    void load(value)
  }, 150)
}

function select(item: Department) {
  cancelDebounce()
  sequence += 1
  loading.value = false
  emit('update:modelValue', item.id)
  emit('update:selectedName', item.name)
  emit('update:searchText', '')
  open.value = false
  activeIndex.value = -1
}

function clearSelection() {
  cancelDebounce()
  sequence += 1
  loading.value = false
  emit('update:modelValue', null)
  emit('update:selectedName', '')
  emit('update:searchText', '')
  open.value = false
  activeIndex.value = -1
  input.value?.focus()
}

function clearSearch() {
  cancelDebounce()
  emit('update:searchText', '')
  activeIndex.value = -1
  input.value?.focus()
  open.value = true
  void load('')
}

function onKeydown(event: KeyboardEvent) {
  if (event.key === 'ArrowDown') {
    event.preventDefault()
    if (!open.value) {
      open.value = true
      void load()
    }
    activeIndex.value = moveDepartmentOption(
      activeIndex.value, 1, loading.value ? 0 : options.value.length)
  } else if (event.key === 'ArrowUp') {
    event.preventDefault()
    if (!open.value) {
      open.value = true
      void load()
    }
    activeIndex.value = moveDepartmentOption(
      activeIndex.value, -1, loading.value ? 0 : options.value.length)
  } else if (event.key === 'Enter') {
    event.preventDefault()
    const index = departmentOptionForEnter(
      activeIndex.value, loading.value ? 0 : options.value.length)
    if (open.value && index >= 0) {
      select(options.value[index])
    }
  } else if (event.key === 'Escape') {
    if (open.value) event.stopPropagation()
    cancelDebounce()
    sequence += 1
    loading.value = false
    open.value = false
    activeIndex.value = -1
    emit('update:searchText', '')
  }
}

function onDocumentPointerDown(event: PointerEvent) {
  if (open.value && root.value && !root.value.contains(event.target as Node)) {
    cancelDebounce()
    sequence += 1
    loading.value = false
    open.value = false
  }
}

onMounted(() => document.addEventListener('pointerdown', onDocumentPointerDown))
onBeforeUnmount(() => {
  document.removeEventListener('pointerdown', onDocumentPointerDown)
  cancelDebounce()
})
</script>

<template>
  <div ref="root" class="department-select">
    <div class="department-control" :class="{ open, disabled }" @click="openMenu">
      <span v-if="modelValue != null" class="department-selected">
        <strong>{{ resolvedSelectedName }}</strong>
        <button v-if="!disabled" type="button" class="department-clear" aria-label="清除部门" @click.stop="clearSelection">
          清除
        </button>
      </span>
      <input
        :id="inputId"
        ref="input"
        :value="searchText"
        :disabled="disabled"
        role="combobox"
        aria-autocomplete="list"
        :aria-label="ariaLabel"
        :aria-expanded="open"
        aria-haspopup="listbox"
        :aria-controls="inputId ? `${inputId}-options` : undefined"
        :aria-activedescendant="activeIndex >= 0 && inputId ? `${inputId}-option-${activeIndex}` : undefined"
        :placeholder="modelValue == null ? '搜索启用部门' : '搜索并替换部门'"
        autocomplete="off"
        @focus="onFocus"
        @input="onInput"
        @keydown="onKeydown"
      />
      <button
        v-if="searchText && !disabled"
        type="button"
        class="department-query-clear"
        aria-label="清空搜索"
        @click.stop="clearSearch"
      >
        <AppIcon name="close" :size="14" />
      </button>
    </div>
    <div v-if="open" class="department-menu">
      <p v-if="loading" class="department-message">正在加载…</p>
      <div v-else-if="error" class="department-message department-error" role="alert">
        <span>加载失败：{{ error }}</span>
        <button type="button" class="link-btn" @click.stop="load()">重试</button>
      </div>
      <p v-else-if="!options.length" class="department-message">未找到匹配的启用部门</p>
      <ul v-else :id="inputId ? `${inputId}-options` : undefined" role="listbox" class="department-options">
        <li
          v-for="(item, index) in options"
          :id="inputId ? `${inputId}-option-${index}` : undefined"
          :key="item.id"
          role="option"
          :aria-selected="item.id === modelValue"
          :class="{ active: index === activeIndex, selected: item.id === modelValue }"
          @mouseenter="activeIndex = index"
          @mousedown.prevent
          @click="select(item)"
        >
          <span>{{ item.name }}</span>
          <small>{{ item.memberCount }} 名成员</small>
        </li>
      </ul>
    </div>
  </div>
</template>

<style scoped>
.department-select { position: relative; }
.department-control {
  display: flex;
  align-items: center;
  gap: 6px;
  min-height: 36px;
  padding: 3px 8px;
  border: 1px solid var(--line);
  border-radius: 7px;
  background: var(--surface, #fff);
}
.department-control:focus-within { border-color: var(--primary); box-shadow: 0 0 0 2px rgba(51, 112, 255, .12); }
.department-control.disabled { opacity: .65; }
.department-selected { display: inline-flex; align-items: center; gap: 6px; flex: none; max-width: 55%; padding: 2px 4px 2px 8px; border-radius: 5px; color: var(--primary); background: var(--primary-soft); }
.department-selected strong { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-weight: 500; }
.department-clear, .department-query-clear { border: 0; padding: 0 3px; color: inherit; background: transparent; cursor: pointer; font: inherit; }
.department-clear { font-size: 12px; }
.department-control input { min-width: 70px; flex: 1; height: 28px; padding: 0; border: 0; outline: 0; background: transparent; color: var(--text); }
.department-query-clear { display: inline-grid; width: 24px; height: 24px; place-items: center; color: var(--text-3); }
.department-menu { position: absolute; z-index: 20; top: calc(100% + 4px); width: 100%; max-height: 260px; overflow: auto; padding: 5px; border: 1px solid var(--line); border-radius: 8px; background: var(--surface, #fff); box-shadow: 0 8px 24px rgba(31, 35, 41, .16); }
.department-message { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin: 0; padding: 9px 10px; color: var(--text-3); font-size: 13px; }
.department-error { color: var(--danger); }
.department-options { margin: 0; padding: 0; list-style: none; }
.department-options li { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 8px 10px; border-radius: 6px; cursor: pointer; }
.department-options li.active { background: var(--primary-soft); }
.department-options li.selected { color: var(--primary); font-weight: 500; }
.department-options small { color: var(--text-3); }
</style>
