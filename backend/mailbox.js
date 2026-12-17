/**
 * mailias mailbox — permanent archive of every email received on an alias.
 * Raw MIME arrives from the inbound Worker and is parsed here rather than on
 * Cloudflare's edge, where large attachments would exceed the CPU limit.
 */
import crypto from 'node:crypto'
import PostalMime from 'postal-mime'

const MAX_INLINE_IMAGE = 5 * 1024 * 1024

export function htmlToText(html) {
  return (html || '')
    .replace(/<(style|script|head|title)\b[\s\S]*?<\/\1>/gi, '')
    .replace(/<br\s*\/?>|<\/(p|div|tr|li|h[1-6])>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/gi, ' ').replace(/&lt;/gi, '<').replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"').replace(/&#0*39;|&apos;/gi, "'").replace(/&amp;/gi, '&')
    .replace(/[ \t]+/g, ' ').replace(/\n\s*\n\s*\n+/g, '\n\n')
    .trim()
}

const addressList = list =>
  (list || []).flatMap(a => a.group || [a]).map(a => a.address).filter(Boolean).join(', ')

export function createMailbox(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS messages (
      id TEXT PRIMARY KEY,
      created_at INTEGER NOT NULL,
      alias TEXT,
      from_addr TEXT,
      from_name TEXT,
      reply_to TEXT,
      to_header TEXT,
      cc_header TEXT,
      subject TEXT,
      message_id TEXT,
      refs TEXT,
      text TEXT,
      html TEXT,
      attachment_count INTEGER DEFAULT 0,
      read INTEGER DEFAULT 0,
      replied_at INTEGER
    );
    CREATE INDEX IF NOT EXISTS messages_created ON messages (created_at DESC);
    CREATE TABLE IF NOT EXISTS message_attachments (
      message_id TEXT NOT NULL,
      idx INTEGER NOT NULL,
      filename TEXT,
      content_type TEXT,
      content_id TEXT,
      inline INTEGER DEFAULT 0,
      size INTEGER,
      data BLOB,
      PRIMARY KEY (message_id, idx)
    );
  `)

  const insertMessage = db.prepare(`
    INSERT OR IGNORE INTO messages
      (id, created_at, alias, from_addr, from_name, reply_to, to_header, cc_header,
       subject, message_id, refs, text, html, attachment_count)
    VALUES
      (@id, @createdAt, @alias, @from, @fromName, @replyTo, @to, @cc,
       @subject, @messageId, @refs, @text, @html, @attachmentCount)
  `)
  const insertAttachment = db.prepare(`
    INSERT INTO message_attachments
      (message_id, idx, filename, content_type, content_id, inline, size, data)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `)

  // INSERT OR IGNORE on the delivery id makes Worker retries idempotent.
  const store = db.transaction((msg, attachments) => {
    const { changes } = insertMessage.run(msg)
    if (!changes) return false
    attachments.forEach((a, i) => insertAttachment.run(
      msg.id, i, a.filename, a.contentType, a.contentId, a.inline ? 1 : 0, a.data.length, a.data))
    return true
  })

  async function storeRaw(raw, { deliveryId, alias }) {
    const p = await PostalMime.parse(raw)
    const attachments = (p.attachments || []).map((a, i) => ({
      filename: a.filename || `attachment-${i + 1}`,
      contentType: a.mimeType || 'application/octet-stream',
      contentId: (a.contentId || '').replace(/^<|>$/g, '') || null,
      inline: a.disposition === 'inline' && !!a.contentId,
      data: typeof a.content === 'string' ? Buffer.from(a.content) : Buffer.from(a.content),
    }))
    return store({
      id: deliveryId || crypto.randomUUID(),
      createdAt: Date.now(),
      alias: (alias || '').toLowerCase(),
      from: p.from?.address || '',
      fromName: p.from?.name || '',
      replyTo: addressList(p.replyTo) || null,
      to: addressList(p.to),
      cc: addressList(p.cc) || null,
      subject: p.subject || '',
      messageId: p.messageId || null,
      refs: p.references || null,
      text: p.text || htmlToText(p.html),
      html: p.html || null,
      attachmentCount: attachments.filter(a => !a.inline).length,
    }, attachments)
  }

  // Manually forwarded email (reply@ address): only the fields the Worker
  // could recover from the quoted text are available.
  function storeForwarded({ originalFrom, originalFromName, originalTo, subject, text }) {
    return store({
      id: crypto.randomUUID(), createdAt: Date.now(),
      alias: (originalTo || '').toLowerCase(), from: originalFrom || '', fromName: originalFromName || '',
      replyTo: null, to: originalTo || '', cc: null, subject: subject || '',
      messageId: null, refs: null, text: text || '', html: null, attachmentCount: 0,
    }, [])
  }

  const summary = r => ({
    id: r.id, createdAt: r.created_at, alias: r.alias,
    from: r.from_addr, fromName: r.from_name, subject: r.subject,
    attachmentCount: r.attachment_count, read: !!r.read, repliedAt: r.replied_at,
  })

  const unreadCount = () => db.prepare('SELECT COUNT(*) AS n FROM messages WHERE read = 0').get().n

  function list({ q = '', filter = 'all', limit = 50, offset = 0 }) {
    const where = []
    const params = []
    if (filter === 'unread') where.push('read = 0')
    if (filter === 'unreplied') where.push('replied_at IS NULL')
    for (const term of q.split(/\s+/).filter(Boolean).slice(0, 10)) {
      const like = `%${term.replace(/[\\%_]/g, c => '\\' + c)}%`
      const cols = ['subject', 'from_addr', 'from_name', 'alias', 'text']
      where.push('(' + cols.map(c => `${c} LIKE ? ESCAPE '\\'`).join(' OR ') + ')')
      params.push(...cols.map(() => like))
    }
    const sql = where.length ? 'WHERE ' + where.join(' AND ') : ''
    const total = db.prepare(`SELECT COUNT(*) AS n FROM messages ${sql}`).get(...params).n
    const rows = db.prepare(`
      SELECT id, created_at, alias, from_addr, from_name, subject, attachment_count, read,
             replied_at, substr(text, 1, 200) AS snippet
      FROM messages ${sql} ORDER BY created_at DESC LIMIT ? OFFSET ?
    `).all(...params, limit, offset)
    return {
      items: rows.map(r => ({ ...summary(r), snippet: (r.snippet || '').replace(/\s+/g, ' ').trim() })),
      total,
      unread: unreadCount(),
    }
  }

  function get(id) {
    const r = db.prepare('SELECT * FROM messages WHERE id = ?').get(id)
    if (!r) return null
    const atts = db.prepare(`
      SELECT idx, filename, content_type, content_id, inline, size
      FROM message_attachments WHERE message_id = ? ORDER BY idx
    `).all(id)
    // Embedded images are referenced as cid:...; inline them as data: URIs so
    // the sandboxed viewer can show them without any network access.
    let html = r.html
    if (html) {
      for (const a of atts) {
        if (!a.content_id || !/^image\/[\w.+-]+$/.test(a.content_type) || a.size > MAX_INLINE_IMAGE) continue
        if (!html.includes(`cid:${a.content_id}`)) continue
        const { data } = db.prepare('SELECT data FROM message_attachments WHERE message_id = ? AND idx = ?').get(id, a.idx)
        html = html.replaceAll(`cid:${a.content_id}`, `data:${a.content_type};base64,${data.toString('base64')}`)
      }
    }
    return {
      ...summary(r), replyTo: r.reply_to, to: r.to_header, cc: r.cc_header, text: r.text, html,
      attachments: atts.filter(a => !a.inline)
        .map(a => ({ idx: a.idx, filename: a.filename, contentType: a.content_type, size: a.size })),
    }
  }

  const attachment = (id, idx) =>
    db.prepare('SELECT filename, data FROM message_attachments WHERE message_id = ? AND idx = ?').get(id, idx)

  const setRead = (id, read) =>
    db.prepare('UPDATE messages SET read = ? WHERE id = ?').run(read ? 1 : 0, id).changes > 0

  const markAllRead = () =>
    db.prepare('UPDATE messages SET read = 1 WHERE read = 0').run().changes

  const markReplied = id =>
    db.prepare('UPDATE messages SET replied_at = ?, read = 1 WHERE id = ?').run(Date.now(), id)

  const remove = db.transaction(id => {
    db.prepare('DELETE FROM message_attachments WHERE message_id = ?').run(id)
    db.prepare('DELETE FROM messages WHERE id = ?').run(id)
  })

  const removeMany = db.transaction(ids => {
    const delAtt = db.prepare('DELETE FROM message_attachments WHERE message_id = ?')
    const delMsg = db.prepare('DELETE FROM messages WHERE id = ?')
    let n = 0
    for (const id of ids) { delAtt.run(id); n += delMsg.run(id).changes }
    return n
  })

  // In-Reply-To / References keep the reply in the recipient's thread.
  function threadHeaders(id) {
    const r = id && db.prepare('SELECT message_id, refs FROM messages WHERE id = ?').get(id)
    if (!r?.message_id) return null
    return { inReplyTo: r.message_id, references: `${r.refs || ''} ${r.message_id}`.trim().replace(/\s+/g, ' ') }
  }

  return { storeRaw, storeForwarded, list, get, attachment, setRead, markAllRead, markReplied, remove, removeMany, threadHeaders, unreadCount }
}
