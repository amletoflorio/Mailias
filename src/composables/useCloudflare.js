// src/composables/useCloudflare.js
// NOTE: The CF API token must NEVER be exposed in the frontend.
// All calls go through your backend/Worker acting as a proxy.
// VITE_API_BASE_URL points to your Cloudflare Worker or Node.js backend.

import axios from 'axios'
import { useAuth } from './useAuth'

const BASE = import.meta.env.VITE_API_BASE_URL

function apiClient() {
  const { accessToken } = useAuth()
  return axios.create({
    baseURL: BASE,
    headers: {
      Authorization: `Bearer ${accessToken.value}`,
      'Content-Type': 'application/json',
    },
  })
}

export function useCloudflare() {
  // ── ALIAS (Email Routing Rules) ─────────────────────────────────────────

  async function getAliases() {
    const { data } = await apiClient().get('/aliases')
    return data // [{ id, alias, destination, enabled }]
  }

  async function createAlias(alias, { destination, via }) {
    const { data } = await apiClient().post('/aliases', { alias, destination, via })
    return data
  }

  async function toggleAlias(id, enabled) {
    const { data } = await apiClient().patch(`/aliases/${id}`, { enabled })
    return data
  }

  async function updateAliasDestination(id, destination) {
    const { data } = await apiClient().patch(`/aliases/${id}`, { destination })
    return data
  }

  // via: 'worker' (mailias + backup copy) | 'forward' (real mailbox only)
  async function setAliasVia(id, via) {
    const { data } = await apiClient().patch(`/aliases/${id}`, { via })
    return data
  }

  async function getConfig() {
    const { data } = await apiClient().get('/config')
    return data // { inboundEnabled, relayDestination }
  }

  async function deleteAlias(id) {
    await apiClient().delete(`/aliases/${id}`)
  }

  // ── SEND EMAIL ───────────────────────────────────────────────────────────

  async function sendEmail({ from, to, cc, bcc, subject, body, html, inlineImages = [], replyTo, inReplyToId, attachments = [] }) {
    const { data } = await apiClient().post('/send', {
      from,   // one of your aliases, e.g. info@yourdomain.com
      to,     // comma-separated list or array
      cc,
      bcc,
      subject,
      body,   // plain-text alternative
      html,   // rich HTML version (optional)
      inlineImages, // [{ cid, filename, contentType, data }] referenced as cid: in html
      replyTo,
      inReplyToId,
      attachments,
    })
    return data
  }

  // ── INBOX (archive of received emails) ──────────────────────────────────

  async function getMessages({ q = '', filter = 'all', limit = 50, offset = 0 } = {}) {
    const { data } = await apiClient().get('/messages', { params: { q: q || undefined, filter, limit, offset } })
    return data // { items, total, unread }
  }

  async function getUnreadCount() {
    const { data } = await apiClient().get('/messages/unread')
    return data.unread
  }

  async function getMessage(id) {
    const { data } = await apiClient().get(`/messages/${id}`)
    return data
  }

  async function setMessageRead(id, read) {
    await apiClient().patch(`/messages/${id}`, { read })
  }

  async function deleteMessage(id) {
    await apiClient().delete(`/messages/${id}`)
  }

  async function markAllMessagesRead() {
    const { data } = await apiClient().post('/messages/read-all')
    return data.updated
  }

  async function deleteMessages(ids) {
    const { data } = await apiClient().post('/messages/delete', { ids })
    return data.deleted
  }

  async function downloadAttachment(id, idx) {
    const { data } = await apiClient().get(`/messages/${id}/attachments/${idx}`, { responseType: 'blob' })
    return data
  }

  // ── SENT (history of emails sent through mailias) ───────────────────────

  async function getSent({ q = '', limit = 50, offset = 0 } = {}) {
    const { data } = await apiClient().get('/sent', { params: { q: q || undefined, limit, offset } })
    return data // { items: [{ id, createdAt, from, to, replyTo, subject, body, attachmentCount }], total }
  }

  async function deleteSentItem(id) {
    await apiClient().delete(`/sent/${id}`)
  }

  return {
    getAliases,
    createAlias,
    toggleAlias,
    updateAliasDestination,
    setAliasVia,
    getConfig,
    deleteAlias,
    sendEmail,
    getMessages,
    getUnreadCount,
    getMessage,
    setMessageRead,
    deleteMessage,
    markAllMessagesRead,
    deleteMessages,
    downloadAttachment,
    getSent,
    deleteSentItem,
  }
}