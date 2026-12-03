/**
 * Moves plain-forward aliases to the inbound Worker. Run inside the container:
 *   docker exec mailias-backend node migrate-aliases.mjs                    dry run
 *   docker exec mailias-backend node migrate-aliases.mjs --apply --only a@d one alias
 *   docker exec mailias-backend node migrate-aliases.mjs --apply            all
 *   docker exec mailias-backend node migrate-aliases.mjs --rollback FILE    restore
 * Only aliases forwarding to RELAY_DESTINATION are touched, since that is
 * where the Worker relays. Original rules are saved next to the database.
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

const { CF_API_TOKEN, CF_ZONE_ID, INBOUND_WORKER, RELAY_DESTINATION, DB_PATH = './data/mailias.db' } = process.env
const BASE = `https://api.cloudflare.com/client/v4/zones/${CF_ZONE_ID}/email/routing/rules`
const args = process.argv.slice(2)
const option = name => { const i = args.indexOf(name); return i === -1 ? null : args[i + 1] }

async function cf(method, path, body) {
  const res = await fetch(BASE + path, {
    method,
    headers: { Authorization: `Bearer ${CF_API_TOKEN}`, 'Content-Type': 'application/json' },
    body: body && JSON.stringify(body),
  })
  const data = await res.json()
  if (!data.success) throw new Error(JSON.stringify(data.errors))
  return data
}

const put = (r, actions) => cf('PUT', `/${r.tag}`, {
  name: r.name, enabled: r.enabled, priority: r.priority, matchers: r.matchers, actions,
})

async function run(rules, actionsFor) {
  let failed = 0
  for (const r of rules) {
    try {
      await put(r, actionsFor(r))
      console.log('ok    ', r.matchers[0].value)
    } catch (e) {
      failed++
      console.error('FAILED', r.matchers[0].value, e.message)
    }
    await new Promise(resolve => setTimeout(resolve, 300)) // stay below the API rate limit
  }
  console.log(`${rules.length - failed} updated, ${failed} failed`)
  process.exitCode = failed ? 1 : 0
}

const rollbackFile = option('--rollback')
if (rollbackFile) {
  await run(JSON.parse(readFileSync(rollbackFile, 'utf8')), r => r.actions)
} else {
  if (!RELAY_DESTINATION) throw new Error('RELAY_DESTINATION is not set')
  const all = []
  for (let page = 1; ; page++) {
    const { result } = await cf('GET', `?page=${page}&per_page=50`)
    all.push(...result)
    if (result.length < 50) break
  }
  const only = option('--only')?.toLowerCase()
  const forwards = all.filter(r => r.matchers?.[0]?.type === 'literal' && r.actions?.[0]?.type === 'forward')
  const rules = forwards.filter(r =>
    r.actions[0].value.length === 1 && r.actions[0].value[0].toLowerCase() === RELAY_DESTINATION.toLowerCase()
    && (!only || r.matchers[0].value.toLowerCase() === only))
  console.log(`${all.length} rules, ${forwards.length} forwards, ${rules.length} to migrate`)
  if (args.includes('--apply')) {
    if (!INBOUND_WORKER) throw new Error('INBOUND_WORKER is not set')
    const file = join(dirname(DB_PATH), `rules-backup-${Date.now()}.json`)
    writeFileSync(file, JSON.stringify(rules, null, 2))
    console.log('backup:', file)
    await run(rules, () => [{ type: 'worker', value: [INBOUND_WORKER] }])
  } else console.log('dry run, nothing changed')
}
