<script setup lang="ts">
import TokenManager from './TokenManager.vue'
import Modal from './Modal.vue'

const emit = defineEmits<{ close: [] }>()
</script>

<template>
  <Modal title="访问令牌" wide @close="emit('close')">
    <div class="modal-body"><TokenManager /></div>
    <footer class="modal-foot">
      <button class="btn" @click="emit('close')">关闭</button>
    </footer>
  </Modal>
</template>
