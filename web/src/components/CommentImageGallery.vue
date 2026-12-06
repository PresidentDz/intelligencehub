<script setup lang="ts">
import { apiResourceUrl } from '../api'

defineProps<{ images?: string[] }>()
</script>

<template>
  <div v-if="images?.length" class="comment-images">
    <a v-for="(url, index) in images" :key="`${url}-${index}`" :href="apiResourceUrl(url)"
       target="_blank" rel="noopener noreferrer" title="查看大图" @click.stop>
      <img :src="apiResourceUrl(url)" alt="评论图片" loading="lazy" />
    </a>
  </div>
</template>
