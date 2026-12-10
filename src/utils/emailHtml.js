// Helpers that turn the rich editor's HTML into something email clients render
// faithfully: most clients strip <style> blocks and block data: images, so
// every visual rule is inlined and embedded images become cid: attachments.

const INLINE_STYLES = {
  p:          'margin:0',
  h1:         'margin:0 0 8px;font-size:26px;line-height:1.25;font-weight:700',
  h2:         'margin:0 0 8px;font-size:21px;line-height:1.3;font-weight:700',
  h3:         'margin:0 0 6px;font-size:17px;line-height:1.35;font-weight:700',
  blockquote: 'margin:4px 0 4px 2px;padding:2px 0 2px 12px;border-left:3px solid #d0d0d8;color:#555',
  pre:        'margin:6px 0;padding:12px 14px;background:#f4f4f6;border-radius:6px;font-family:Menlo,Consolas,monospace;font-size:13px;white-space:pre-wrap;word-break:break-word',
  ul:         'margin:4px 0;padding-left:26px',
  ol:         'margin:4px 0;padding-left:26px',
  li:         'margin:2px 0',
  table:      'border-collapse:collapse;margin:8px 0;width:auto',
  th:         'border:1px solid #d0d0d8;padding:6px 10px;background:#f4f4f6;text-align:left;vertical-align:top;font-weight:600',
  td:         'border:1px solid #d0d0d8;padding:6px 10px;vertical-align:top',
  hr:         'border:none;border-top:1px solid #dcdce2;margin:16px 0',
  a:          'color:#2563eb;text-decoration:underline',
  img:        'max-width:100%;height:auto',
}

const WRAPPER_STYLE = 'font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.55;color:#111111'

function mergeStyle(el, base) {
  const own = el.getAttribute('style') || ''
  // Element's own style (alignment, colour, size…) wins over the defaults.
  el.setAttribute('style', own ? `${base};${own}` : base)
}

function dataUrlParts(src) {
  const m = /^data:([^;,]+);base64,(.+)$/i.exec(src || '')
  return m ? { contentType: m[1].toLowerCase(), data: m[2] } : null
}

/**
 * Convert editor HTML into a full email HTML document.
 * Returns { html, inlineImages: [{ cid, filename, contentType, data }] }.
 */
export function toEmailHtml(editorHtml) {
  const doc = new DOMParser().parseFromString(`<body>${editorHtml}</body>`, 'text/html')
  const body = doc.body
  const inlineImages = []

  body.querySelectorAll('img').forEach((img, i) => {
    const parts = dataUrlParts(img.getAttribute('src'))
    if (parts) {
      const ext = (parts.contentType.split('/')[1] || 'png').replace('jpeg', 'jpg').replace(/\+.*$/, '')
      const cid = `img${i + 1}.${Date.now().toString(36)}@mailias`
      inlineImages.push({ cid, filename: `image-${i + 1}.${ext}`, contentType: parts.contentType, data: parts.data })
      img.setAttribute('src', `cid:${cid}`)
    }
    if (!img.getAttribute('alt')) img.setAttribute('alt', '')
  })

  // Empty paragraphs collapse to zero height in most clients — keep the blank line.
  body.querySelectorAll('p').forEach(p => {
    if (!p.textContent.trim() && !p.querySelector('img,br')) p.innerHTML = '<br>'
  })

  for (const [tag, style] of Object.entries(INLINE_STYLES)) {
    body.querySelectorAll(tag).forEach(el => mergeStyle(el, style))
  }
  // Inline code (not inside a code block)
  body.querySelectorAll('code').forEach(el => {
    if (el.closest('pre')) return
    mergeStyle(el, 'background:#f1f1f4;padding:1px 5px;border-radius:4px;font-family:Menlo,Consolas,monospace;font-size:0.92em')
  })
  // Paragraphs inside list items / cells / quotes shouldn't add spacing
  body.querySelectorAll('li > p, td > p, th > p').forEach(el => el.style.margin = '0')
  // Tables: give the attribute too (Outlook ignores CSS border-collapse sometimes)
  body.querySelectorAll('table').forEach(t => { t.setAttribute('cellpadding', '0'); t.setAttribute('cellspacing', '0') })
  body.querySelectorAll('a').forEach(a => { a.setAttribute('target', '_blank'); a.setAttribute('rel', 'noopener noreferrer') })

  const html = '<!DOCTYPE html><html><head><meta charset="utf-8">'
    + '<meta name="viewport" content="width=device-width,initial-scale=1"></head>'
    + `<body style="margin:0;padding:0"><div style="${WRAPPER_STYLE}">${body.innerHTML}</div></body></html>`
  return { html, inlineImages }
}

const BLOCK_TAGS = new Set(['P', 'DIV', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'BLOCKQUOTE', 'PRE', 'UL', 'OL', 'LI', 'TABLE', 'TR', 'HR'])

/** Plain-text alternative of editor HTML: keeps links, list markers and quotes. */
export function htmlToText(editorHtml) {
  const doc = new DOMParser().parseFromString(`<body>${editorHtml}</body>`, 'text/html')
  const out = []
  const nl = () => { const last = out.length ? out[out.length - 1] : '\n'; if (!last.endsWith('\n')) out.push('\n') }

  function walk(node, ctx) {
    if (node.nodeType === 3) { out.push(ctx.pre ? node.nodeValue : node.nodeValue.replace(/\s+/g, ' ')); return }
    if (node.nodeType !== 1) return
    const tag = node.tagName
    if (tag === 'BR') { out.push('\n'); return }
    if (tag === 'IMG') { out.push(node.getAttribute('alt') ? `[${node.getAttribute('alt')}]` : '[image]'); return }
    if (tag === 'HR') { out.push('\n----------\n'); return }

    // The first paragraph of a list item / table cell continues its marker line
    const inline = tag === 'P' && !node.previousElementSibling && ['LI', 'TD', 'TH'].includes(node.parentElement?.tagName)
    const block = BLOCK_TAGS.has(tag) && !inline
    if (block) nl()
    // Empty paragraph = a blank line in the editor
    if (tag === 'P' && !node.textContent.trim() && !node.querySelector('img')) { out.push('\n'); return }

    if (tag === 'LI') {
      const parent = node.parentElement
      if (parent?.tagName === 'OL') {
        const start = parseInt(parent.getAttribute('start') || '1', 10)
        out.push(`${'  '.repeat(ctx.depth)}${start + [...parent.children].indexOf(node)}. `)
      } else out.push(`${'  '.repeat(ctx.depth)}- `)
    }
    if (tag === 'TD' || tag === 'TH') { if (node.previousElementSibling) out.push(' | ') }

    const next = {
      ...ctx,
      pre: ctx.pre || tag === 'PRE',
      depth: tag === 'UL' || tag === 'OL' ? ctx.depth + (node.parentElement?.closest('ul,ol') ? 1 : 0) : ctx.depth,
    }

    if (tag === 'BLOCKQUOTE') {
      const start = out.length
      node.childNodes.forEach(c => walk(c, next))
      const inner = out.splice(start).join('').replace(/^\n+|\n+$/g, '')
      out.push(inner.split('\n').map(l => l ? `> ${l}` : '>').join('\n'), '\n')
      return
    }

    node.childNodes.forEach(c => walk(c, next))

    if (tag === 'A') {
      const href = node.getAttribute('href') || ''
      const text = node.textContent.trim()
      if (href && !href.startsWith('mailto:') && href !== text) out.push(` (${href})`)
    }
    if (block) nl()
  }

  doc.body.childNodes.forEach(c => walk(c, { pre: false, depth: 0 }))
  return out.join('')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{4,}/g, '\n\n\n')
    .replace(/^\n+|\s+$/g, '')
}

export function escapeHtml(s) {
  return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))
}

/** Plain text → editor HTML (one paragraph per line), safely escaped. */
export function textToHtml(text) {
  return String(text || '').replace(/\r\n?/g, '\n').split('\n')
    .map(line => `<p>${escapeHtml(line)}</p>`).join('')
}
