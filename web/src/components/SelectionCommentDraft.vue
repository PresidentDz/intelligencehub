<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { api, errorMessage } from '../api'
import { anchorScope } from '../commentAnchors'
import {
  commentDraftKey,
  readCommentDraft,
  removeCommentDraft,
  writeCommentDraft,
} from '../commentDrafts'
import { useAuth } from '../stores/auth'
import type { DirectoryUser, TextAnchor } from '../types'
import { toast } from '../utils'
import MentionTextarea from './MentionTextarea.vue'
import AppIcon from './AppIcon.vue'
import CommentImageButton from './CommentImageButton.vue'
import CommentImageEditor from './CommentImageEditor.vue'

const props = defineProps<{
  pageId: number
  pageKey: string
  anchor: TextAnchor
  active: boolean
  autoFocus?: boolean
}>()
const emit = defineEmits<{
  created: [anchor: TextAnchor]
  removed: [anchor: TextAnchor]
  stateChange: [anchor: TextAnchor, empty: boolean]
  activate: []
  selectAnchor: [anchor: TextAnchor]
}>()

const auth = useAuth()
const key = commentDraftKey(props.pageId, props.anchor)
const stored = readCommentDraft(props.pageId, props.anchor)
const body = ref(stored?.body ?? '')
const mentions = ref<DirectoryUser[]>(stored?.mentions ?? [])
const images = ref<string[]>(stored?.images ?? [])
const imagesUploading = ref(false)
const busy = ref(false)
const textarea = ref<InstanceType<typeof MentionTextarea>>()
const mentionUsers = ref<DirectoryUser[]>([])
const mentionQuery = ref('')
const mentionStart = ref(-1)
const mentionEnd = ref(-1)
const mentionIndex = ref(0)
const showMentionMenu = computed(() => mentionStart.value >= 0 && mentionUsers.value.length > 0)
let mentionTimer: ReturnType<typeof setTimeout> | undefined
let mentionRequest = 0

function save(): void {
  const text = body.value
  if (!text.trim() && !images.value.length) {
    removeCommentDraft(props.pageId, props.anchor)
    emit('stateChange', props.anchor, true)
    return
  }
  writeCommentDraft(props.pageId, props.anchor, {
    body: text,
    quote: props.anchor.quote,
    mentions: mentions.value.filter((user) => text.includes(`@${user.name}`)),
    images: [...images.value],
  })
  emit('stateChange', props.anchor, false)
}

function clearMentionSearch(): void {
  mentionStart.value = -1
  mentionEnd.value = -1
  mentionUsers.value = []
  mentionRequest++
  clearTimeout(mentionTimer)
}

function updateMentionSearch(): void {
  const input = textarea.value?.getElement()
  if (!input) return
  const cursor = input.selectionStart
  const beforeCursor = body.value.slice(0, cursor)
  const match = /(?:^|\s)@([^\s@]*)$/.exec(beforeCursor)
  if (!match) {
    clearMentionSearch()
    return
  }
  mentionStart.value = cursor - match[1].length - 1
  mentionEnd.value = cursor
  mentionQuery.value = match[1]
  mentionIndex.value = 0
  clearTimeout(mentionTimer)
  const requestId = ++mentionRequest
  mentionTimer = setTimeout(async () => {
    try {
      const users = (await api.get<{ users: DirectoryUser[] }>(`/auth/users?q=${encodeURIComponent(mentionQuery.value.trim())}`)).users
      if (requestId === mentionRequest) mentionUsers.value = users
    } catch {
      if (requestId === mentionRequest) mentionUsers.value = []
    }
  }, 180)
}

function onInput(): void {
  emit('activate')
  save()
  updateMentionSearch()
}

function onDraftPointerDown(event: PointerEvent): void {
  const target = event.target
  // The quote handles its own activation on click. Activating on pointerdown here as
  // well would pin the layout twice and can leave the click without a stable target.
  if (target instanceof Element && target.closest('.comment-quote')) return
  emit('activate')
}

async function insertMention(user: DirectoryUser): Promise<void> {
  const input = textarea.value?.getElement()
  if (!input || mentionStart.value < 0) return
  const start = mentionStart.value
  const end = mentionEnd.value
  const inserted = `@${user.name} `
  body.value = body.value.slice(0, start) + inserted + body.value.slice(end)
  if (!mentions.value.some((item) => item.id === user.id)) mentions.value.push(user)
  clearMentionSearch()
  save()
  await nextTick()
  input.focus()
  input.setSelectionRange(start + inserted.length, start + inserted.length)
}

function onKeydown(event: KeyboardEvent): void {
  if (showMentionMenu.value && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
    event.preventDefault()
    const direction = event.key === 'ArrowDown' ? 1 : -1
    mentionIndex.value = (mentionIndex.value + direction + mentionUsers.value.length) % mentionUsers.value.length
  } else if (showMentionMenu.value && event.key === 'Enter') {
    event.preventDefault()
    void insertMention(mentionUsers.value[mentionIndex.value])
  } else if (event.key === 'Escape' && mentionStart.value >= 0) {
    event.preventDefault()
    clearMentionSearch()
  } else if (event.key === 'Enter' && event.ctrlKey) {
    event.preventDefault()
    void submit()
  }
}

async function submit(): Promise<void> {
  if ((!body.value.trim() && !images.value.length) || imagesUploading.value || busy.value) return
  busy.value = true
  try {
    await api.post(`/pages/${encodeURIComponent(props.pageKey)}/comments`, {
      body: body.value,
      anchor: props.anchor,
      mentions: mentions.value.filter((user) => body.value.includes(`@${user.name}`)).map((user) => user.id),
      images: images.value,
    })
    removeCommentDraft(props.pageId, props.anchor)
    body.value = ''
    mentions.value = []
    images.value = []
    emit('created', props.anchor)
  } catch (e) {
    toast(errorMessage(e), 'error')
  } finally {
    busy.value = false
  }
}

function discard(): void {
  if ((body.value.trim() || images.value.length) && !confirm('移除这条未发送的评论？')) return
  removeCommentDraft(props.pageId, props.anchor)
  body.value = ''
  mentions.value = []
  images.value = []
  emit('removed', props.anchor)
}

function saveOnPageHide(): void {
  save()
}

watch(images, save, { deep: true })

onMounted(() => {
  window.addEventListener('pagehide', saveOnPageHide)
  emit('stateChange', props.anchor, !body.value.trim() && !images.value.length)
  if (props.autoFocus) {
    void nextTick().then(() => {
      const input = textarea.value?.getElement()
      input?.focus({ preventScroll: true })
      input?.setSelectionRange(input.value.length, input.value.length)
    })
  }
})

onBeforeUnmount(() => {
  save()
  window.removeEventListener('pagehide', saveOnPageHide)
  clearTimeout(mentionTimer)
})
</script>

<template>
  <form class="comment-form comment-anchor-form comment-draft-form" :class="{ active }"
        :data-draft-key="key" @pointerdown="onDraftPointerDown" @submit.prevent="submit">
    <div class="comment-draft-head">
      <div class="comment-draft-quote">
        <button class="comment-quote active" :class="{ 'comment-image-quote': anchorScope(anchor) === 'image' }"
                type="button" :title="anchorScope(anchor) === 'image' ? '定位到被评论图片' : '定位到被评论内容'"
                :aria-label="anchorScope(anchor) === 'image' ? '定位到被评论图片' : '定位到被评论内容'"
                @click="emit('activate')">
          <img v-if="anchorScope(anchor) === 'image'" :src="anchor.quote" alt="被评论的图片" />
          <template v-else>“{{ anchor.quote }}”</template>
        </button>
      </div>
      <button class="icon-btn comment-draft-remove" type="button" title="移除未发送评论" aria-label="移除未发送评论" @click="discard">
        <AppIcon name="close" :size="14" />
      </button>
    </div>
    <div class="mention-input-wrap">
      <MentionTextarea ref="textarea" v-model="body" :mentions="mentions" :current-user-id="auth.user?.id" :rows="2"
                       placeholder="输入评论，@ 提及成员" aria-label="选区评论"
                       @input="onInput" @click="emit('activate'); updateMentionSearch()"
                       @focus="emit('activate')" @keydown="onKeydown" />
      <div v-if="showMentionMenu" class="mention-menu">
        <button v-for="(user, index) in mentionUsers" :key="user.id" type="button" :class="{ selected: index === mentionIndex }" @mousedown.prevent="insertMention(user)">
          <span class="avatar small">{{ user.name.slice(0, 1) }}</span><span><strong>{{ user.name }}</strong><small>{{ user.username }}<template v-if="user.department"> · {{ user.department }}</template></small></span>
        </button>
      </div>
    </div>
    <CommentImageEditor v-if="images.length" v-model="images" :disabled="busy" :show-picker="false" />
    <div class="comment-draft-actions">
      <CommentImageButton v-model="images" :disabled="busy" @uploading="imagesUploading = $event" />
      <button class="btn primary small" type="submit"
              :disabled="busy || imagesUploading || (!body.trim() && !images.length)">发送</button>
    </div>
  </form>
</template>
