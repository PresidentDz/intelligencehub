<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useSpaces } from '../stores/spaces'
import { SPACE_ROLE_LABEL } from '../types'
import { createPage } from '../components/treeActions'
import ImportDialog from '../components/ImportDialog.vue'
import { errorMessage } from '../api'
import { toast } from '../utils'
import { exportZip } from '../transfer/exporter'
import { chooseSaveTarget, safeName } from '../transfer/files'
import { pageLocation } from '../pageLinks'
import { isNoReadAccess } from '../components/treePermissions'
import AppIcon from '../components/AppIcon.vue'
import type { TreeNode } from '../stores/spaces'

const props = defineProps<{ spaceId: string }>()
const spaces = useSpaces()
const route = useRoute()
const router = useRouter()
const importOpen = ref(false)
const exporting = ref(false)
const space = computed(() => spaces.list.find((item) => item.publicId === props.spaceId || String(item.id) === props.spaceId))
const id = computed(() => space.value?.id ?? null)

watch(space, (value) => {
  if (value && props.spaceId !== value.publicId) {
    void router.replace({ name: 'space', params: { spaceId: value.publicId }, query: route.query, hash: route.hash })
  }
}, { immediate: true })

async function exportSpace() {
  if (!space.value || exporting.value) return
  exporting.value = true
  try {
    const target = await chooseSaveTarget(`${safeName(space.value.name || '无标题')}.zip`)
    if (!target) return
    const n = await exportZip(space.value.publicId, null, space.value.name, () => {}, target)
    toast(target.askLocation ? `已保存 ${n} 个页面` : `已导出 ${n} 个页面`)
  } catch (e) {
    toast(errorMessage(e), 'error')
  } finally {
    exporting.value = false
  }
}
const roots = computed(() => (spaces.treeSpaceId === id.value ? spaces.tree() : []))
const directory = computed(() => {
  const rows: { page: TreeNode; depth: number }[] = []
  const visit = (nodes: TreeNode[], depth: number) => {
    nodes.forEach((page) => {
      rows.push({ page, depth })
      visit(page.children, depth + 1)
    })
  }
  visit(roots.value, 0)
  return rows
})
</script>

<template>
  <div class="page-scroll">
    <div v-if="space" class="space-home">
      <div class="space-hero">
        <span class="space-hero-icon">{{ space.icon }}</span>
        <div>
          <h1>{{ space.name }}</h1>
          <p class="muted">{{ space.description || '暂无简介' }}</p>
          <p class="muted tiny">
            {{ space.visibility === 'public' ? '🌐 所有人可阅读' : '🔒 仅成员可见' }} · 我的权限：{{ SPACE_ROLE_LABEL[space.myRole] }}
          </p>
        </div>
        <div class="hero-actions">
          <button v-if="space.myRole !== 'reader'" class="btn primary" @click="createPage(router, space.id, null)">＋ 新建页面</button>
          <button v-if="space.myRole !== 'reader'" class="btn" @click="importOpen = true">导入 Markdown</button>
          <button class="btn" :disabled="exporting || !roots.length" title="导出整个空间为 Markdown 压缩包" @click="exportSpace">
            {{ exporting ? '导出中…' : '导出空间' }}
          </button>
          <RouterLink class="btn" :to="{ name: 'space-settings', params: { spaceId: space.publicId } }">成员与设置</RouterLink>
        </div>
      </div>
      <h2 class="section-title">目录</h2>
      <div class="doc-list">
        <RouterLink v-for="row in directory" :key="row.page.id" class="doc-row"
                    :class="{ 'no-access': isNoReadAccess(row.page) }"
                    :style="{ paddingLeft: 10 + row.depth * 22 + 'px' }"
                    :title="isNoReadAccess(row.page) ? '无阅读权限，点击可申请' : undefined"
                    :to="pageLocation(row.page.publicId, row.page.title)">
          <span class="page-icon">{{ row.page.icon || '📄' }}</span>
          <span class="doc-title ellipsis">{{ row.page.title || '无标题' }}</span>
          <span v-if="row.page.ownerName" class="muted tiny">{{ row.page.ownerName }}</span>
          <span v-if="row.page.children.length" class="muted tiny">{{ row.page.children.length }} 个子页面</span>
          <span v-if="isNoReadAccess(row.page)" class="access-note">
            <AppIcon name="lock" :size="12" /> 无阅读权限，点击可申请
          </span>
        </RouterLink>
        <p v-if="!directory.length" class="empty">空间里还没有页面</p>
      </div>
    </div>
    <p v-else class="empty">知识空间不存在或无权访问</p>
    <ImportDialog v-if="importOpen" :space-key="space?.publicId ?? props.spaceId" @close="importOpen = false" />
  </div>
</template>
