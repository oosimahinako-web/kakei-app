import schema from './schema.sql'
import {check, day, month, string, integer, Invalid, sync} from './sync.mjs'

const reply = (status, value = {ok:false}, headers = {}) => Response.json(value, {
  status, headers: {...headers, 'Cache-Control':'private, no-store', 'X-Content-Type-Options':'nosniff'}
})

const initialized = new WeakSet()
async function initialize(db) {
  if (initialized.has(db)) return
  // schema.sql は単純な DDL のみ。複数行の文も一文ずつ D1 に渡す。
  const sql = schema.replace(/^\s*--.*$/gm,'').split(';').map(s=>s.trim()).filter(Boolean)
  await db.batch(sql.map(s=>db.prepare(s)))
  initialized.add(db)
}

const digest = s => crypto.subtle.digest('SHA-256', new TextEncoder().encode(s))
async function matches(input, secret) {
  const [actual, expected] = await Promise.all([digest(input), digest(secret)])
  if (crypto.subtle.timingSafeEqual) return crypto.subtle.timingSafeEqual(actual,expected)
  const bytes = new Uint8Array(expected)
  return new Uint8Array(actual).reduce((diff,b,i) => diff | (b ^ bytes[i]), 0) === 0
}

const lifetime = 12*3600
const cookie = (token, age) => ({
  'Set-Cookie': `__Host-session=${token}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${age}`
})
// PIN 変更時には既存の Cookie も無効になる。
async function sessionKey(token, pin) {
  return btoa(String.fromCharCode(...new Uint8Array(await digest(token + ':' + pin))))
}

async function login(request, {DB,APP_PIN}, pin) {
  if (typeof pin !== 'string') return reply(400)
  const now = Date.now()
  const client = request.headers.get('CF-Connecting-IP') || 'local'
  const [,attempt] = await DB.batch([
    DB.prepare('DELETE FROM login_attempts WHERE expires<=?').bind(now),
    DB.prepare(`INSERT INTO login_attempts(client,attempts,expires) VALUES(?,1,?)
      ON CONFLICT(client) DO UPDATE SET attempts=attempts+1 WHERE attempts<5
      RETURNING attempts`).bind(client,now+600000)
  ])
  if (!attempt.results.length) return reply(429)
  if (!await matches(pin,APP_PIN)) return reply(401)
  const token = crypto.randomUUID()
  await DB.batch([
    DB.prepare('DELETE FROM login_attempts WHERE client=?').bind(client),
    DB.prepare('DELETE FROM app_sessions WHERE expires<=?').bind(now),
    DB.prepare('INSERT INTO app_sessions(digest,expires) VALUES(?,?)')
      .bind(await sessionKey(token,APP_PIN),now+lifetime*1000)
  ])
  return reply(200,{ok:true},cookie(token,lifetime))
}

async function snapshot(db, selected) {
  const today = new Date(Date.now()+9*3600000).toISOString().slice(0,10)
  const m = selected === undefined ? today.slice(0,7) : month(selected)
  const [balances,holdings,entries,totals,budgets,categories] = await db.batch([
    db.prepare('SELECT * FROM balances WHERE day=(SELECT max(day) FROM balances) ORDER BY amount DESC'),
    db.prepare('SELECT * FROM holdings ORDER BY amount DESC'),
    db.prepare('SELECT * FROM entries WHERE substr(day,1,7)=? ORDER BY day DESC,id DESC').bind(m),
    db.prepare(`SELECT substr(day,1,7) month, kind, category, sum(amount) amount FROM entries
      WHERE substr(day,1,7) IN (?,strftime('%Y-%m',?||'-01','-1 month'))
      GROUP BY 1,2,3 ORDER BY amount DESC`).bind(m,m),
    db.prepare('SELECT * FROM budgets WHERE month=? ORDER BY amount DESC').bind(m),
    db.prepare("SELECT DISTINCT kind,category FROM entries UNION SELECT 'expense',category FROM budgets")
  ])
  return {today, month:m, balances:balances.results, holdings:holdings.results,
    entries:entries.results, totals:totals.results, budgets:budgets.results, categories:categories.results}
}

async function save(db, path, b) {
  if (path === '/api/delete') {
    return db.prepare('DELETE FROM entries WHERE id=? AND author IS NOT NULL').bind(integer(b.id,1)).run()
  }
  const amount = integer(b.amount, path === '/api/budget' ? 0 : 1)
  check(amount <= 999999999999)
  if (path === '/api/budget') {
    const args = [month(b.month), string(b.category,200)]
    return amount
      ? db.prepare('INSERT OR REPLACE INTO budgets(month,category,amount) VALUES(?,?,?)').bind(...args,amount).run()
      : db.prepare('DELETE FROM budgets WHERE month=? AND category=?').bind(...args).run()
  }
  check(['expense','income'].includes(b.kind))
  const args = [day(b.day),b.kind,amount,string(b.category,60).trim(),
    string(b.memo ?? '',300,true).trim(),string(b.author,30).trim()]
  if ('id' in b) {
    return db.prepare(`UPDATE entries SET day=?,kind=?,amount=?,category=?,memo=?,author=?
      WHERE id=? AND author IS NOT NULL`).bind(...args,integer(b.id,1)).run()
  }
  return db.prepare(`INSERT INTO entries(day,kind,amount,category,memo,author,account,institution)
    VALUES(?,?,?,?,?,?,'現金','')`).bind(...args).run()
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url)
    const path = url.pathname
    const importing = path === '/api/sync'
    if (!path.startsWith('/api/')) return reply(404)
    if (!importing && !env.APP_PIN?.trim()) return reply(503)
    if (!['/api/sync','/api/login','/api/logout','/api/data','/api/entry','/api/delete','/api/budget'].includes(path)) return reply(404)
    if (request.method !== 'POST') return reply(405)
    try {
      if (importing) {
        if (!env.SYNC_TOKEN?.trim() || !await matches(request.headers.get('Authorization') || '', 'Bearer '+env.SYNC_TOKEN)) return reply(401)
      } else if (request.headers.get('Origin') !== url.origin) return reply(403)
      await initialize(env.DB)
      if (!importing && path !== '/api/login') {
        const token = request.headers.get('Cookie')?.match(/(?:^|;\s*)__Host-session=([a-f0-9-]{36})(?:;|$)/)?.[1]
        if (!token) return reply(401)
        const key = await sessionKey(token,env.APP_PIN)
        const session = await env.DB.prepare('SELECT 1 FROM app_sessions WHERE digest=? AND expires>?')
          .bind(key,Date.now()).all()
        if (!session.results.length) return reply(401)
        if (path === '/api/logout') {
          await env.DB.prepare('DELETE FROM app_sessions WHERE digest=?').bind(key).run()
          return reply(200,{ok:true},cookie('',0))
        }
      }
      if (request.headers.get('Content-Type')?.split(';')[0].trim() !== 'application/json') return reply(415)
      const max = importing ? 4*1024*1024 : 8192
      if (+request.headers.get('Content-Length') > max) return reply(413)
      const raw = await request.text()
      if (raw.length > max) return reply(413)
      const body = JSON.parse(raw)
      check(body && typeof body === 'object' && !Array.isArray(body))
      if (path === '/api/login') return await login(request,env,body.pin)
      if (importing) await sync(env.DB,body)
      else if (path === '/api/data') return reply(200,await snapshot(env.DB,body.month))
      else {
        const result = await save(env.DB,path,body)
        if (!result.meta.changes && path !== '/api/budget') return reply(404)
      }
      return reply(200,{ok:true})
    } catch (e) {
      return reply(e instanceof Invalid || e instanceof SyntaxError ? 400 : 500)
    }
  }
}
