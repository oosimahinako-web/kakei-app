export class Invalid extends Error {}
export function check(ok) {
  if (!ok) throw new Invalid()
}

export function day(s) {
  check(typeof s === 'string' && /^\d{4}-\d\d-\d\d$/.test(s) &&
    Number.isFinite(Date.parse(s)) && new Date(s).toISOString().startsWith(s))
  return s
}

export function month(s) {
  check(typeof s === 'string')
  day(s + '-01')
  return s
}

export function string(s, limit = 2048, optional = false) {
  check(typeof s === 'string' && s.length <= limit && (optional || s.trim()))
  return s
}

export function integer(n, min = Number.MIN_SAFE_INTEGER) {
  check(Number.isSafeInteger(n) && n >= min)
  return n
}

function array(a) {
  check(Array.isArray(a))
  return a
}

function rows(payload, name, key = name) {
  const part = payload[name] ?? payload[key]
  check(part && !part.isError)
  return array(Array.isArray(part) ? part : (part.structuredContent ?? part)[key])
}

// D1 のクエリ数・バインド数を抑えるため、複数行を JSON で渡す。
// テーブル名と列名は下の固定値のみ。
function insert(db, batch, table, columns, values) {
  const fields = columns.split(',').map((_, i) => "json_extract(value,'$[" + i + "]')")
  const sql = 'INSERT INTO ' + table + '(' + columns + ') SELECT ' + fields.join(',') +
    ' FROM json_each(?) WHERE true ON CONFLICT DO NOTHING'
  for (let i = 0; i < values.length; i += 100) {
    batch.push(db.prepare(sql).bind(JSON.stringify(values.slice(i, i + 100))))
  }
}

export async function sync(db, payload) {
  check(!payload.isError)
  const p = payload.structuredContent ?? payload
  const entries = [], balances = [], holdings = [], summaries = []
  const dates = new Set(), summaryMonths = new Set(), txMonths = new Set()
  for (const t of rows(p, 'transactions')) {
    check(t && t.account && ['income','expense'].includes(t.type))
    txMonths.add(day(t.date).slice(0,7))
    entries.push([t.date, t.type, integer(t.amount, 0), string(t.category || '未分類',200),
      string(t.subcategory ?? '', 200, true), string(t.description, 2048, true),
      string(t.account.name), string(t.account.institution_name, 2048, true)])
  }
  // 明示した月は取引ゼロでも同期対象。指定がなければ取引のある月のみ。
  const months = p.months === undefined ? [...txMonths] : array(p.months).map(month)
  check([...txMonths].every(m => months.includes(m)))
  for (const b of rows(p, 'balances')) {
    check(b && !dates.has(day(b.date)))
    dates.add(b.date)
    for (const c of array(b.categories)) {
      check(c)
      const accounts = array(c.accounts ?? [])
      for (const a of accounts.length ? accounts : [{name:'内訳なし',amount:c.amount}]) {
        check(a)
        balances.push([b.date, string(c.name), string(a.name), integer(a.amount)])
      }
    }
  }
  for (const h of rows(p, 'holdings')) {
    check(h)
    holdings.push([string(h.account_name), string(h.institution_name,2048,true),
      string(h.asset_category), string(h.name), integer(h.current_value)])
  }
  for (const s of rows(p, 'summaries', 'household_summaries')) {
    check(s && !summaryMonths.has(month(s.month)))
    summaryMonths.add(s.month)
    for (const [kind, items] of [['expense',s.expenses], ['income',s.income]]) {
      for (const c of array(items)) {
        check(c)
        summaries.push([s.month, kind, string(c.category_name), integer(c.value_in_jpy)])
      }
    }
  }
  const batch = [
    db.prepare('DELETE FROM entries WHERE author IS NULL AND substr(day,1,7) IN (SELECT value FROM json_each(?))').bind(JSON.stringify(months)),
    db.prepare('DELETE FROM balances WHERE day IN (SELECT value FROM json_each(?))').bind(JSON.stringify([...dates])),
    db.prepare('DELETE FROM summaries WHERE month IN (SELECT value FROM json_each(?))').bind(JSON.stringify([...summaryMonths])),
    db.prepare('DELETE FROM holdings')
  ]
  insert(db,batch,'entries','day,kind,amount,category,subcategory,memo,account,institution',entries)
  insert(db,batch,'balances','day,category,account,amount',balances)
  insert(db,batch,'holdings','account,institution,category,name,amount',holdings)
  insert(db,batch,'summaries','month,kind,category,amount',summaries)
  check(batch.length <= 50)
  await db.batch(batch)
}
