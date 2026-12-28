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

// 請求表記の揺れをサービス名に寄せる。同額の繰り返しやストア決済だけでは定期契約としない。
const services = [
  ['Netflix',/netflix|ネットフリックス/], ['U-NEXT',/u[- ]?next|ユ[ー―]ネクスト/],
  ['Claude',/claude|anthropic/], ['ChatGPT',/chat\s*gpt/],
  ['GitHub',/github/], ['J-Quants API',/ジェークオンツ エーピーアイ|j-quants api/],
  ['マネーフォワード ME',/マネーフォワード\s*me/], ['JRA-VAN',/jra-?van/],
  ['テレビ朝日ファンクラブ',/テレビ朝日ファンクラブ会費/],
  ['Disney+',/disney\+|google disney/], ['Google One',/google one/],
  ['Amazon Music Unlimited',/amazon music unlimited/], ['Kindle Unlimited',/kindle\s*unlimited/],
  ['Amazonプライム',/(?:amazon|アマゾン)\s*(?:prime|プライム)|prime video会費/],
  ['Nintendo Switch Online',/nintendo switch online/],
  ...['Spotify','Audible','Hulu','DAZN','Dropbox','YouTube Premium','Apple Music',
    'Apple TV+','iCloud+','Apple One','Microsoft 365','NHK'].map(s=>[s,normalize(s)])
]
function knownService(name) {
  return services.find(([,rule])=>typeof rule==='string'?name.includes(rule):rule.test(name))?.[0]
}

// MFの通信費で毎月複数回続く請求。個別サービスは特定できないため請求元でまとめる。
function storeBill(name) {
  if (/^apple[. ]com[ /]+bill$/.test(name)) return 'Appleの請求'
  if (name==='google play japan') return 'Googleの請求'
}
export function serviceName(memo) {
  const name = normalize(memo)
  return knownService(name) || storeBill(name)
}

// 店舗・商品を立地や決済手段より優先（ホテル内の薬局、競馬場内の飲食店など）。
const rules = [
  ['ふるさと納税', /さとふる|ふるさと納税/],
  ['日用品', /スギ薬局|ドラッグ|マツモトキヨシ|ココカラファイン|ドン・キホーテ|\bdcm\b|ホームセンター|ダイソー|セリア|無印良品|ニトリ|イヤホン|充電器|ケーブル|モバイルバッテリー|家電|文具|雑貨/],
  ['交通', /suica|サイクルコンビニ|タイムズカー|タイムズパーキング|株式会社未来都/],
  ['食料品', /業務ス[-ー]パ[-ー]|ライフ(?:土佐堀|阿波座)|阪急オアシス|セントラルスクエア|万代フレスポ|ビオラル|カルディ|肉のハナマサ|八百や|街のみなと|天然水|自販機|ジハンキ|ローソン|セブン-?イレブン|ファミリーマート|ミニストップ|ブ[-ー]ランジェリ|ブランジュリー|ホットクロス南堀江|ボ-ノベ-カリ|painduse|ワルダー|パティスリー/],
  ['外食', /oishi viet food|kasuya.*競馬場店|串太郎|昭和スタンド|穴場 天満店|麻辣世家|とりだん|どんがめ|ねりもん|タチノミ|下町バル|進化驀進|ツルカメハチバン|はいからや|鶏福|天神家|パンとエスプレッソ|ミスタ[-ー]ド[-ー]ナツ|食券券売機/],
  ['趣味・娯楽', /シネマ|imas project|nintendo|ムービック|ブシロード|ジャンカラ|温泉|jra指定席/],
  ['衣服・美容', /アーバンリサーチ/],
  ['旅行', /american air|ホテル|旅行|航空|新幹線|jr.*(?:長距離|特急|えきねっと)|じゃらん|楽天トラベル|booking|airbnb/],
  ['家賃', /家賃|賃料|管理費|共益費|住宅ローン/],
  ['光熱費', /電気代|電力|水道|光熱|ガス(?!ト|タ|ソリン)/],
  ['通信費', /携帯電話|インターネット|プロバイダ|ドコモ|docomo|\bau\b|ソフトバンク|softbank|楽天モバイル|ラクテンモバイル|日本通信|ntt|光回線|wi[- ]?fi|通信費/],
  ['外食', /外食|レストラン|カフェ|居酒屋|食堂|マクドナルド|スターバックス|すき家|吉野家|松屋(?!町)|サイゼリヤ|ガスト|デリバリー|uber\s*eats|出前館|たこやき|たこ焼|ラーメン|寿司|焼肉|うどん|そば|蕎麦|丼|バーガー|ピザ|焼鳥|餃子/],
  ['食料品', /スーパー(?!銭湯|ホテル)|コンビニ|食品|食料品|青果|精肉|鮮魚|弁当|惣菜|パン屋|ベーカリー|米穀|酒販/],
  ['日用品', /日用品/],
  ['税・社会保障', /税|年金|保険料|国民健康保険|社会保障/],
  ['交通', /電車|バス|タクシー|ガソリン|駐車場|高速|\betc\b|自動車|交通|\bjr\b|jr東日本/],
  ['医療', /病院|薬局|医療|歯科|眼科|クリニック/],
  ['衣服・美容', /衣服|美容|理容|ユニクロ|\bgu\b|化粧品/],
  ['教育・書籍', /書籍|新聞|雑誌|kindle|教育|習い事|書店|bookoff|^本$/],
  ['趣味・娯楽', /ゲーム|映画|音楽|競馬|パチンコ|カラオケ|趣味|娯楽/],
  ['その他', /\batm\b|振込手数料|振替手数料|chargespot|apple store|google store/]
]
const matchCategory = text => rules.find(([,pattern])=>pattern.test(text))?.[0]

export function classify(description, category='', subcategory='', type='expense', account={}) {
  const memo = normalize(description), original = normalize(category), sub = normalize(subcategory)
  const refund = type==='income' && memo.includes('返品')
  // 口座振替による料金支払い・家賃の振込・証券の配当は資金移動と区別する。
  // 口座種別が提供されない場合は摘要・元分類の明示的な移動表記だけを使う。
  const bank = /bank|銀行|預金/.test(normalize(String(account.type || account.institution_name || '')))
  const securities = /securities|証券/.test(normalize(String(account.type || account.institution_name || '')))
  if (!refund && (/^振替(?!手数料)|^口座振替$|口座間(?:移動|振替)|資金移動|証券.*(?:入金|送金|振込|振替)|(?:入金|送金|振込|振替).*証券/.test(memo)
      || [original,sub].includes('振替') || (bank && /自分名義口座へ送金/.test(memo))
      || (securities && /^(?:即時入金|入金|銀行口座へ出金)$/.test(memo)))) return '資金移動'
  // 投票先への支出と同じ相手からの入金を相殺。観戦チケットや情報サービスは別。
  if (/日本中央競馬会|ニ[ツッ]ポンチ[ユュ]ウオウケイバカイ|spat4|競馬(?:購入|払戻)|馬券(?:購入|払戻)|^jra(?:購入|払戻)?$/.test(memo)) return '競馬'
  if (type==='income' && !refund) {
    return memo.match(/給与|賞与|利息|ポイント|配当/)?.[0] || (original && original!=='未分類'?category:'収入')
  }
  if (/^(?:paypay|square|id|quicpay|nfc)(?:[ /・]+(?:paypay|square|id|quicpay|nfc))*$/.test(memo)) return '要確認'
  if (knownService(memo) || /サブスク/.test(memo)
      || (original==='通信費' && storeBill(memo))) return 'サブスク'
  // 施設名だけでもMFの具体的な分類を使う。店舗・商品が分かる場合はそちらを優先。
  const direct = matchCategory(memo)
  if (direct) return direct
  // 商品名のないAmazon返品は購入先が総合通販のため日用品を暫定値とする。
  // 同期範囲内で同じ摘要の購入カテゴリが一意なら下でそちらを優先する。
  if (refund && /amazon|アマゾン/.test(memo)) return '日用品'
  const source = matchCategory(sub) || (original.startsWith('住宅')?'家賃':matchCategory(original))
  if (source) return source
  if (original==='食費') return '食料品'
  if (/^amazon\.co\.jp$/.test(memo)) return 'その他'
  return ['', '未分類', '要確認', '現金・カード', '現金', 'カード'].includes(original)?'要確認':'その他'
}

const purchaseKey = memo => normalize(memo).replace(/返品|[\s:()]/g,'')
function matchRefunds(entries) {
  const purchases = new Map()
  for (const [,kind,,category,,memo] of entries) {
    if (kind!=='expense' || category==='資金移動') continue
    const key = purchaseKey(memo)
    if (!purchases.has(key)) purchases.set(key,new Set())
    purchases.get(key).add(category)
  }
  for (const row of entries) {
    if (row[1]!=='income' || !row[5].includes('返品')) continue
    const key = purchaseKey(row[5]), matches = purchases.get(key)
    if (key && matches?.size===1) row[3]=[...matches][0]
  }
}

export async function sync(db, payload) {
  check(!payload.isError)
  const p = payload.structuredContent ?? payload
  const entries = [], balances = [], holdings = [], summaries = []
  const dates = new Set(), summaryMonths = new Set(), txMonths = new Set()
  // 日付・金額・摘要が同じでも別の取引がある。明示的な取引IDだけで重複を判定。
  const seen = new Set()
  for (const t of rows(p, 'transactions')) {
    check(t && t.account && ['income','expense'].includes(t.type))
    txMonths.add(day(t.date).slice(0,7))
    const memo = string(t.description,2048,true), sub = string(t.subcategory ?? '',200,true)
    const account = string(t.account.name), institution = string(t.account.institution_name,2048,true)
    const category = classify(memo,string(t.category || '要確認',200),sub,t.type,t.account)
    const row = [t.date,t.type,integer(t.amount,0),category,sub,memo,account,institution]
    if (t.id != null && t.id !== '') {
      const key = JSON.stringify([institution,account,t.id])
      if (seen.has(key)) continue
      seen.add(key)
    }
    entries.push(row)
  }
  matchRefunds(entries)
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
