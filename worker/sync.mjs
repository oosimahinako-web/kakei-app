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

export const normalize = value => value.normalize('NFKC').toLowerCase().trim().replace(/\s+/g,' ')

const rules = [
  ['家賃', /家賃|賃料|管理費|共益費|住宅ローン/],
  ['光熱費', /電気|電力|水道|光熱|ガス(?!ト|タ|ソリン)/],
  ['サブスク', /netflix|spotify|amazon.*(?:prime|プライム)|アマゾン.*プライム|prime video|apple\s*\.com\s*\/\s*bill|itunes|apple\s*(?:music|tv\+|one|課金)|google\s*(?:\*|play|one|課金)|youtube|adobe|microsoft|claude|anthropic|chat\s*gpt|openai|nintendo|disney|hulu|u[- ]?next|dazn|\bhbo\b|dropbox|notion|evernote|icloud|playstation|xbox|kindle\s*unlimited|audible|nhk|放送視聴料|サブスク/],
  ['通信費', /携帯|スマホ|インターネット|プロバイダ|ドコモ|docomo|\bau\b|ソフトバンク|softbank|楽天モバイル|ntt|光回線|wi[- ]?fi|通信費/],
  ['外食', /外食|レストラン|カフェ|居酒屋|食堂|マクドナルド|スターバックス|すき家|吉野家|松屋|サイゼリヤ|ガスト|デリバリー|uber\s*eats|出前館|たこやき|たこ焼|ラーメン|寿司|焼肉|うどん|そば|丼|バーガー|ピザ|焼鳥|餃子/],
  ['食料品', /スーパー(?!銭湯|ホテル)|コンビニ|食品|食料品|青果|精肉|鮮魚|弁当|惣菜|パン屋|ベーカリー|米穀|酒販/],
  ['日用品', /ドラッグストア|日用品|ホームセンター|ダイソー|セリア|無印良品|ニトリ|イヤホン|充電器|ケーブル|家電|文具|雑貨/],
  ['旅行', /ホテル|旅行|航空|新幹線|jr.*(?:長距離|特急|えきねっと)|じゃらん|楽天トラベル|booking|airbnb/],
  ['税・社会保障', /税|年金|保険料|国民健康保険|社会保障/],
  ['交通', /電車|バス|タクシー|ガソリン|駐車場|高速|\betc\b|自動車|交通|\bjr\b/],
  ['医療', /病院|薬局|医療|歯科|眼科|クリニック/],
  ['衣服・美容', /衣服|美容|理容|ユニクロ|\bgu\b|化粧品/],
  ['教育・書籍', /書籍|新聞|雑誌|kindle|教育|習い事/],
  ['趣味・娯楽', /ゲーム|映画|音楽|競馬|パチンコ|カラオケ|趣味|娯楽/],
  ['その他', /現金|カード|電子マネー|\batm\b|振込手数料/]
]
const matchCategory = text => rules.find(([,pattern])=>pattern.test(text))?.[0]

function classify(memo, category, subcategory) {
  const original = normalize(category), sub = normalize(subcategory)
  const direct = matchCategory(memo)
  const fallback = matchCategory(sub) || (original.startsWith('住宅') ? '家賃' :
    matchCategory(original) || (original==='食費' ? '食料品' : original==='未分類' ? '未分類' : 'その他'))
  // 通常の買い物は元の分類がサブスクでも定期課金扱いしない。
  if (/amazon|アマゾン/.test(memo) && !/prime|プライム|kindle\s*unlimited|audible/.test(memo))
    return direct==='サブスク' || fallback==='サブスク' ? 'その他' : direct || fallback
  return direct || fallback
}

function reclassify(entries) {
  const candidates = new Map()
  for (const row of entries) {
    const [date,kind,amount,category,sub,memo] = row
    if (kind!=='expense') continue
    const name = normalize(memo)
    row[3] = classify(name,category,sub)
    // 用途が判明した支出、物販、決済手段だけの摘要は同額でも対象外。
    if (!['その他','未分類'].includes(row[3]) || amount<100 || amount>30000 ||
        name.length<4 || !/\p{L}/u.test(name) ||
        /amazon|アマゾン|apple|google|振込|手数料|チャージ|決済|カード|現金|atm|電子マネー|購入|引落/.test(name)) continue
    const key = amount+' '+name
    if (!candidates.has(key)) candidates.set(key,{months:new Set(),rows:[]})
    const group = candidates.get(key)
    group.months.add(date.slice(0,7))
    group.rows.push(row)
  }
  for (const {months,rows} of candidates.values())
    if (months.size>=2) for (const row of rows) row[3]='サブスク'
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
  reclassify(entries)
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
