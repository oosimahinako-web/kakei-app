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
async function setup(t,login=true) {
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
  const env = {DB,SYNC_TOKEN:'sample',APP_PIN:'0123'}
  let cookie=''
  let issued=''
  async function post(route,body={},status=200,headers={}) {
    const request = new Request(origin+'/api/'+route,{method:'POST', headers:{
      Origin:origin,'Content-Type':'application/json', Authorization:'Bearer sample',
      Cookie:cookie, ...headers
    },body:JSON.stringify(body)})
    const r = await worker.fetch(request,env)
    assert.equal(r.status,status)
    assert.match(r.headers.get('Cache-Control'),/no-store/)
    issued=r.headers.get('Set-Cookie')
    if(issued) cookie=issued.split(';')[0]
    return r.json()
  }
  if(login) await post('login',{pin:env.APP_PIN})
  return {db,env,post,cookie:()=>cookie,issued:()=>issued,read:()=>post('data',{month:'2026-02'})}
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

test('PIN未設定時は通常APIを閉じ、同期だけは独立して初期化できる',async t=>{
  const {post,env,db}=await setup(t,false)
  delete env.APP_PIN
  for(const route of ['login','logout','data','entry','delete','budget','unknown']) await post(route,{},503)
  await post('sync',fixture(),401,{Authorization:''})
  await post('sync',fixture(),401,{Authorization:'Bearer bad'})
  await post('sync',fixture())
  assert.ok(db.prepare('SELECT 1 FROM entries').get())
  delete env.SYNC_TOKEN
  await post('sync',fixture(),401)
})

test('PIN・Origin・Cookie認証とログアウト、同期トークンとの分離',async t=>{
  const {post,env,cookie,issued}=await setup(t,false)
  for(const route of ['data','entry','budget','delete','logout'])
    await post(route,{},401,{'Cf-Access-Authenticated-User-Email':'sample@example.invalid'})
  const credentials={pin:env.APP_PIN}
  await post('login',credentials,403,{Origin:'https://other.invalid'})
  await post('login',{pin:'wrong'},401)
  assert.equal(issued(),null)
  await post('login',credentials)
  for(const flag of ['HttpOnly','Secure','SameSite=Strict','Path=/','Max-Age=43200'])
    assert.ok(issued().split('; ').includes(flag))
  const saved=cookie()
  await post('data',{},403,{Origin:'https://other.invalid'})
  await post('entry',manual,415,{'Content-Type':'text/plain'})
  await post('data',{},401,{Cookie:saved.slice(0,-1)+'x'})
  await post('sync',fixture(),401,{Authorization:''})
  delete env.SYNC_TOKEN
  await post('data')
  await post('logout')
  assert.match(issued(),/Max-Age=0/)
  await post('data',{},401,{Cookie:saved})
})

test('初期化の再実行と既存データ保持、PIN変更・期限切れ',async t=>{
  const {db,env,post,read}=await setup(t)
  await post('entry',manual)
  const before=await read()
  env.DB={...env.DB}
  assert.deepEqual(await read(),before)
  env.APP_PIN='changed'
  await post('data',{},401)
  await post('login',{pin:env.APP_PIN})
  db.exec('UPDATE app_sessions SET expires=0')
  await post('data',{},401)
})

test('PIN連続失敗の制限と解除',async t=>{
  const {db,env,post}=await setup(t,false)
  for(let i=0;i<5;i++)await post('login',{pin:'wrong'},401)
  await post('login',{pin:env.APP_PIN},429)
  db.exec('UPDATE login_attempts SET expires=0')
  await post('login',{pin:env.APP_PIN})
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
  assert.equal(s.totals.length,2)
  assert.equal(s.totals.find(x=>x.month===s.month).amount,10)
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
  const {post,cookie}=await setup(t)
  await post('sync',fixture())
  await post('entry',{...manual,memo:'<i>架空</i>'})
  await post('logout')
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
      const status=route==='data' && cookie()==='__Host-session=' ? 401 : 200
      return Response.json(await post(route,{month:'2026-02',...JSON.parse(options.body)},status),{status})
    }
  }
  const run=source=>runInNewContext(source,context)
  await run(readFileSync(new URL('public/app.js',import.meta.url),'utf8'))
  assert.equal(get('#login').hidden,false)
  assert.equal(get('#inside').hidden,true)
  get('#pin').value='0123'
  await get('#login').onsubmit({preventDefault(){}})
  assert.equal(get('#pin').value,'')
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
  await get('#lock').onclick()
  assert.equal(get('#inside').hidden,true)
  assert.equal(get('main').innerHTML,'')
  assert.equal(run('data'),null)
})
