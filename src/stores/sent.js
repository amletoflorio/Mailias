// src/stores/sent.js
import { defineStore } from 'pinia'
import { ref, computed } from 'vue'
import { useCloudflare } from '@/composables/useCloudflare'

const PAGE_SIZE = 50

export const useSentStore = defineStore('sent', () => {
  const items       = ref([])
  const total       = ref(0)
  const query       = ref('')
  const loading     = ref(false)
  const loadingMore = ref(false)
  const error       = ref(null)

  const hasMore = computed(() => items.value.length < total.value)

  const { getSent, deleteSentItem } = useCloudflare()

  // Guards against out-of-order responses while the user is typing
  let requestSeq = 0

  async function fetchSent(q = query.value) {
    query.value = q
    const seq = ++requestSeq
    loading.value = true
    error.value = null
    try {
      const data = await getSent({ q, limit: PAGE_SIZE, offset: 0 })
      if (seq !== requestSeq) return
      items.value = data.items
      total.value = data.total
    } catch (e) {
      if (seq === requestSeq) error.value = e.message
    } finally {
      if (seq === requestSeq) loading.value = false
    }
  }

  async function loadMore() {
    if (loadingMore.value || !hasMore.value) return
    const seq = requestSeq
    loadingMore.value = true
    try {
      const data = await getSent({ q: query.value, limit: PAGE_SIZE, offset: items.value.length })
      if (seq !== requestSeq) return
      const known = new Set(items.value.map(i => i.id))
      items.value.push(...data.items.filter(i => !known.has(i.id)))
      total.value = data.total
    } catch (e) {
      error.value = e.message
    } finally {
      loadingMore.value = false
    }
  }

  async function remove(id) {
    await deleteSentItem(id)
    items.value = items.value.filter(i => i.id !== id)
    total.value = Math.max(0, total.value - 1)
  }

  return { items, total, query, loading, loadingMore, error, hasMore, fetchSent, loadMore, remove }
})
