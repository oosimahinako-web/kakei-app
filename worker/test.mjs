import test from 'node:test'
import assert from 'node:assert/strict'
import {DatabaseSync} from 'node:sqlite'
import {readFileSync} from 'node:fs'
import {registerHooks} from 'node:module'

const schema = readFileSync(new URL('schema.sql',import.meta.url),'utf8')
// Wrangler の Text ルールを Node でも再現する。
const hooks = registerHooks({
  load(url,context,next) {
    if (url === new URL('schema.sql',import.meta.url).href)
      return {format:'module',source:'export default '+JSON.stringify(schema),shortCircuit:true}
    return next(url,context)
  }
})
const {default:worker} = await import('./index.mjs')
hooks.deregister()
const origin = 'https://test.invalid'
async function setup(t) {
  const db = new DatabaseSync(':memory:')
  t.after(()=>db.close())
  const DB = {
    prepare(sql) {
      let args = []
      return {
        bind(...values){ args = values; return this },
        run(){ return {meta:db.prepare(sql).run(...args)} },
        all(){ return {results:db.prepare(sql).all(...args)} }
      }
    },
    batch(statements) {
      db.exec('BEGIN')
      try {
        const result = statements.map(s=>s.all())
        db.exec('COMMIT')
        return result
      } catch(e){ db.exec('ROLLBACK'); throw e }
    }
  }
  const env = {DB,SYNC_TOKEN:'sample'}
  async function post(route,body={},status=200,headers={}) {
    const request = new Request(origin+'/api/'+route,{method:'POST', headers:{
      Origin:origin,'Content-Type':'application/json', Authorization:'Bearer sample',
      ...headers
    },body:JSON.stringify(body)})
    const r = await worker.fetch(request,env)
    assert.equal(r.status,status)
    assert.match(r.headers.get('Cache-Control'),/no-store/)
    assert.equal(r.headers.get('Set-Cookie'),null)
    return r.json()
  }
  return {db,env,post,read:()=>post('data',{month:'2026-02'})}
}
const manual = {day:'2026-02-01',kind:'expense',amount:3,category:'テスト',author:'A'}
function fixture() {
  const tx = {date:manual.day,type:'expense',amount:7,category:'テスト',description:'例',
    account:{name:'例',institution_name:'架空'}}
  return {months:['2026-02'],transactions:[tx,{...tx}],
    balances:{structuredContent:{balances:[{date:tx.date,categories:[
      {name:'例',accounts:[{name:'A',amount:5}]},{name:'B',accounts:[],amount:-1}]}]}},
    holdings:[{account_name:'A',institution_name:'例',asset_category:'例',name:'例',current_value:1}],
    summaries:[{month:'2026-02',income:[],expenses:[{category_name:'例',value_in_jpy:9}]}]}
}

test('PINなしで通常APIが使え、同期だけSYNC_TOKENで保護される',async t=>{
  const {post,env,db}=await setup(t)
  await post('data')
  await post('entry',manual)
  for(const route of ['login','logout','unknown']) await post(route,{},404)
  await post('data',{},403,{Origin:'https://other.invalid'})
  await post('entry',manual,415,{'Content-Type':'text/plain'})
  await post('sync',fixture(),401,{Authorization:''})
  await post('sync',fixture(),401,{Authorization:'Bearer bad'})
  await post('sync',fixture())
  assert.ok(db.prepare('SELECT 1 FROM entries').get())
  delete env.SYNC_TOKEN
  await post('sync',fixture(),401)
  await post('data')
})

test('初期化の再実行と既存データ保持',async t=>{
  const {env,post,read}=await setup(t)
  await post('entry',manual)
  const before=await read()
  env.DB={...env.DB}
  assert.deepEqual(await read(),before)
})
test('再送、重複、月別置換、前月比、手入力と予算の保持',async t=>{
  const {post,read,db}=await setup(t)
  await post('entry',manual)
  await post('budget',{month:'2026-02',category:manual.category,amount:10})
  const prev=fixture()
  prev.months=['2026-01']
  prev.transactions=[{...prev.transactions[0],date:'2026-01-31'}]
  await post('sync',prev)
  for(let i=0;i<2;i++) await post('sync',fixture())
  const s=await read()
  assert.equal(s.entries.length,2)
  assert.equal(s.totals.length,3)
  assert.equal(s.entries.find(e=>e.author).category,manual.category)
  assert.equal(s.totals.filter(x=>x.month===s.month).reduce((n,x)=>n+x.amount,0),10)
  assert.equal(s.budgets.length,1)
  assert.equal(s.holdings.length,1)
  assert.deepEqual(s.balances.map(b=>b.amount),[5,-1])
  assert.equal(db.prepare('SELECT count(*) n FROM summaries').get().n,1)
  const id=s.entries.find(e=>!e.author).id
  await post('entry',{...manual,id},404)
  await post('delete',{id},404)
  await post('sync',{...fixture(),transactions:[]})
  assert.equal((await read()).entries.length,1)
  assert.equal((await post('data',{month:'2026-01'})).entries.length,1)
})
test('編集・削除・予算解除・入力検証',async t=>{
  const {post,read}=await setup(t)
  await post('entry',{...manual,day:'2026-02-29'},400)
  await post('entry',{...manual,amount:-1},400)
  await post('entry',manual)
  const id=(await read()).entries[0].id
  await post('entry',{...manual,id,kind:'income'})
  assert.equal((await read()).totals[0].kind,'income')
  await post('delete',{id})
  assert.equal((await read()).entries.length,0)
  for(const amount of [10,20,0]) await post('budget',{month:'2026-02',category:'例',amount})
  assert.deepEqual((await read()).budgets,[])
})
test('不完全な入力とDBエラーで以前のデータを保持',async t=>{
  const {db,post,read}=await setup(t)
  await post('sync',fixture())
  const before=await read()
  await post('sync',{...fixture(),months:[]},400)
  await post('sync',{...fixture(),holdings:{isError:true}},400)
  db.exec("CREATE TRIGGER fail BEFORE INSERT ON summaries BEGIN SELECT RAISE(ABORT,'test'); END")
  await post('sync',{...fixture(),transactions:[]},500)
  assert.deepEqual(await read(),before)
})
test('3か月分をまとめて再送',async t=>{
  const {post,read}=await setup(t)
  const f=fixture()
  f.months=['2026-02','2026-01','2025-12']
  f.transactions=f.months.flatMap(m=>Array.from({length:500},(_,i)=>({...f.transactions[0],date:m+'-01',description:String(i)})))
  await post('sync',f)
  await post('sync',f)
  assert.equal((await read()).entries.length,500)
})

import {runInNewContext} from 'node:vm'


test('匿名データで全タブの描画、検索、編集フォーム、月移動',async t=>{
  const {post}=await setup(t)
  await post('sync',fixture())
  await post('entry',{...manual,memo:'<i>架空</i>'})
  const nodes=new Map()
  const get=selector=>{
    if(!nodes.has(selector)) nodes.set(selector,{elements:{kind:{}},showModal(){this.open=true},close(){this.open=false},replaceChildren(){this.innerHTML=''}})
    return nodes.get(selector)
  }
  const context={
    document:{querySelector:get, querySelectorAll:()=>[],addEventListener(){}},
    window:{scrollTo(){}},
    fetch:async (url,options)=>{
      const route=url.slice(5)
      return Response.json(await post(route,{month:'2026-02',...JSON.parse(options.body)}))
    }
  }
  const run=source=>runInNewContext(source,context)
  await run(readFileSync(new URL('public/app.js',import.meta.url),'utf8'))
  assert.equal(get('#gate').hidden,true)
  assert.equal(get('#inside').hidden,false)
  assert.match(get('main').innerHTML,/総資産/)
  run("navigate('book')")
  assert.match(get('main').innerHTML,/カテゴリ別支出/)
  assert.match(get('#details').innerHTML,/&lt;i&gt;架空/)
  run("navigate('list')")
  get('#search').oninput({target:{value:'該当なし'}})
  assert.match(get('#details').innerHTML,/該当する明細はありません/)
  run("navigate('budget')")
  assert.match(get('main').innerHTML,/予算/)
  run("navigate('assets')")
  assert.match(get('main').innerHTML,/保有資産一覧/)
  run("navigate('add')")
  assert.match(get('dialog form').innerHTML,/手入力/)
  run("entry(data.entries.find(e=>e.author))")
  assert.match(get('dialog form').innerHTML,/明細を編集/)
  await run('refresh(move(-1))')
  assert.equal(run('month'),'2026-01')
})

test('妻の残高は同源のみ変更可能。再同期・編集・削除で他の残高や明細を保持',async t=>{
  const {post,read}=await setup(t)
  const item={label:'架空',amount:8}
  await post('balance',item,403,{Origin:'https://other.invalid'})
  for(const invalid of [{amount:-1},{amount:1.5},{label:' '},{person:'夫'}])
    await post('balance',{...item,...invalid},400)
  await post('entry',manual)
  await post('balance',item)
  await post('balance',{label:'例',amount:0})
  for(let i=0;i<2;i++)await post('sync',fixture())
  const s=await read()
  assert.deepEqual(s.assets,{husband:4,wife:8,total:12})
  const {id,person,updated}=s.manualBalances[0]
  assert.equal(person,'妻')
  assert.ok(updated)
  await post('balance',{id,label:'変更',amount:1})
  const after=await read()
  assert.equal(after.manualBalances[0].label,'変更')
  assert.equal(after.assets.total,5)
  await post('balance',{id,delete:true})
  await post('balance',{id,delete:true},404)
  assert.equal((await read()).manualBalances.length,1)
  assert.deepEqual((await read()).entries,s.entries)
})

test('説明優先、元分類の補完、通常購入・収入の除外、再同期で分類更新',async t=>{
  const {post,read}=await setup(t)
  const cases=[
    ['共益費','家賃'],['電力','光熱費'],['大阪ガス','光熱費'],['ガスト','外食'],
    ['Amazon.co.jp','その他'],['Amazon Prime','サブスク'],['APPLE.COM/BILL','サブスク'],
    ['Apple Store','その他'],['ＧＯＯＧＬＥ ＊ 例','サブスク'],['Google Store','その他'],
    ['Claude','サブスク'],['au','通信費'],['Wi-Fi','通信費'],['Uber Eats','外食'],
    ['コンビニ','食料品'],['ニトリ','日用品'],['ガソリン','交通'],['薬局','医療'],
    ['GU','衣服・美容'],['Kindle','教育・書籍'],['Kindle Unlimited','サブスク'],
    ['国民健康保険','税・社会保障'],['JR 新幹線','旅行'],['映画','趣味・娯楽'],
    ['ATM','その他'],['例1','家賃','住宅'],['例2','外食','食費','外食・カフェ'],
    ['例3','旅行','趣味・娯楽','旅行'],['例4','未分類','未分類'],
    ['例5','光熱費','水道・光熱費'],['例6','食料品','食費','食料品'],
    ['例7','医療','健康・医療'],['例8','教育・書籍','教養・教育']
  ]
  const f=fixture(),base=f.transactions[0]
  f.transactions=cases.map(([description,,category='テスト',subcategory])=>({...base,description,category,subcategory}))
  f.transactions.push({...base,type:'income',description:'Netflix'})
  await post('sync',f)
  const {entries}=await read()
  for(const [memo,category] of cases) assert.equal(entries.find(e=>e.memo===memo).category,category,memo)
  assert.equal(entries.find(e=>e.kind==='income').category,base.category)
  f.transactions.find(e=>e.description==='例1').category='交通費'
  await post('sync',f)
  assert.equal((await read()).entries.find(e=>e.memo==='例1').category,'交通')
})

test('同額検出は異なる月の正規化した摘要だけ。固定費・物販・範囲外は除外',async t=>{
  const {post,read}=await setup(t)
  const f=fixture(),base=f.transactions[0]
  f.months=['2026-01','2026-02']
  f.transactions=f.months.flatMap((m,i)=>[
    i?' ＡＢＣ  Club ':'abc club','家賃支払い','電気代支払','携帯電話料','住民税支払',
    'Amazon.co.jp','例外少額','例外高額','別額テスト','12345'
  ].map(description=>({...base,date:m+'-01',description,
    amount:description==='例外少額'?1:description==='例外高額'?99999:description==='別額テスト'?200+i:200})))
  for(const date of ['2026-02-01','2026-02-02'])f.transactions.push({...base,date,description:'同月のみ',amount:200})
  await post('sync',f)
  for(const month of f.months){
    const s=await post('data',{month})
    assert.equal(s.subscriptions.items.length,1)
    assert.match(s.subscriptions.items[0].memo,/club/i)
  }
})

test('年越しの6か月集計とサブスクの新規・合算増額・停止候補',async t=>{
  const {post}=await setup(t)
  for(const [day,memo,amount,kind='expense'] of [
    ['2025-07-01','対象外',9],['2025-08-01','期間内',2],
    ['2025-12-01','ＡＢＣ',4],['2025-12-02','終了',3],['2025-12-03','継続',2],
    ['2026-01-01','abc',2],['2026-01-02','ABC',3],['2026-01-03','新規',1],
    ['2026-01-04','継続',2],['2026-01-05','収入',9,'income']
  ])await post('entry',{...manual,day,memo,amount,kind,category:'サブスク'})
  const {subscriptions:s,trend,entries}=await post('data',{month:'2026-01'})
  assert.equal(entries.length,5)
  assert.deepEqual(trend.map(x=>x.amount),[2,0,0,0,9,8])
  assert.equal(s.total,8)
  assert.equal(s.items.length,4)
  assert.deepEqual(s.stopped,[{memo:'終了',amount:3}])
  assert.deepEqual(s.increased,[{memo:'新規',amount:1,previous:null},{memo:'ABC',amount:5,previous:4}])
})
