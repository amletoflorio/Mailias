<template>
  <div>
    <!-- ═══ MESSAGE ═══ -->
    <div v-if="current">
      <div class="msg-toolbar">
        <button class="btn btn-ghost btn-sm" @click="current = null">← {{ t('inbox.backBtn') }}</button>
        <div class="msg-toolbar-actions">
          <button class="btn btn-ghost btn-sm" @click="markUnread">{{ t('inbox.markUnreadBtn') }}</button>
          <button class="btn btn-ghost btn-sm msg-delete" @click="deleteTarget = current">{{ t('inbox.deleteBtn') }}</button>
          <button class="btn btn-primary btn-sm" @click="reply">{{ t('inbox.replyBtn') }}</button>
        </div>
      </div>

      <div class="card msg">
        <h2 class="msg-subject">{{ current.subject || t('inbox.noSubject') }}</h2>
        <div class="msg-meta mono">
          <div>{{ t('inbox.from') }} <span>{{ current.fromName }} &lt;{{ current.from || t('inbox.unknown') }}&gt;</span></div>
          <div>{{ t('inbox.receivedOn') }} <span>{{ current.alias }}</span></div>
          <div v-if="current.cc">Cc: <span>{{ current.cc }}</span></div>
          <div v-if="current.replyTo && current.replyTo !== current.from">Reply-To: <span>{{ current.replyTo }}</span></div>
          <div>{{ formatDate(current.createdAt) }}</div>
          <div v-if="current.repliedAt" class="msg-replied">↩ {{ t('inbox.repliedOn', { date: formatDate(current.repliedAt) }) }}</div>
        </div>

        <div v-if="current.attachments.length" class="msg-attachments">
          <button v-for="a in current.attachments" :key="a.idx" class="btn btn-ghost btn-sm" @click="download(a)">
            📎 {{ a.filename }} <span class="mono msg-size">{{ formatSize(a.size) }}</span>
          </button>
        </div>

        <template v-if="current.html">
          <div v-if="hasRemoteImages && !showImages" class="msg-images">
            <span>{{ t('inbox.imagesBlocked') }}</span>
            <button class="btn btn-ghost btn-sm" @click="showImages = true">{{ t('inbox.showImagesBtn') }}</button>
          </div>
          <!-- No allow-scripts / allow-same-origin: mail HTML is untrusted -->
          <iframe
            class="msg-frame"
            sandbox="allow-popups allow-popups-to-escape-sandbox"
            referrerpolicy="no-referrer"
            :srcdoc="frameDoc"
          ></iframe>
        </template>
        <div v-else class="msg-text">{{ current.text }}</div>
      </div>
    </div>

    <!-- ═══ LIST ═══ -->
    <div v-else>
      <div class="page-header">
        <div>
          <h2 class="page-title">{{ t('inbox.title') }}</h2>
          <p class="page-subtitle">{{ t('inbox.subtitle', { total: store.total, unread: store.unread }) }}</p>
        </div>
        <div class="inbox-header-actions">
          <button class="btn btn-ghost btn-sm" :disabled="!store.unread || busy" @click="markAllRead">{{ t('inbox.markAllReadBtn') }}</button>
          <button class="btn btn-ghost btn-sm" :disabled="store.loading" @click="store.fetchInbox()">{{ t('inbox.refreshBtn') }}</button>
        </div>
      </div>

      <input class="input inbox-search" type="search" v-model="search" :placeholder="t('inbox.searchPlaceholder')" autocomplete="off" />
      <div class="inbox-filters">
        <button
          v-for="f in ['all', 'unread', 'unreplied']" :key="f"
          class="btn btn-sm" :class="store.filter === f ? 'btn-primary' : 'btn-ghost'"
          @click="setFilter(f)"
        >{{ t(`inbox.filter_${f}`) }}</button>
      </div>

      <div v-if="store.loading" class="card"><div class="empty"><div class="spinner" style="margin:0 auto"></div></div></div>
      <div v-else-if="store.error" class="card"><div class="empty">{{ store.error }}</div></div>
      <div v-else-if="!store.items.length" class="card">
        <div class="empty">{{ store.query || store.filter !== 'all' ? t('inbox.noResults') : t('inbox.empty') }}</div>
      </div>

      <div v-else class="inbox-list">
        <div class="inbox-bulk">
          <label class="inbox-check">
            <input
              type="checkbox" :checked="allSelected" :indeterminate.prop="someSelected"
              @change="toggleAll($event.target.checked)" :aria-label="t('inbox.selectAll')"
            />
            <span>{{ selected.size ? t('inbox.selectedCount', { n: selected.size }) : t('inbox.selectAll') }}</span>
          </label>
          <template v-if="selected.size">
            <button class="btn btn-ghost btn-sm" @click="selected = new Set()">{{ t('inbox.clearSelectionBtn') }}</button>
            <button class="btn btn-ghost btn-sm msg-delete" :disabled="busy" @click="bulkDeleteOpen = true">
              {{ t('inbox.deleteSelectedBtn', { n: selected.size }) }}
            </button>
          </template>
        </div>

        <div
          v-for="item in store.items" :key="item.id"
          class="inbox-row" :class="{ 'inbox-row--selected': selected.has(item.id) }"
        >
          <label class="inbox-check inbox-row-check">
            <input type="checkbox" :checked="selected.has(item.id)" @change="toggle(item.id)" />
          </label>
          <button
            class="card inbox-item" :class="{ 'inbox-item--unread': !item.read }"
            @click="open(item)"
          >
            <span class="inbox-item-top">
              <span class="inbox-item-from">{{ item.fromName || item.from || t('inbox.unknown') }}</span>
              <span class="inbox-item-date mono">{{ formatDate(item.createdAt) }}</span>
            </span>
            <span class="inbox-item-subject">
              <span v-if="item.repliedAt" :title="t('inbox.replied')">↩ </span>{{ item.subject || t('inbox.noSubject') }}
              <span v-if="item.attachmentCount"> 📎</span>
            </span>
            <span class="inbox-item-snippet">{{ item.snippet }}</span>
            <span class="inbox-item-alias mono">{{ item.alias }}</span>
          </button>
        </div>

        <button v-if="store.hasMore" class="btn btn-ghost btn-sm" style="align-self:center" :disabled="store.loadingMore" @click="store.loadMore">
          {{ t('inbox.loadMore', { n: store.total - store.items.length }) }}
        </button>
      </div>
    </div>

    <Transition name="fade">
      <div v-if="deleteTarget" class="modal-backdrop" @click.self="deleteTarget = null">
        <div class="modal-box">
          <p style="font-size:14px;margin-bottom:8px">{{ t('inbox.deleteConfirmTitle') }}</p>
          <p style="font-size:13px;color:var(--muted);margin-bottom:24px">{{ t('inbox.deleteConfirmBody') }}</p>
          <div style="display:flex;gap:10px">
            <button class="btn btn-ghost btn-sm" style="flex:1" @click="deleteTarget = null">{{ t('inbox.cancelBtn') }}</button>
            <button class="btn btn-sm" style="flex:1;background:var(--red);color:#fff;border:none" @click="doDelete">{{ t('inbox.deleteBtn') }}</button>
          </div>
        </div>
      </div>
    </Transition>

    <Transition name="fade">
      <div v-if="bulkDeleteOpen" class="modal-backdrop" @click.self="bulkDeleteOpen = false">
        <div class="modal-box">
          <p style="font-size:14px;margin-bottom:8px">{{ t('inbox.deleteManyConfirmTitle', { n: selected.size }) }}</p>
          <p style="font-size:13px;color:var(--muted);margin-bottom:24px">{{ t('inbox.deleteConfirmBody') }}</p>
          <div style="display:flex;gap:10px">
            <button class="btn btn-ghost btn-sm" style="flex:1" @click="bulkDeleteOpen = false">{{ t('inbox.cancelBtn') }}</button>
            <button class="btn btn-sm" style="flex:1;background:var(--red);color:#fff;border:none" :disabled="busy" @click="doBulkDelete">{{ t('inbox.deleteBtn') }}</button>
          </div>
        </div>
      </div>
    </Transition>

    <Transition name="fade">
      <div v-if="toast" class="toast toast-error">✕ {{ toast }}</div>
      <div v-else-if="notice" class="toast toast-success">✓ {{ notice }}</div>
    </Transition>
  </div>
</template>

<script setup>
import { ref, computed, watch, onMounted, onBeforeUnmount } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRouter } from 'vue-router'
import { useInboxStore } from '@/stores/inbox'
import { useCloudflare } from '@/composables/useCloudflare'

const { t } = useI18n()
const router = useRouter()
const store  = useInboxStore()
const { getMessage, downloadAttachment } = useCloudflare()

const current      = ref(null)
const showImages   = ref(false)
const deleteTarget = ref(null)
const toast        = ref('')
const search       = ref(store.query)
const notice       = ref('')
const busy         = ref(false)
const selected     = ref(new Set())
const bulkDeleteOpen = ref(false)

// Drop selections that are no longer in the list (search, filter, refresh)
watch(() => store.items, items => {
  const ids = new Set(items.map(i => i.id))
  const kept = [...selected.value].filter(id => ids.has(id))
  if (kept.length !== selected.value.size) selected.value = new Set(kept)
})
const allSelected  = computed(() => store.items.length > 0 && store.items.every(i => selected.value.has(i.id)))
const someSelected = computed(() => selected.value.size > 0 && !allSelected.value)

function toggle(id) {
  const s = new Set(selected.value)
  s.has(id) ? s.delete(id) : s.add(id)
  selected.value = s
}
function toggleAll(on) { selected.value = on ? new Set(store.items.map(i => i.id)) : new Set() }

function showNotice(msg) {
  notice.value = msg
  setTimeout(() => { notice.value = '' }, 2500)
}

async function markAllRead() {
  busy.value = true
  try {
    await store.markAllRead()
    showNotice(t('inbox.markAllReadDone'))
  } catch (e) { showError(e, t('inbox.markAllReadError')) }
  finally { busy.value = false }
}

async function doBulkDelete() {
  const ids = [...selected.value]
  busy.value = true
  try {
    await store.removeMany(ids)
    selected.value = new Set()
    showNotice(t('inbox.deleteManyDone', { n: ids.length }))
  } catch (e) { showError(e, t('inbox.deleteError')) }
  finally { busy.value = false; bulkDeleteOpen.value = false }
}

let searchTimer = null
watch(search, v => {
  clearTimeout(searchTimer)
  searchTimer = setTimeout(() => { store.query = v.trim(); store.fetchInbox() }, 300)
})
onBeforeUnmount(() => clearTimeout(searchTimer))

function setFilter(f) { store.filter = f; store.fetchInbox() }

const formatDate = ts => new Date(ts).toLocaleString()
const formatSize = b => b < 1024 * 1024 ? `${Math.ceil(b / 1024)} KB` : `${(b / 1024 / 1024).toFixed(1)} MB`

function showError(e, fallback) {
  toast.value = e.response?.data?.error || fallback
  setTimeout(() => { toast.value = '' }, 3500)
}

// Remote images are blocked by default: they tell the sender when and from
// where the email was opened.
const hasRemoteImages = computed(() => /(src|background)\s*=\s*["']?\s*(https?:)?\/\/|url\(\s*["']?\s*(https?:)?\/\//i.test(current.value?.html || ''))
const frameDoc = computed(() => {
  const img = showImages.value ? 'data: https: http:' : 'data:'
  return `<!DOCTYPE html><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src ${img}; form-action 'none'">`
    + '<meta charset="utf-8"><base target="_blank"><style>body{margin:12px;background:#fff;color:#111;font-family:sans-serif;overflow-wrap:anywhere}img{max-width:100%}</style>'
    + (current.value?.html || '')
})

async function open(item) {
  try {
    const msg = await getMessage(item.id)
    showImages.value = false
    current.value = msg
    window.scrollTo(0, 0)
    if (!item.read) store.setRead(item.id, true).catch(() => {})
  } catch (e) { showError(e, t('inbox.openError')) }
}

async function markUnread() {
  try {
    await store.setRead(current.value.id, false)
    current.value = null
  } catch (e) { showError(e, t('inbox.openError')) }
}

async function download(a) {
  try {
    const url = URL.createObjectURL(await downloadAttachment(current.value.id, a.idx))
    const link = document.createElement('a')
    link.href = url
    link.download = a.filename
    link.click()
    setTimeout(() => URL.revokeObjectURL(url), 10000)
  } catch (e) { showError(e, t('inbox.downloadError')) }
}

function reply() {
  store.setPendingReply(current.value)
  router.push('/compose')
}

async function doDelete() {
  try {
    await store.remove(deleteTarget.value.id)
    current.value = null
  } catch (e) { showError(e, t('inbox.deleteError')) }
  finally { deleteTarget.value = null }
}

onMounted(() => store.fetchInbox())
</script>

<style scoped>
.fade-enter-active, .fade-leave-active { transition: opacity 0.2s; }
.fade-enter-from, .fade-leave-to { opacity: 0; }

.inbox-search { width: 100%; margin-bottom: 10px; }
.inbox-filters { display: flex; gap: 8px; margin-bottom: 14px; flex-wrap: wrap; }
.inbox-list { display: flex; flex-direction: column; gap: 8px; }
.inbox-header-actions { display: flex; gap: 8px; flex-wrap: wrap; justify-content: flex-end; }
.inbox-bulk { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; min-height: 32px; padding-left: 2px; }
.inbox-check { display: flex; align-items: center; gap: 8px; font-size: 12px; color: var(--muted); cursor: pointer; }
.inbox-check input { width: 16px; height: 16px; accent-color: var(--accent); cursor: pointer; margin: 0; }
.inbox-row { display: flex; align-items: stretch; gap: 10px; }
.inbox-row-check { padding: 0 2px; flex-shrink: 0; }
.inbox-row .inbox-item { flex: 1; min-width: 0; }
.inbox-row--selected .inbox-item { border-color: var(--accent); }

.inbox-item {
  display: flex; flex-direction: column; gap: 4px; width: 100%;
  text-align: left; cursor: pointer; font: inherit; color: var(--text2);
  border-left: 3px solid transparent;
}
.inbox-item:hover { border-color: var(--border2); }
.inbox-item--unread { border-left-color: var(--accent); }
.inbox-item--unread .inbox-item-from, .inbox-item--unread .inbox-item-subject { font-weight: 700; color: var(--text); }
.inbox-item-top { display: flex; justify-content: space-between; gap: 12px; }
.inbox-item-from, .inbox-item-snippet { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; min-width: 0; }
.inbox-item-from { font-size: 14px; }
.inbox-item-subject { font-size: 14px; overflow-wrap: anywhere; }
.inbox-item-snippet { font-size: 12px; color: var(--muted); }
.inbox-item-date { font-size: 11px; color: var(--muted); flex-shrink: 0; }
.inbox-item-alias { font-size: 11px; color: var(--accent); }

.msg-toolbar { display: flex; justify-content: space-between; gap: 8px; margin-bottom: 12px; flex-wrap: wrap; }
.msg-toolbar-actions { display: flex; gap: 8px; flex-wrap: wrap; }
.msg-delete { color: var(--red); }
.msg-subject { font-size: 18px; margin-bottom: 10px; overflow-wrap: anywhere; }
.msg-meta { font-size: 12px; color: var(--muted); display: flex; flex-direction: column; gap: 3px; overflow-wrap: anywhere; }
.msg-meta span { color: var(--text); }
.msg-replied { color: var(--green); }
.msg-attachments { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 14px; }
.msg-size { font-size: 11px; color: var(--muted); }
.msg-images { display: flex; align-items: center; gap: 10px; margin-top: 14px; font-size: 12px; color: var(--muted); flex-wrap: wrap; }
.msg-frame { width: 100%; height: 65vh; margin-top: 14px; border: 1px solid var(--border); border-radius: var(--radius-sm); background: #fff; }
.msg-text { margin-top: 14px; padding-top: 14px; border-top: 1px solid var(--border); white-space: pre-wrap; overflow-wrap: anywhere; font-size: 14px; line-height: 1.6; }
</style>
