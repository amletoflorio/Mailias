/**
 * mailias backend — Node.js HTTP adapter
 * Supports attachments via multipart/mixed MIME.
 */
import { createServer } from 'node:http'
import crypto from 'node:crypto'
import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { createRemoteJWKSet, jwtVerify } from 'jose'
import nodemailer from 'nodemailer'
import Database from 'better-sqlite3'
import { createMailbox } from './mailbox.js'

const PORT            = process.env.PORT          || 8787
const CF_API_TOKEN    = process.env.CF_API_TOKEN
const CF_ZONE_ID      = process.env.CF_ZONE_ID
const OIDC_ISSUER     = process.env.OIDC_ISSUER
const OIDC_JWKS       = process.env.OIDC_JWKS_URI
const ALLOWED_SUB     = process.env.ALLOWED_SUB
const INBOUND_SECRET  = process.env.INBOUND_SECRET
// Name of the Email Worker aliases are routed to. When unset, new aliases are
// plain forwards and nothing is captured.
const INBOUND_WORKER    = process.env.INBOUND_WORKER || ''
// Mailbox the Worker relays a backup copy to (same value as in its wrangler config)
const RELAY_DESTINATION = process.env.RELAY_DESTINATION || ''
const DB_PATH         = process.env.DB_PATH || './data/mailias.db'
const CF_API          = 'https://api.cloudflare.com/client/v4'

const JWKS = createRemoteJWKSet(new URL(OIDC_JWKS))

// ── STORAGE ──────────────────────────────────────────────────────────────────
mkdirSync(dirname(DB_PATH), { recursive: true })
const db = new Database(DB_PATH)
const mailbox = createMailbox(db)

// ── SENT STORE (history of emails sent through mailias) ──────────────────────
db.exec(`
  CREATE TABLE IF NOT EXISTS sent_items (
    id TEXT PRIMARY KEY,
    created_at INTEGER NOT NULL,
    from_alias TEXT,
    "to" TEXT,
    reply_to TEXT,
    subject TEXT,
    body TEXT,
    attachment_count INTEGER DEFAULT 0
  )
`)
// Migration: CC/BCC columns (added after initial release)
{
  const cols = db.prepare('PRAGMA table_info(sent_items)').all().map(c => c.name)
  if (!cols.includes('cc'))  db.exec('ALTER TABLE sent_items ADD COLUMN cc TEXT')
  if (!cols.includes('bcc')) db.exec('ALTER TABLE sent_items ADD COLUMN bcc TEXT')
  if (!cols.includes('body_html')) db.exec('ALTER TABLE sent_items ADD COLUMN body_html TEXT')
}

// Accepts "a@x.com, b@y.com" or ["a@x.com", ...]; returns a clean array of addresses
const EMAIL_RE = /^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+$/
function parseAddressList(v) {
  if (!v) return []
  const arr = Array.isArray(v) ? v : String(v).split(/[,;\n]/)
  return [...new Set(arr.map(a => String(a).trim()).filter(Boolean))]
}

async function authenticate(req) {
  const auth  = req.headers['authorization'] || ''
  const token = auth.replace('Bearer ', '').trim()
  if (!token) return null
  try {
    const { payload } = await jwtVerify(token, JWKS, { issuer: OIDC_ISSUER })
    // Pocket ID access token does not include email — we use sub instead
    if (ALLOWED_SUB && payload.sub !== ALLOWED_SUB) return null
    return payload
  } catch { return null }
}

async function cfRequest(method, path, body) {
  const res = await fetch(`${CF_API}${path}`, {
    method,
    headers: { Authorization: `Bearer ${CF_API_TOKEN}`, 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  })
  const data = await res.json().catch(() => null)
  if (!data?.success) {
    const detail = data?.errors?.map(e => `${e.message} (${e.code})`).join('; ') || `HTTP ${res.status}`
    throw new HttpError(502, `Cloudflare: ${detail}`)
  }
  return data
}

class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status }
}

function ruleToAlias(r) {
  const action = r.actions?.[0] || {}
  const viaWorker = action.type === 'worker'
  return {
    id: r.tag,
    alias: r.matchers?.[0]?.value || '',
    via: viaWorker ? 'worker' : 'forward',
    destination: viaWorker ? (RELAY_DESTINATION || action.value?.[0] || '') : (action.value?.[0] || ''),
    enabled: r.enabled,
  }
}

function ruleActions(via, destination) {
  if (via === 'worker') {
    if (!INBOUND_WORKER) throw new HttpError(400, 'INBOUND_WORKER is not configured')
    return [{ type: 'worker', value: [INBOUND_WORKER] }]
  }
  if (!destination) throw new HttpError(400, 'destination is required')
  return [{ type: 'forward', value: [destination] }]
}

// FRONTEND_URL must be set in .env, e.g. https://mailias.yourdomain.com
// Optionally add FRONTEND_URL_DEV=http://localhost:5173 for local development.
const ALLOWED_ORIGINS = [
  process.env.FRONTEND_URL,
  process.env.FRONTEND_URL_DEV,
].filter(Boolean)

function cors(res, req) {
  const origin = req?.headers?.['origin'] || ''
  const allowed = ALLOWED_ORIGINS.includes(origin) ? origin : ALLOWED_ORIGINS[0]
  res.setHeader('Access-Control-Allow-Origin',  allowed)
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PATCH,DELETE,OPTIONS')
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type,Authorization')
  res.setHeader('Vary', 'Origin')
}

function send(res, status, data, req) {
  cors(res, req)
  res.writeHead(status, { 'Content-Type': 'application/json' })
  res.end(JSON.stringify(data))
}

async function readBody(req) {
  return new Promise(resolve => {
    let body = ''
    req.on('data', c => body += c)
    req.on('end', () => { try { resolve(JSON.parse(body)) } catch { resolve({}) } })
  })
}

function buildRawEmail({ from, to, subject, body, replyTo, attachments = [] }) {
  const CRLF = '\r\n'
  if (!attachments.length) {
    return [
      `From: ${from}`, `To: ${to}`, `Subject: ${subject}`,
      replyTo ? `Reply-To: ${replyTo}` : null,
      'MIME-Version: 1.0', 'Content-Type: text/plain; charset=UTF-8', '', body,
    ].filter(l => l !== null).join(CRLF)
  }
  const boundary = `----=_Part_${Date.now()}_${Math.random().toString(36).slice(2)}`
  const parts = []
  parts.push([`--${boundary}`, 'Content-Type: text/plain; charset=UTF-8',
    'Content-Transfer-Encoding: quoted-printable', '', body].join(CRLF))
  for (const att of attachments) {
    parts.push([
      `--${boundary}`,
      `Content-Type: ${att.contentType}; name="${att.filename}"`,
      'Content-Transfer-Encoding: base64',
      `Content-Disposition: attachment; filename="${att.filename}"`,
      '', att.data.match(/.{1,76}/g).join(CRLF),
    ].join(CRLF))
  }
  parts.push(`--${boundary}--`)
  return [
    `From: ${from}`, `To: ${to}`, `Subject: ${subject}`,
    replyTo ? `Reply-To: ${replyTo}` : null,
    'MIME-Version: 1.0', `Content-Type: multipart/mixed; boundary="${boundary}"`,
    '', parts.join(CRLF),
  ].filter(l => l !== null).join(CRLF)
}

// Fetch all Email Routing rules, fully paginated.
async function fetchAllAliasRules() {
  let page = 1
  let allRules = []
  const PER_PAGE = 50
  while (true) {
    const data = await cfRequest('GET', `/zones/${CF_ZONE_ID}/email/routing/rules?page=${page}&per_page=${PER_PAGE}`)
    const rules = data.result || []
    allRules = allRules.concat(rules)
    const info = data.result_info || {}
    if (info.total_count && allRules.length >= info.total_count) break
    if (info.total_pages && page >= info.total_pages) break
    if (rules.length < PER_PAGE) break
    page++
  }
  return allRules
}

// ── SENT LOG ──────────────────────────────────────────────────────────────────
const MAX_LOGGED_HTML = 500 * 1024

function logSentItem({ from, to, cc = [], bcc = [], replyTo, subject, text, html, attachmentCount }) {
  // Inline (cid:) images are not stored: swap them for a small placeholder.
  let storedHtml = html
    ? html.replace(/<img\b[^>]*\bsrc\s*=\s*["']cid:[^"']*["'][^>]*>/gi, '<span style="color:#888">[image]</span>')
    : null
  if (storedHtml && storedHtml.length > MAX_LOGGED_HTML) storedHtml = null
  db.prepare(`
    INSERT INTO sent_items (id, created_at, from_alias, "to", cc, bcc, reply_to, subject, body, body_html, attachment_count)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    crypto.randomUUID(), Date.now(), from, to.join(', '),
    cc.length ? cc.join(', ') : null, bcc.length ? bcc.join(', ') : null,
    replyTo || null, subject, text.slice(0, 20000), storedHtml, attachmentCount,
  )
}

// Inline images posted by the editor: [{ cid, filename, contentType, data(base64) }]
function cleanInlineImages(list, html) {
  if (!html || !Array.isArray(list)) return []
  return list.filter(i =>
    i && typeof i.cid === 'string' && /^[\w.@-]{1,200}$/.test(i.cid) &&
    typeof i.data === 'string' && /^image\/[\w.+-]+$/i.test(i.contentType || '') &&
    html.includes(`cid:${i.cid}`))
}

// ── INBOUND CAPTURE (reply-by-forward feature) ───────────────────────────────
// A dedicated Cloudflare Worker receives the forward via Cloudflare Email
// Routing (env.email()), parses the MIME message and extracts the original
// sender/recipient from the quoted forward header block, then POSTs the
// clean JSON here. Auth is a shared secret header, not Bearer/JWT, since the
// caller is the Worker, not the browser. See inbound-worker/index.js.

function timingSafeEqualStr(a, b) {
  const bufA = Buffer.from(a || '')
  const bufB = Buffer.from(b || '')
  return bufA.length === bufB.length && bufA.length > 0 && crypto.timingSafeEqual(bufA, bufB)
}

const MAX_RAW = 40 * 1024 * 1024 // Cloudflare caps inbound messages at 25 MiB

async function readRaw(req) {
  const chunks = []
  let size = 0
  for await (const c of req) {
    size += c.length
    if (size > MAX_RAW) throw new HttpError(413, 'Message too large')
    chunks.push(c)
  }
  return Buffer.concat(chunks)
}

// Two payloads: message/rfc822 (an email received on an alias) or JSON (an
// email manually forwarded to the reply@ address).
async function handleInbound(req, res) {
  try {
    if (!INBOUND_SECRET) {
      console.warn('[inbound] INBOUND_SECRET not set in this container')
      res.writeHead(401); res.end(); return
    }
    if (!timingSafeEqualStr(req.headers['x-inbound-secret'] || '', INBOUND_SECRET)) {
      console.warn('[inbound] secret mismatch — check INBOUND_SECRET matches the Worker secret')
      res.writeHead(401); res.end(); return
    }

    if ((req.headers['content-type'] || '').startsWith('message/rfc822')) {
      await mailbox.storeRaw(await readRaw(req), {
        deliveryId: req.headers['x-delivery-id'],
        alias: req.headers['x-envelope-to'],
      })
    } else {
      mailbox.storeForwarded(await readBody(req))
    }

    res.writeHead(200, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify({ ok: true }))
  } catch (e) {
    console.error(e)
    res.writeHead(e.status || 500); res.end()
  }
}

createServer(async (req, res) => {
  const url  = new URL(req.url, 'http://localhost')
  const path = url.pathname

  // CORS preflight — always responds 204, no auth required
  if (req.method === 'OPTIONS') { cors(res, req); res.writeHead(204); res.end(); return }

  // Health check — no auth required
  if (path === '/health' && req.method === 'GET') {
    return send(res, 200, { ok: true }, req)
  }

  // Inbound capture Worker — no Bearer auth possible (it's the Worker calling,
  // not the browser), authenticity is verified via shared secret header instead
  if (path === '/inbound' && req.method === 'POST') {
    return handleInbound(req, res)
  }

  // All other routes require authentication
  const payload = await authenticate(req)
  if (!payload) { send(res, 401, { error: 'Unauthorized' }, req); return }

  try {
    if (path === '/aliases' && req.method === 'GET') {
      const allRules = await fetchAllAliasRules()
      const aliases = allRules
        .filter(r => r.matchers?.[0]?.type === 'literal')  // exclude catch-all rules
        .map(ruleToAlias)
        .sort((a, b) => a.alias.localeCompare(b.alias))    // ordine alfabetico
      return send(res, 200, aliases, req)
    }

    if (path === '/config' && req.method === 'GET') {
      return send(res, 200, { inboundEnabled: !!INBOUND_WORKER, relayDestination: RELAY_DESTINATION }, req)
    }

    if (path === '/aliases' && req.method === 'POST') {
      const { alias, destination, via } = await readBody(req)
      if (!alias) return send(res, 400, { error: 'alias is required' }, req)
      const { result } = await cfRequest('POST', `/zones/${CF_ZONE_ID}/email/routing/rules`, {
        name: alias, enabled: true,
        matchers: [{ type: 'literal', field: 'to', value: alias }],
        actions: ruleActions(via, destination),
      })
      return send(res, 201, ruleToAlias(result), req)
    }

    const matchId = path.match(/^\/aliases\/([^/]+)$/)
    if (matchId && req.method === 'PATCH') {
      const rulePath = `/zones/${CF_ZONE_ID}/email/routing/rules/${matchId[1]}`
      const updates = await readBody(req)
      const { result: rule } = await cfRequest('GET', rulePath)
      const { name, matchers, priority } = rule
      const patch = { name, matchers, priority, actions: rule.actions, enabled: rule.enabled }
      if (typeof updates.enabled === 'boolean') patch.enabled = updates.enabled
      if (updates.via || updates.destination) {
        patch.actions = ruleActions(updates.via, updates.destination || RELAY_DESTINATION)
      }
      const { result } = await cfRequest('PUT', rulePath, patch)
      return send(res, 200, ruleToAlias(result), req)
    }
    if (matchId && req.method === 'DELETE') {
      await cfRequest('DELETE', `/zones/${CF_ZONE_ID}/email/routing/rules/${matchId[1]}`)
      return send(res, 200, { deleted: true }, req)
    }

    // ── Mailbox ──────────────────────────────────────────────────────────────
    // GET /messages?q=&filter=all|unread|unreplied&limit=&offset=
    if (path === '/messages' && req.method === 'GET') {
      return send(res, 200, mailbox.list({
        q: (url.searchParams.get('q') || '').trim(),
        filter: url.searchParams.get('filter') || 'all',
        limit: Math.min(Math.max(parseInt(url.searchParams.get('limit')) || 50, 1), 200),
        offset: Math.max(parseInt(url.searchParams.get('offset')) || 0, 0),
      }), req)
    }
    if (path === '/messages/unread' && req.method === 'GET') {
      return send(res, 200, { unread: mailbox.unreadCount() }, req)
    }

    if (path === '/messages/read-all' && req.method === 'POST') {
      return send(res, 200, { updated: mailbox.markAllRead() }, req)
    }
    // POST /messages/delete { ids: [...] } — bulk delete of the selected emails
    if (path === '/messages/delete' && req.method === 'POST') {
      const { ids } = await readBody(req)
      if (!Array.isArray(ids) || !ids.length || ids.length > 1000 || !ids.every(i => typeof i === 'string'))
        return send(res, 400, { error: 'ids must be a non-empty array of strings' }, req)
      return send(res, 200, { deleted: mailbox.removeMany(ids) }, req)
    }

    const attMatch = path.match(/^\/messages\/([^/]+)\/attachments\/(\d+)$/)
    if (attMatch && req.method === 'GET') {
      const att = mailbox.attachment(attMatch[1], Number(attMatch[2]))
      if (!att) return send(res, 404, { error: 'Not found' }, req)
      cors(res, req)
      // Always a download, never rendered: the content comes from strangers
      res.writeHead(200, {
        'Content-Type': 'application/octet-stream',
        'Content-Disposition': 'attachment',
        'X-Content-Type-Options': 'nosniff',
        'Content-Length': att.data.length,
      })
      return res.end(att.data)
    }

    const msgMatch = path.match(/^\/messages\/([^/]+)$/)
    if (msgMatch && req.method === 'GET') {
      const msg = mailbox.get(msgMatch[1])
      return msg ? send(res, 200, msg, req) : send(res, 404, { error: 'Not found' }, req)
    }
    if (msgMatch && req.method === 'PATCH') {
      const { read } = await readBody(req)
      const found = mailbox.setRead(msgMatch[1], !!read)
      return found ? send(res, 200, { read: !!read }, req) : send(res, 404, { error: 'Not found' }, req)
    }
    if (msgMatch && req.method === 'DELETE') {
      mailbox.remove(msgMatch[1])
      return send(res, 200, { deleted: true }, req)
    }

    // POST /send — with attachment support
    if (path === '/send' && req.method === 'POST') {
      const { from, to: toRaw, cc: ccRaw, bcc: bccRaw, subject, body: text, html: htmlRaw, inlineImages: inlineRaw, replyTo, inReplyToId, attachments = [] } = await readBody(req)
      const html = typeof htmlRaw === 'string' && htmlRaw.trim() ? htmlRaw : undefined
      const inlineImages = cleanInlineImages(inlineRaw, html)
      const thread = mailbox.threadHeaders(inReplyToId)
      const to  = parseAddressList(toRaw)
      const cc  = parseAddressList(ccRaw)
      const bcc = parseAddressList(bccRaw)
      if (!from || !to.length || !subject || !text)
        return send(res, 400, { error: 'Missing fields: from, to, subject, body' }, req)
      const invalid = [...to, ...cc, ...bcc].filter(a => !EMAIL_RE.test(a))
      if (invalid.length)
        return send(res, 400, { error: `Invalid address: ${invalid.join(', ')}` }, req)

      // Option A: Resend
      if (process.env.RESEND_API_KEY) {
        const r = await fetch('https://api.resend.com/emails', {
          method: 'POST',
          headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            from, to, subject, text, html, reply_to: replyTo || from,
            cc:  cc.length  ? cc  : undefined,
            bcc: bcc.length ? bcc : undefined,
            headers: thread
              ? { 'In-Reply-To': thread.inReplyTo, References: thread.references }
              : undefined,
            attachments: attachments.length || inlineImages.length
              ? [
                  ...attachments.map(a => ({ filename: a.filename, content: a.data })),
                  ...inlineImages.map(i => ({ filename: i.filename, content: i.data, content_type: i.contentType, content_id: i.cid })),
                ]
              : undefined,
          }),
        })
        if (!r.ok) return send(res, 502, { error: `Resend error: ${await r.text()}` }, req)
        logSentItem({ from, to, cc, bcc, replyTo, subject, text, html, attachmentCount: attachments.length })
        if (inReplyToId) mailbox.markReplied(inReplyToId)
        return send(res, 200, { sent: true, via: 'resend' }, req)
      }

      // Option B: SMTP (nodemailer)
      if (process.env.SMTP_HOST) {
        const transport = nodemailer.createTransport({
          host: process.env.SMTP_HOST,
          port: parseInt(process.env.SMTP_PORT || '587'),
          secure: process.env.SMTP_SECURE === 'true',
          auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS },
        })
        await transport.sendMail({
          from, to, subject, text, html, replyTo: replyTo || from,
          cc:  cc.length  ? cc  : undefined,
          bcc: bcc.length ? bcc : undefined,
          ...thread,
          attachments: [
            ...attachments.map(a => ({
              filename: a.filename,
              content:  Buffer.from(a.data, 'base64'),
              contentType: a.contentType,
            })),
            ...inlineImages.map(i => ({
              filename: i.filename,
              content:  Buffer.from(i.data, 'base64'),
              contentType: i.contentType,
              cid: i.cid,
              contentDisposition: 'inline',
            })),
          ],
        })
        logSentItem({ from, to, cc, bcc, replyTo, subject, text, html, attachmentCount: attachments.length })
        if (inReplyToId) mailbox.markReplied(inReplyToId)
        return send(res, 200, { sent: true, via: 'smtp' }, req)
      }

      return send(res, 501, { error: 'Set RESEND_API_KEY or SMTP_HOST in .env' }, req)
    }

    // GET /sent?q=&limit=&offset= — history of emails sent through mailias, newest first.
    // q searches subject, recipient, sender alias, reply-to and body (case-insensitive).
    // Returns { items, total } where total is the number of matches for q.
    if (path === '/sent' && req.method === 'GET') {
      const q      = (url.searchParams.get('q') || '').trim()
      const limit  = Math.min(Math.max(parseInt(url.searchParams.get('limit'))  || 50, 1), 500)
      const offset = Math.max(parseInt(url.searchParams.get('offset')) || 0, 0)

      let where = ''
      const params = []
      if (q) {
        const terms = q.split(/\s+/).filter(Boolean).slice(0, 10)
        where = 'WHERE ' + terms.map(() =>
          `(subject LIKE ? ESCAPE '\\' OR "to" LIKE ? ESCAPE '\\' OR from_alias LIKE ? ESCAPE '\\' OR reply_to LIKE ? ESCAPE '\\' OR cc LIKE ? ESCAPE '\\' OR bcc LIKE ? ESCAPE '\\' OR body LIKE ? ESCAPE '\\')`
        ).join(' AND ')
        for (const term of terms) {
          const like = `%${term.replace(/[\\%_]/g, c => '\\' + c)}%`
          params.push(like, like, like, like, like, like, like)
        }
      }

      const total = db.prepare(`SELECT COUNT(*) AS n FROM sent_items ${where}`).get(...params).n
      const rows  = db.prepare(`SELECT * FROM sent_items ${where} ORDER BY created_at DESC LIMIT ? OFFSET ?`)
        .all(...params, limit, offset)
      const items = rows.map(r => ({
        id: r.id,
        createdAt: r.created_at,
        from: r.from_alias,
        to: r.to,
        cc: r.cc,
        bcc: r.bcc,
        replyTo: r.reply_to,
        subject: r.subject,
        body: r.body,
        html: r.body_html || null,
        attachmentCount: r.attachment_count,
      }))
      return send(res, 200, { items, total }, req)
    }

    // DELETE /sent/:id — remove a sent item from the history
    const sentMatch = path.match(/^\/sent\/([^/]+)$/)
    if (sentMatch && req.method === 'DELETE') {
      db.prepare('DELETE FROM sent_items WHERE id = ?').run(sentMatch[1])
      return send(res, 200, { deleted: true }, req)
    }

    send(res, 404, { error: 'Not found' }, req)
  } catch (e) {
    console.error(e)
    send(res, e.status || 500, { error: e.message }, req)
  }
}).listen(PORT, () => console.log(`mailias backend :${PORT}`))