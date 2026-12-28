import test from 'node:test'
import assert from 'node:assert/strict'
import {DatabaseSync} from 'node:sqlite'
import {readFileSync} from 'node:fs'
import {registerHooks} from 'node:module'
import {icons} from './icons.mjs'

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
  const duplicate=fixture()
  for(const row of duplicate.transactions) row.id='fixture'
  for(let i=0;i<2;i++) await post('sync',duplicate)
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
    window:{scrollTo(){},addEventListener(){}},navigator:{},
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
    ['Amazon.co.jp','その他'],['Amazon Prime','サブスク'],['APPLE.COM/BILL','要確認'],
    ['Apple Store','その他'],['ＧＯＯＧＬＥ ＊ 例','要確認'],['Google Store','その他'],
    ['Claude','サブスク'],['au','通信費'],['Wi-Fi','通信費'],['Uber Eats','外食'],
    ['コンビニ','食料品'],['ニトリ','日用品'],['ガソリン','交通'],['薬局','医療'],
    ['GU','衣服・美容'],['Kindle','教育・書籍'],['Kindle Unlimited','サブスク'],
    ['国民健康保険','税・社会保障'],['JR 新幹線','旅行'],['映画','趣味・娯楽'],
    ['ATM','その他'],['例1','家賃','住宅'],['例2','外食','食費','外食・カフェ'],
    ['例3','旅行','趣味・娯楽','旅行'],['例4','要確認','未分類'],
    ['例5','光熱費','水道・光熱費'],['例6','食料品','食費','食料品'],
    ['例7','医療','健康・医療'],['例8','教育・書籍','教養・教育']
  ]
  const f=fixture(),base=f.transactions[0]
  f.transactions=cases.map(([description,,category='未分類',subcategory])=>({...base,description,category,subcategory}))
  f.transactions.push({...base,type:'income',description:'Netflix'})
  await post('sync',f)
  const {entries}=await read()
  for(const [memo,category] of cases) assert.equal(entries.find(e=>e.memo===memo).category,category,memo)
  assert.equal(entries.find(e=>e.kind==='income').category,base.category)
  f.transactions.find(e=>e.description==='例1').category='交通費'
  await post('sync',f)
  assert.equal((await read()).entries.find(e=>e.memo==='例1').category,'交通')
})

test('同額の繰り返しだけではサブスクにしない。固定費・物販も除外',async t=>{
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
    assert.equal(s.subscriptions.items.length,0)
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

test('純支出・収入・推移で返品と投票払戻を相殺。移動は件数のみ、同一税明細は保持',async t=>{
  const {post,read,db}=await setup(t)
  db.exec(schema+'CREATE UNIQUE INDEX mf_unique ON entries(day,amount,memo,account,institution) WHERE author IS NULL')
  const f=fixture(), {id,...base}=f.transactions[0]
  f.transactions=[
    ['Amazon テスト',9,'expense','書籍'],['Amazon テスト 返品',3,'income'],
    ['日本中央競馬会',5],['SPAT4',8,'income'],['振替 テスト',7],
    ['証券への送金',6],['口座間移動',8,'income'],['給与',9,'income'],
    ['地方税',2],['地方税',2],['口座振替 電気代',1]
  ].map(([description,amount,type='expense',category='未分類'])=>({...base,description,amount,type,category}))
  await post('sync',f)
  await post('sync',f)
  const s=await read()
  assert.equal(s.transfers,3)
  assert.equal(s.entries.length,8)
  assert.equal(s.trend.at(-1).amount,8)
  assert.deepEqual(Object.fromEntries(s.totals.map(x=>[x.category,x.amount])),{
    '教育・書籍':6,'趣味・娯楽':-3,'税・社会保障':4,'給与':9,'光熱費':1
  })
  assert.equal(s.entries.filter(e=>e.flow==='income').length,1)
  assert.equal(s.entries.find(e=>e.kind==='refund').net,-3)
  assert.equal(s.entries.find(e=>e.kind==='payout').net,-8)
})

test('施設の元分類、決済手段のみの保留、継続請求の集約',async t=>{
  const {post,read}=await setup(t)
  const f=fixture()
  const cases=[
    ['架空百貨店','衣服・美容','衣服','衣服・美容'],
    ['架空モール','食費','食費','食料品'],
    ['架空サービスエリア','食費','外食','外食'],
    ['架空空港ターミナル','日用品','日用品','日用品'],
    ['架空モール カフェ','日用品','日用品','外食'],
    ['PAYPAY','食費','外食','要確認'],['Square/iD','日用品','日用品','要確認'],
    ['OISHI VIET FOOD','未分類','未分類','外食'],
    ['APPLE COM BILL','通信費','その他通信費','サブスク'],
    ['APPLE.COM/BILL','通信費','','サブスク'],
    ['GOOGLE PLAY JAPAN','通信費','情報サービス','サブスク']
  ]
  f.transactions=cases.map(([description,category,subcategory],id)=>({...f.transactions[0],id,description,category,subcategory}))
  await post('sync',f)
  const {entries,subscriptions}=await read()
  for(const [memo,,,expected] of cases) assert.equal(entries.find(e=>e.memo===memo).category,expected,memo)
  assert.deepEqual(Object.fromEntries(subscriptions.services.map(s=>[s.memo,s.items.length])),{'Appleの請求':2,'Googleの請求':1})
})

test('商品・店舗を元分類より優先し、用途不明は要確認にする',async t=>{
  const {post,read}=await setup(t)
  const f=fixture()
  const cases=[
    ['架空青果','食料品'],['架空百貨店','要確認'],['架空モール','要確認'],
    ['架空カフェ','外食'],['架空市 さとふる','ふるさと納税'],['テストイヤホン','日用品'],
    ['スギ薬局 架空ホテル店','日用品'],['架空シネマ','趣味・娯楽'],['謎の摘要','要確認']
  ]
  f.transactions=cases.map(([description],id)=>({...f.transactions[0],id,description,category:'未分類',subcategory:'未分類'}))
  await post('sync',f)
  const {entries}=await read()
  for(const [memo,category] of cases)assert.equal(entries.find(e=>e.memo===memo).category,category)
  assert.doesNotMatch(JSON.stringify(entries),/未分類/)
})

test('サブスク表記揺れをまとめて返品を差し引き減額を判定',async t=>{
  const {post,read}=await setup(t)
  const f=fixture()
  f.months.push('2026-01')
  f.transactions=['Netflix テスト','ネットフリックス','Netflix 架空','Netflix 返品'].map((description,id)=>({
    ...f.transactions[0],description,id,date:id?manual.day:'2026-01-01',amount:id?2:5,type:id===3?'income':'expense'
  }))
  await post('sync',f)
  const {subscriptions:s}=await read()
  assert.equal(s.total,2)
  assert.equal(s.services.length,1)
  assert.equal(s.services[0].change,'減額')
  assert.equal(s.services[0].items.length,3)
})

const asset=name=>readFileSync(new URL('public/'+name,import.meta.url))
test('インストール案内は読み込み画面の前にあり、ホーム画面用の設定が揃う',()=>{
  const html=asset('index.html').toString()
  const banner=html.match(/<body>\s*<aside id="install-banner"[^>]*>([\s\S]*?)<\/aside>/)[1]
  assert.match(banner,/src="\/icon-192.png"/)
  assert.match(banner,/<button id="install-action"[^>]*>アプリにする<\/button>/)
  assert.match(banner,/id="install-close"/)
  for(const name of ['mobile-web-app-capable','apple-mobile-web-app-capable','apple-mobile-web-app-title','apple-mobile-web-app-status-bar-style']){
    assert.ok(html.includes('name="'+name+'"'))
  }
  const manifest=JSON.parse(asset('manifest.webmanifest'))
  for(const field of ['id','start_url','scope'])assert.equal(manifest[field],'/')
  for(const field of ['name','short_name','description','theme_color','background_color'])assert.ok(manifest[field])
  assert.equal(manifest.lang,'ja')
  for(const icon of manifest.icons){
    assert.equal(icon.type,'image/png')
    assert.equal(icon.purpose,'any')
  }
})

function installPage({navigator={},standalone=false,storage=new Map(),now=1000000000}={}){
  const events={},nodes={}
  const get=id=>nodes[id]??={hidden:true}
  runInNewContext(asset('app.js').toString(),{
    document:{querySelector:get,querySelectorAll:()=>[],addEventListener(){}},
    window:{
      matchMedia:query=>({matches:standalone && query==='(display-mode: standalone)'}),
      addEventListener(name,fn){events[name]=fn}
    },
    navigator,Date:{now:()=>now},
    localStorage:{getItem:key=>storage.get(key),setItem:(key,value)=>storage.set(key,value)},
    fetch:()=>new Promise(()=>{}) // データ取得を保留したまま操作する
  })
  return {events,banner:get('#install-banner'),action:get('#install-action'),steps:get('#install-steps'),close:get('#install-close')}
}

test('読み込み中にプロンプトを保持し、承認またはappinstalledで非表示にする',async()=>{
  for(const outcome of ['accepted','dismissed']){
    const {events,banner,action}=installPage()
    assert.equal(banner.hidden,false)
    const calls=[]
    events.beforeinstallprompt({preventDefault(){calls.push('prevent')},prompt(){calls.push('prompt')},userChoice:Promise.resolve({outcome})})
    assert.deepEqual(calls,['prevent'])
    await action.onclick()
    assert.deepEqual(calls,['prevent','prompt'])
    assert.equal(banner.hidden,outcome==='accepted')
    events.appinstalled()
    assert.equal(banner.hidden,true)
  }
})

test('端末ごとの手順を案内し、プロンプトの失敗時にも手順を表示する',async()=>{
  for(const navigator of [{userAgent:'iPhone'},{platform:'MacIntel',maxTouchPoints:5}]){
    const {steps,action}=installPage({navigator})
    assert.equal(steps.hidden,false)
    assert.match(steps.textContent,/共有ボタン.*ホーム画面に追加.*「追加」/)
    await action.onclick()
    assert.match(steps.textContent,/Safari/)
  }
  const android=installPage({navigator:{userAgent:'Android'}})
  await android.action.onclick()
  assert.equal(android.steps.hidden,false)
  assert.match(android.steps.textContent,/Chrome.*⋮.*ホーム画面に追加.*アプリをインストール/)
  const page=installPage()
  page.events.beforeinstallprompt({preventDefault(){},async prompt(){throw Error()}})
  await page.action.onclick()
  assert.equal(page.steps.hidden,false)
  assert.match(page.steps.textContent,/ブラウザ.*アプリをインストール/)
})

test('旧設定を無視し、閉じてから7日間とstandalone起動時は表示しない',()=>{
  const storage=new Map([['install-dismissed','1']])
  const now=1000000000
  const {banner,close}=installPage({storage,now})
  assert.equal(banner.hidden,false)
  close.onclick()
  assert.equal(banner.hidden,true)
  const expires=now+7*86400000
  assert.equal(installPage({storage,now:expires-1}).banner.hidden,true)
  assert.equal(installPage({storage,now:expires}).banner.hidden,false)
  assert.equal(installPage({standalone:true}).banner.hidden,true)
  assert.equal(installPage({navigator:{standalone:true}}).banner.hidden,true)
})

test('Workerはマニフェストの各URLで埋め込みPNGを指定寸法のまま配信する',async()=>{
  const manifest=JSON.parse(asset('manifest.webmanifest'))
  assert.equal(manifest.display,'standalone')
  for(const size of [192,512]){
    const path=manifest.icons.find(i=>i.sizes===size+'x'+size).src
    assert.equal(path,'/icon-'+size+'.png')
    const png=Buffer.from(icons[path],'base64')
    assert.equal(png.subarray(0,8).toString('hex'),'89504e470d0a1a0a')
    assert.equal(png.readUInt32BE(16),size)
    assert.equal(png.readUInt32BE(20),size)
    const response=await worker.fetch(new Request(origin+path),{})
    assert.equal(response.status,200)
    assert.equal(response.headers.get('Content-Type'),'image/png')
    assert.deepEqual(Buffer.from(await response.arrayBuffer()),png)
    const head=await worker.fetch(new Request(origin+path,{method:'HEAD'}),{})
    assert.equal(head.status,200)
    assert.equal(head.headers.get('Content-Type'),'image/png')
    assert.equal(head.body,null)
  }
})

test('PWAは静的ファイルのみを保存し、API・Access転送・ログインHTMLは保存しない',async()=>{
  let handler,response
  const cached=[]
  runInNewContext(asset('sw.js').toString(),{
    self:{location:{origin},addEventListener(_,fn){handler=fn}},URL,
    fetch:async()=>response,caches:{open:async()=>({put:req=>cached.push(req.url)})}
  })
  async function request(path,overrides={}){
    const url=origin+path
    response={url,type:'basic',status:200,headers:new Headers({'Content-Type':'text/css'}),clone(){},...overrides}
    let result
    handler({request:{url,method:'GET'},respondWith(p){result=p}})
    return result
  }
  assert.equal(await request('/api/data'),undefined)
  assert.equal(await request('/'),undefined)
  await request('/app.css',{redirected:true})
  await request('/app.css',{headers:new Headers({'Content-Type':'text/html'})})
  assert.equal(cached.length,0)
  await request('/app.css')
  for(const path of Object.keys(icons)) await request(path,{headers:new Headers({'Content-Type':'image/png'})})
  assert.deepEqual(cached,[origin+'/app.css',origin+'/icon-192.png',origin+'/icon-512.png'])
})
