import schema from './schema.sql'
import {icons} from './icons.mjs'
import {check, day, month, string, integer, Invalid, normalize, serviceName, sync} from './sync.mjs'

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

const sum = rows => rows.reduce((total,row)=>total+row.amount,0)

function subscriptions(entries,previous) {
  const items = entries.filter(e=>e.flow==='expense' && e.category==='サブスク')
  function group(rows) {
    const groups = new Map()
    for (const row of rows) {
      const memo = serviceName(row.memo) || row.memo.trim() || '名称未入力'
      const key = normalize(memo)
      if (!groups.has(key)) groups.set(key,{memo,amount:0,items:[]})
      const group = groups.get(key)
      group.amount += row.net
      group.items.push(row)
    }
    return groups
  }
  const now = group(items), before = group(previous)
  const services = [], increased = [], stopped = []
  for (const [key,row] of now) {
    const prior = before.get(key)?.amount ?? null
    const {memo,amount} = row
    const change = prior===null?'新規':amount>prior?'増額':amount<prior?'減額':'継続'
    services.push({...row,previous:prior,change})
    if (prior===null || amount>prior) increased.push({memo,amount,previous:prior})
  }
  for (const [key,{memo,amount,items}] of before) if (!now.has(key)) {
    stopped.push({memo,amount})
    services.push({memo,amount:0,previous:amount,change:'停止候補',items})
  }
  return {items,total:sum(services),services,increased,stopped}
}

async function snapshot(db, selected) {
  const today = new Date(Date.now()+9*3600000).toISOString().slice(0,10)
  const m = selected === undefined ? today.slice(0,7) : month(selected)
  const [balances,holdings,entries,totals,budgets,categories,manual,trend,previous,movements] = await db.batch([
    db.prepare('SELECT * FROM balances WHERE day=(SELECT max(day) FROM balances) ORDER BY amount DESC'),
    db.prepare('SELECT * FROM holdings ORDER BY amount DESC'),
    db.prepare('SELECT * FROM spending_v3 WHERE substr(day,1,7)=? ORDER BY day DESC,id DESC').bind(m),
    db.prepare(`SELECT substr(day,1,7) month, flow kind, category, sum(net) amount FROM spending_v3
      WHERE substr(day,1,7) IN (?,strftime('%Y-%m',?||'-01','-1 month'))
      GROUP BY 1,2,3 ORDER BY amount DESC`).bind(m,m),
    db.prepare('SELECT * FROM budgets WHERE month=? ORDER BY amount DESC').bind(m),
    db.prepare("SELECT DISTINCT flow kind,category FROM spending_v3 UNION SELECT 'expense',category FROM budgets WHERE category!='未分類'"),
    db.prepare('SELECT * FROM manual_balances ORDER BY id'),
    db.prepare(`WITH RECURSIVE months(m,n) AS (
      SELECT ?,1 UNION ALL SELECT strftime('%Y-%m',m||'-01','-1 month'),n+1 FROM months WHERE n<6
    ) SELECT m AS month,coalesce(sum(net),0) AS amount FROM months
      LEFT JOIN spending_v3 ON substr(day,1,7)=m AND flow='expense'
      GROUP BY m ORDER BY m`).bind(m),
    db.prepare(`SELECT memo,net,day,kind FROM spending_v3 WHERE flow='expense' AND category='サブスク'
      AND substr(day,1,7)=strftime('%Y-%m',?||'-01','-1 month')`).bind(m),
    db.prepare("SELECT count(*) n FROM ledger_v3 WHERE kind='transfer' AND substr(day,1,7)=?").bind(m)
  ])
  const husband = sum(balances.results), wife = sum(manual.results)
  return {transfers:movements.results[0].n,assets:{husband,wife,total:husband+wife},manualBalances:manual.results,
    trend:trend.results,subscriptions:subscriptions(entries.results,previous.results),
    today, month:m, balances:balances.results, holdings:holdings.results,
    entries:entries.results, totals:totals.results, budgets:budgets.results, categories:categories.results}
}

async function save(db, path, b) {
  if (path === '/api/delete') {
    return db.prepare('DELETE FROM entries WHERE id=? AND author IS NOT NULL').bind(integer(b.id,1)).run()
  }
  if (path === '/api/balance' && b.delete === true)
    return db.prepare('DELETE FROM manual_balances WHERE id=?').bind(integer(b.id,1)).run()
  const amount = integer(b.amount, path === '/api/entry' ? 1 : 0)
  check(amount <= 999999999999)
  if (path === '/api/balance') {
    check(b.person === undefined || b.person === '妻')
    const label = string(b.label,60).trim()
    if ('id' in b) return db.prepare('UPDATE manual_balances SET label=?,amount=?,updated=CURRENT_TIMESTAMP WHERE id=?')
      .bind(label,amount,integer(b.id,1)).run()
    return db.prepare("INSERT INTO manual_balances(person,label,amount) VALUES('妻',?,?)").bind(label,amount).run()
  }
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
    const icon = icons[path]
    if (icon) {
      if (request.method !== 'GET' && request.method !== 'HEAD') return reply(405, undefined, {Allow:'GET, HEAD'})
      const body = request.method === 'HEAD' ? null : Uint8Array.from(atob(icon), c=>c.charCodeAt(0))
      return new Response(body, {headers:{
        'Content-Type':'image/png', 'Cache-Control':'no-store', 'X-Content-Type-Options':'nosniff'
      }})
    }
    const importing = path === '/api/sync'
    if (!path.startsWith('/api/')) return env.ASSETS.fetch(request)
    if (!['/api/sync','/api/data','/api/entry','/api/delete','/api/budget','/api/balance'].includes(path)) return reply(404)
    if (request.method !== 'POST') return reply(405)
    try {
      if (importing) {
        if (!env.SYNC_TOKEN?.trim() || !await matches(request.headers.get('Authorization') || '', 'Bearer '+env.SYNC_TOKEN)) return reply(401)
      } else if (request.headers.get('Origin') !== url.origin) return reply(403)
      await initialize(env.DB)
      if (request.headers.get('Content-Type')?.split(';')[0].trim() !== 'application/json') return reply(415)
      const max = importing ? 4*1024*1024 : 8192
      if (+request.headers.get('Content-Length') > max) return reply(413)
      const raw = await request.text()
      if (raw.length > max) return reply(413)
      const body = JSON.parse(raw)
      check(body && typeof body === 'object' && !Array.isArray(body))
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
