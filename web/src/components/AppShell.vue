<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useAuth } from '../stores/auth'
import { useSpaces } from '../stores/spaces'
import { useNotifications } from '../stores/notifications'
import { useShortcuts } from '../stores/shortcuts'
import { api, errorMessage } from '../api'
import { toast } from '../utils'
import { drag } from './treeActions'
import PageTree from './PageTree.vue'
import ShortcutSection from './ShortcutSection.vue'
import SearchDialog from './SearchDialog.vue'
import SpaceDialog from './SpaceDialog.vue'
import Modal from './Modal.vue'
import TokenDialog from './TokenDialog.vue'
import TrashDialog from './TrashDialog.vue'
import NotificationDialog from './NotificationDialog.vue'
import FeedbackDialog from './FeedbackDialog.vue'
import AppIcon from './AppIcon.vue'

const auth = useAuth()
const spaces = useSpaces()
const notifications = useNotifications()
const shortcuts = useShortcuts()
const route = useRoute()
const router = useRouter()
const searchOpen = ref(false)
const createOpen = ref(false)
const tokensOpen = ref(false)
const trashOpen = ref(false)
const notificationsOpen = ref(false)
const feedbackOpen = ref(false)
const sidebarOpen = ref(storedSidebarOpen())
const expandedSpaceId = ref<number | null>(null)
const spaceDropOverId = ref<number | null>(null)
const pendingMove = ref<{ pageId: number; sourceSpaceId: number; targetSpaceId: number } | null>(null)
const moving = ref(false)
let notificationTimer: ReturnType<typeof setInterval> | undefined
let shortcutTimer: ReturnType<typeof setInterval> | undefined

function storedSidebarOpen(): boolean {
  try {
    return localStorage.getItem('zhixu.sidebar.collapsed') !== '1'
  } catch {
    return true
  }
}

watch(sidebarOpen, (open) => {
  try {
    localStorage.setItem('zhixu.sidebar.collapsed', open ? '0' : '1')
  } catch {
    /* localStorage may be unavailable in private mode */
  }
})

const spaceId = computed(() => {
  const raw = route.params.spaceId
  if (typeof raw === 'string' && raw) {
    const space = spaces.list.find((item) => item.publicId === raw || String(item.id) === raw)
    if (space) return space.id
    return /^\d+$/.test(raw) ? Number(raw) : null
  }
  // Canonical article URLs omit the space; PageView publishes it once the page loads.
  return route.name === 'page' ? spaces.pageSpaceId : null
})
const currentSpace = computed(() => spaces.list.find((s) => s.id === spaceId.value) ?? null)

onMounted(() => {
  spaces.loadList().catch((e) => toast(errorMessage(e), 'error'))
  notifications.load().catch(() => {})
  notifications.connect()
  shortcuts.load().catch(() => {})
  notificationTimer = setInterval(() => {
    if (document.visibilityState === 'visible') notifications.load().catch(() => {})
  }, 60_000)
  // Backstop for the focus refresh below: two windows side by side never blur each other.
  shortcutTimer = setInterval(() => {
    if (document.visibilityState === 'visible') shortcuts.load().catch(() => {})
  }, 10_000)
  window.addEventListener('keydown', onKey)
  window.addEventListener('focus', onWindowFocus)
  document.addEventListener('visibilitychange', onVisibilityChange)
})
onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKey)
  window.removeEventListener('focus', onWindowFocus)
  document.removeEventListener('visibilitychange', onVisibilityChange)
  notifications.disconnect()
  clearInterval(notificationTimer)
  clearInterval(shortcutTimer)
})

/** Another tab may have pinned something meanwhile; pick it up as soon as this one is used. */
function onWindowFocus() {
  shortcuts.load().catch(() => {})
}

function onVisibilityChange() {
  if (document.visibilityState === 'visible') shortcuts.load().catch(() => {})
}

watch(spaceId, (id) => {
  expandedSpaceId.value = id
  if (id != null && spaces.treeSpaceId !== id) spaces.loadTree(id).catch((e) => toast(errorMessage(e), 'error'))
}, { immediate: true })

function toggleSpace(space: typeof spaces.list[number]) {
  if (spaceId.value === space.id && expandedSpaceId.value === space.id) {
    expandedSpaceId.value = null
    return
  }
  expandedSpaceId.value = space.id
  if (spaceId.value !== space.id) router.push({ name: 'space', params: { spaceId: space.publicId } })
}

function onSpaceDragOver(space: typeof spaces.list[number], event: DragEvent) {
  if (drag.id == null || spaces.treeSpaceId === space.id || space.myRole === 'reader') return
  event.preventDefault()
  spaceDropOverId.value = space.id
}

function onSpaceDragLeave(spaceId: number, event: DragEvent) {
  if (event.relatedTarget instanceof Node && (event.currentTarget as HTMLElement).contains(event.relatedTarget)) return
  if (spaceDropOverId.value === spaceId) spaceDropOverId.value = null
}

function onSpaceDrop(spaceId: number, event: DragEvent) {
  event.preventDefault()
  spaceDropOverId.value = null
  const pageId = drag.id
  const sourceSpaceId = spaces.treeSpaceId
  drag.id = null
  drag.overId = null
  drag.zone = null
  if (pageId == null || sourceSpaceId == null || sourceSpaceId === spaceId) return
  pendingMove.value = { pageId, sourceSpaceId, targetSpaceId: spaceId }
}

async function confirmMove() {
  const move = pendingMove.value
  if (!move || moving.value) return
  moving.value = true
  const key = route.params.key
  const currentPageId = spaces.pages.find((p) => p.publicId === key)?.id
    ?? (typeof key === 'string' && /^\d+$/.test(key) ? Number(key) : 0)
  const moveIncludesCurrentPage = currentPageId > 0 && spaces.isAncestor(move.pageId, currentPageId)
  try {
    const pageKey = spaces.pages.find((page) => page.id === move.pageId)?.publicId ?? String(move.pageId)
    await api.post(`/pages/${encodeURIComponent(pageKey)}/move`, { targetSpaceId: move.targetSpaceId, parentId: null })
    pendingMove.value = null
    if (moveIncludesCurrentPage) {
      // The URL has no space segment now; refresh the sidebar context and remount the
      // article so its breadcrumb/ancestors reflect the new space.
      spaces.pageSpaceId = move.targetSpaceId
      spaces.pageEpoch++
    } else if (spaces.treeSpaceId === move.sourceSpaceId) {
      await spaces.loadTree(move.sourceSpaceId)
    }
    toast('文章及其子页面已移动到目标空间')
  } catch (e) {
    toast(errorMessage(e), 'error')
  } finally {
    moving.value = false
  }
}

function onKey(e: KeyboardEvent) {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
    e.preventDefault()
    searchOpen.value = true
  }
}

async function logout() {
  if (auth.loggingOut) return
  await auth.logout()
  notifications.reset()
  shortcuts.reset()
  try {
    await router.replace({ name: 'login' })
  } catch {
    // A cancelled navigation must not leave the logout flag stuck.
  } finally {
    auth.finishLogout()
  }
}

async function onSpaceCreated(space: typeof spaces.list[number]) {
  createOpen.value = false
  await spaces.loadList()
  router.push({ name: 'space', params: { spaceId: space.publicId } })
}

/** Pins a space to the personal shortcut list (F-3). */
async function pinSpace(space: { id: number }) {
  try {
    const created = await shortcuts.add('space', space.id)
    toast(created ? '已添加到快捷方式' : '已在快捷方式中')
  } catch (e) {
    toast(errorMessage(e), 'error')
  }
}
</script>

<template>
  <div class="shell" :class="{ 'sidebar-collapsed': !sidebarOpen }">
    <aside class="sidebar">
      <div class="sidebar-top">
        <div class="sidebar-brand-row">
          <RouterLink :to="{ name: 'home' }" class="brand small"><span class="brand-mark">知</span>知序</RouterLink>
          <button class="icon-btn sidebar-collapse" title="收起侧栏" aria-label="收起侧栏" @click="sidebarOpen = false">
            <svg class="app-icon" width="17" height="17" viewBox="0 0 20 20" aria-hidden="true">
              <rect x="3" y="3.5" width="14" height="13" rx="2" />
              <path d="M8 3.5v13" />
            </svg>
          </button>
        </div>
        <button class="search-trigger" @click="searchOpen = true">
          <span class="search-trigger-label"><AppIcon name="search" :size="17" />搜索</span><kbd>Ctrl K</kbd>
        </button>
        <RouterLink :to="{ name: 'home' }" class="nav-item" exact-active-class="active">
          <AppIcon name="home" /><span>首页</span>
        </RouterLink>
        <button class="nav-item notif-nav" @click="notificationsOpen = true">
          <AppIcon name="bell" /><span>通知</span>
          <span v-if="notifications.unread" class="nav-badge">{{ notifications.unread > 99 ? '99+' : notifications.unread }}</span>
        </button>
        <RouterLink v-if="auth.isAdmin" :to="{ name: 'admin' }" class="nav-item" active-class="active">
          <AppIcon name="users" /><span>成员管理</span>
        </RouterLink>
        <RouterLink v-if="auth.isAdmin" :to="{ name: 'departments' }" class="nav-item" active-class="active">
          <AppIcon name="departments" /><span>部门管理</span>
        </RouterLink>
        <RouterLink :to="{ name: 'profile' }" class="nav-item" active-class="active">
          <AppIcon name="user" /><span>个人中心</span>
        </RouterLink>
        <button class="nav-item" @click="feedbackOpen = true">
          <AppIcon name="comment" /><span>问题反馈</span>
        </button>
        <button class="nav-item" @click="trashOpen = true">
          <AppIcon name="trash" /><span>回收站</span>
        </button>
      </div>

      <ShortcutSection />

      <div class="sidebar-section">
        <div class="section-head">
          <span>知识空间</span>
          <button class="icon-btn" title="新建知识空间" @click="createOpen = true">＋</button>
        </div>
        <template v-for="s in spaces.list" :key="s.id">
          <div class="space-group">
            <div class="space-entry">
              <RouterLink :to="{ name: 'space', params: { spaceId: s.publicId } }" class="nav-item space-item"
                          :class="{ active: s.id === spaceId, 'space-drop-target': spaceDropOverId === s.id }" :aria-expanded="expandedSpaceId === s.id"
                          @dragover="onSpaceDragOver(s, $event)" @dragleave="onSpaceDragLeave(s.id, $event)" @drop="onSpaceDrop(s.id, $event)"
                          @click.prevent="toggleSpace(s)">
                <span class="space-icon">{{ s.icon }}</span><span class="ellipsis">{{ s.name }}</span>
                <AppIcon v-if="s.visibility === 'private'" class="lock" name="lock" :size="13" title="仅成员可见" />
              </RouterLink>
              <span class="space-actions">
                <button class="icon-btn" title="添加到快捷方式" aria-label="添加到快捷方式" @click="pinSpace(s)">
                  <svg class="app-icon" width="14" height="14" viewBox="0 0 20 20" fill-rule="evenodd" aria-hidden="true">
                    <path d="M10 2.2c-3 0-5.4 2.4-5.4 5.4 0 4 5.4 9.2 5.4 9.2s5.4-5.2 5.4-9.2c0-3-2.4-5.4-5.4-5.4Z" />
                    <path d="M10 6.2a1.9 1.9 0 1 1 0 3.8 1.9 1.9 0 0 1 0-3.8Z" />
                  </svg>
                </button>
              </span>
            </div>
            <PageTree v-if="expandedSpaceId === s.id && currentSpace" :space="currentSpace" />
          </div>
        </template>
        <p v-if="!spaces.list.length" class="muted tiny pad">还没有可访问的空间</p>
      </div>

      <div class="sidebar-user">
        <RouterLink :to="{ name: 'profile' }" class="user-identity" title="个人中心">
          <span class="avatar">{{ auth.user?.name.slice(0, 1) }}</span>
          <div class="user-meta">
            <strong>{{ auth.user?.name }}</strong>
            <span class="muted tiny">{{ auth.user?.department || auth.user?.username }}</span>
          </div>
        </RouterLink>
        <button class="icon-btn sidebar-tool" title="访问令牌（本地同步）" @click="tokensOpen = true">
          <AppIcon name="key" :size="17" />
        </button>
        <button class="btn ghost small" @click="logout">退出</button>
      </div>
    </aside>

    <div v-if="!sidebarOpen" class="sidebar-collapsed-bar">
      <RouterLink :to="{ name: 'home' }" class="collapsed-brand" title="知序">
        <span class="brand-mark">知</span>
        <span class="collapsed-brand-name">知序</span>
      </RouterLink>
      <button class="icon-btn collapsed-expand" title="展开侧栏" aria-label="展开侧栏" @click="sidebarOpen = true">
        <svg class="app-icon" width="17" height="17" viewBox="0 0 20 20" aria-hidden="true">
          <rect x="3" y="3.5" width="14" height="13" rx="2" />
          <path d="M8 3.5v13" />
        </svg>
      </button>
    </div>

    <main class="main">
      <RouterView :key="route.params.key ? `p${route.params.key}-${spaces.pageEpoch}` : route.fullPath" />
    </main>

    <SearchDialog v-if="searchOpen" @close="searchOpen = false" />
    <SpaceDialog v-if="createOpen" @close="createOpen = false" @saved="onSpaceCreated" />
    <TokenDialog v-if="tokensOpen" @close="tokensOpen = false" />
    <TrashDialog v-if="trashOpen" @close="trashOpen = false" />
    <NotificationDialog v-if="notificationsOpen" @close="notificationsOpen = false" />
    <FeedbackDialog v-if="feedbackOpen" @close="feedbackOpen = false" />
    <Modal v-if="pendingMove" title="确认跨空间移动" @close="pendingMove = null">
      <div class="modal-body">
        <p>确定将「{{ spaces.pages.find((page) => page.id === pendingMove?.pageId)?.title || '无标题' }}」及其所有子页面移动到「{{ spaces.list.find((space) => space.id === pendingMove?.targetSpaceId)?.name }}」吗？</p>
        <p class="muted tiny">移动后，这些页面将从当前空间移除，并出现在目标空间根目录。</p>
      </div>
      <footer class="modal-foot">
        <button class="btn" :disabled="moving" @click="pendingMove = null">取消</button>
        <button class="btn primary" :disabled="moving" @click="confirmMove">{{ moving ? '移动中…' : '确认移动' }}</button>
      </footer>
    </Modal>
  </div>
</template>
