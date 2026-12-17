// src/stores/inbox.js — archive of emails received on the aliases
import { defineStore } from 'pinia'
import { ref, computed } from 'vue'
import { useCloudflare } from '@/composables/useCloudflare'

const PAGE_SIZE = 50

export const useInboxStore = defineStore('inbox', () => {
  const items       = ref([])
  const total       = ref(0)
  const unread      = ref(0)
  const query       = ref('')
  const filter      = ref('all') // all | unread | unreplied
  const loading     = ref(false)
  const loadingMore = ref(false)
  const error       = ref(null)

  const hasMore = computed(() => items.value.length < total.value)

  // Full message handed off to ComposeView when the user clicks "Reply" —
  // kept in memory (not the URL) since bodies can be long.
  const pendingReply = ref(null)

  const api = useCloudflare()

  // Guards against out-of-order responses while the user is typing
  let requestSeq = 0

  async function fetchInbox({ silent = false } = {}) {
    const seq = ++requestSeq
    if (!silent) loading.value = true
    error.value = null
    try {
      const data = await api.getMessages({ q: query.value, filter: filter.value, limit: PAGE_SIZE, offset: 0 })
      if (seq !== requestSeq) return
      items.value = data.items
      total.value = data.total
      unread.value = data.unread
    } catch (e) {
      if (seq === requestSeq) error.value = e.response?.data?.error || e.message
    } finally {
      if (seq === requestSeq) loading.value = false
    }
  }

  async function loadMore() {
    if (loadingMore.value || !hasMore.value) return
    const seq = requestSeq
    loadingMore.value = true
    try {
      const data = await api.getMessages({
        q: query.value, filter: filter.value, limit: PAGE_SIZE, offset: items.value.length,
      })
      if (seq !== requestSeq) return
      const known = new Set(items.value.map(i => i.id))
      items.value.push(...data.items.filter(i => !known.has(i.id)))
      total.value = data.total
    } catch (e) {
      error.value = e.response?.data?.error || e.message
    } finally {
      loadingMore.value = false
    }
  }

  async function refreshUnread() {
    try { unread.value = await api.getUnreadCount() } catch { /* next tick retries */ }
  }

  async function setRead(id, read) {
    await api.setMessageRead(id, read)
    const item = items.value.find(i => i.id === id)
    if (item && item.read !== read) {
      item.read = read
      unread.value = Math.max(0, unread.value + (read ? -1 : 1))
    }
  }

  async function remove(id) {
    await api.deleteMessage(id)
    const item = items.value.find(i => i.id === id)
    if (item && !item.read) unread.value = Math.max(0, unread.value - 1)
    items.value = items.value.filter(i => i.id !== id)
    total.value = Math.max(0, total.value - 1)
  }

  async function markAllRead() {
    await api.markAllMessagesRead()
    items.value.forEach(i => { i.read = true })
    unread.value = 0
    // Under the "unread" filter every row just stopped matching
    if (filter.value === 'unread') await fetchInbox({ silent: true })
  }

  async function removeMany(ids) {
    await api.deleteMessages(ids)
    // Reload rather than patch locally: keeps total/unread exact and refills the page
    await fetchInbox({ silent: true })
  }

  function setPendingReply(item) { pendingReply.value = item }
  function clearPendingReply()   { pendingReply.value = null }

  return {
    items, total, unread, query, filter, loading, loadingMore, error, hasMore,
    fetchInbox, loadMore, refreshUnread, setRead, remove, markAllRead, removeMany,
    pendingReply, setPendingReply, clearPendingReply,
  }
})
