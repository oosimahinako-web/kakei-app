'use strict'
const $=s=>document.querySelector(s), main=$('main'), dialog=$('dialog'), form=$('dialog form')
setupInstallBanner()
function setupInstallBanner(){
 const banner=$('#install-banner'), action=$('#install-action'), steps=$('#install-steps')
 const key='install-banner-dismissed-at'
 if(window.matchMedia?.('(display-mode: standalone)').matches || navigator.standalone)return
 try{
  const dismissed=Number(localStorage.getItem(key))
  if(dismissed && Date.now()-dismissed<7*24*60*60*1000)return
 }catch{}

 let pending
 window.addEventListener('beforeinstallprompt',event=>{
  if(banner.hidden)return
  event.preventDefault()
  pending=event
 })
 window.addEventListener('appinstalled',()=>{banner.hidden=true})

 const ios=/iPhone|iPad|iPod/i.test(navigator.userAgent) ||
  (navigator.platform==='MacIntel' && navigator.maxTouchPoints>1)
 const android=/Android/i.test(navigator.userAgent)
 if(ios){
  steps.textContent='共有ボタン →「ホーム画面に追加」→「追加」'
  steps.hidden=false
 }
 $('#install-close').onclick=()=>{
  banner.hidden=true
  try{localStorage.setItem(key,String(Date.now()))}catch{}
 }
 action.onclick=async()=>{
  if(pending){
   const event=pending
   pending=null
   action.disabled=true
   try{
    await event.prompt()
    const {outcome}=await event.userChoice
    if(outcome==='accepted')banner.hidden=true
    return
   }catch{
    // ブラウザの確認画面が使えないときは手順を表示する。
   }finally{action.disabled=false}
  }
  if(ios)steps.textContent='Safariの共有ボタン（四角に上向き矢印）をタップし、下にスクロールして「ホーム画面に追加」→「追加」を選びます。'
  else if(android)steps.textContent='Chromeの「⋮」→「ホーム画面に追加」または「アプリをインストール」を選び、画面の案内に従います。'
  else steps.textContent='ブラウザのメニューやアドレスバーから「アプリをインストール」または「ホーム画面に追加」を選びます。'
  steps.hidden=false
 }
 banner.hidden=false
}

const paths={
 home:'M3 11 12 3l9 8v10h-6v-7H9v7H3z',
 book:'M4 5q4-2 8 1 4-3 9-1v15q-5-2-9 1-4-3-9-1V5zM12 6v15',
 list:'M8 5h13M8 12h13M8 19h13M3 5h.1M3 12h.1M3 19h.1',
 budget:'M20 8H5a2 2 0 0 1 0-4h13v4M3 6v12a2 2 0 0 0 2 2h16V8M21 12h-6v4h6',
 assets:'M4 20v-6h3v6zM11 20V9h3v11zM18 20V4h3v16z',
 add:'M12 4v16M4 12h16',close:'M6 6l12 12M18 6 6 18',
 back:'M15 6l-6 6 6 6',next:'M9 6l6 6-6 6',
}
const icon=name=>`<svg width="23" height="23" viewBox="0 0 24 24" aria-hidden="true"><path d="${paths[name]}" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/></svg>`
document.querySelectorAll('.brand').forEach(el=>el.innerHTML=`<svg width="34" height="34" viewBox="0 0 40 40"><path d="M3 18 20 3l17 15v15q0 4-4 4H7q-4 0-4-4" fill="#16725d"/><path d="M20 31C0 18 17 12 20 20 24 12 40 18 20 31" fill="#ffda93"/></svg>ふたりの家計簿`)
const tabs={home:'ホーム',book:'家計簿',add:'手入力',list:'明細',budget:'予算',assets:'資産'}
const esc=value=>String(value??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;')
const yen=n=>n.toLocaleString('ja-JP')+'円'
const sum=rows=>rows.reduce((n,r)=>n+r.amount,0)
const empty=(msg='データがありません')=>`<p class="empty">${msg}</p>`
let data,month,page='home',filter='',query='',toastTimer,revision=0
async function api(route,body={}){
 const r=await fetch('/api/'+route,{method:'POST',redirect:'manual',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)})
 if(!r.status||!r.headers.get('Content-Type')?.includes('application/json'))throw Error('再読み込みしてください')
 if(!r.ok)throw Error(r.status===400?'入力内容を確認してください':'処理できませんでした。再読み込みしてください')
 return r.json()
}
function error(e){
 const msg=e instanceof TypeError?'接続できませんでした':e.message
 if(!data)$('#warning').textContent=msg
 else if(dialog.open)$('#error').textContent=msg
 else toast(msg)
}
function toast(msg){
 clearTimeout(toastTimer);$('#toast').hidden=false;$('#toast').textContent=msg
 toastTimer=setTimeout(()=>$('#toast').hidden=true,2200)
}
async function refresh(target=month){
 const current=++revision
 const result=await api('data',{month:target})
 if(current!==revision)return
 data=result
 month=data.month
 $('#gate').hidden=true;$('#inside').hidden=false
 render()
}
document.addEventListener('visibilitychange',()=>{
 if(!document.hidden&&data&&!dialog.open)refresh().catch(error)
})
function move(delta){
 const [y,m]=month.split('-').map(Number)
 return new Date(Date.UTC(y,m-1+delta,1)).toISOString().slice(0,7)
}
function navigate(tab){
 if(tab==='add')return entry()
 page=tab;query=filter=''
 render();window.scrollTo(0,0)
}
function render(){
 $('nav').innerHTML=Object.entries(tabs).map(([id,name])=>`<button data-tab="${id}" class="${id===page?'active':''}">${icon(id)}${name}</button>`).join('')
 const picker=`<div class="month"><button data-step="-1" aria-label="前月">${icon('back')}</button>${month.slice(0,4)}年${+month.slice(5)}月<button data-step="1" aria-label="翌月">${icon('next')}</button></div>`
 main.innerHTML=`<div class="heading"><h1>${tabs[page]}</h1>${page==='assets'?'':picker}</div>`+({home,book,list,budget,assets}[page])()
 if(page==='book')details()
 if(page==='list'){
  $('#search').value=query
  $('#search').oninput=e=>{query=e.target.value;details()}
  details()
 }
}
const totals=(kind,m=month)=>data.totals.filter(t=>t.kind===kind&&t.month===m)
function flow(){
 const numbers=m=>{const a=sum(totals('income',m)),b=sum(totals('expense',m));return [a,b,a-b]}
 const now=numbers(month),prev=numbers(move(-1))
 return `<section class="card"><h2>月の収支</h2><div class="flow">${['収入','支出','収支'].map((label,i)=>{
 const d=now[i]-prev[i]
 return `<div><small>${label}</small><b class="${i===1||now[i]<0?'minus':'plus'}">${yen(now[i])}</b><small>前月比 ${data.totals.some(t=>t.month===move(-1))?(d>0?'+':'')+yen(d):'—'}</small></div>`
 }).join('')}</div></section>`
}
function wealth(){
 const {husband,wife,total}=data.assets
 const date=data.balances[0]?.day
 const manual=data.manualBalances.length
 return `<section class="hero"><h2>ふたりの総資産（最新）</h2>
 <div class="big">${date||manual?yen(total):'—'}</div>
 <div class="split"><div><small>夫 ・ 自動同期</small><b>${date?yen(husband):'未取得'}</b></div>
 <div><small>妻 ・ 手入力</small><b>${manual?yen(wife):'未登録'}</b></div></div>
 ${page==='home'?'<button class="link" data-tab="assets">残高を管理する ›</button>':''}</section>`
}
const diffText=n=>(n>0?'+':'')+yen(n)
const comparable=()=>[month,move(-1)].every(m=>data.totals.some(t=>t.month===m))
function home(){
 const rows=totals('expense'),current=sum(rows),delta=current-sum(totals('expense',move(-1)))
 const fixed=sum(rows.filter(t=>['家賃','光熱費','通信費','サブスク'].includes(t.category)))
 const review=data.entries.filter(t=>t.category==='要確認')
 return `<section class="hero spending"><h2>${month===data.today.slice(0,7)?'今月':+month.slice(5)+'月'}の支出</h2>
 <div class="big">${yen(current)}</div>
 <span class="badge">前月比 ${comparable()?diffText(delta):'—'}</span>
 <div class="metrics"><div><small>固定費</small><b>${yen(fixed)}</b></div>
 <div><small>うちサブスク</small><b>${yen(data.subscriptions.total)}</b></div></div>
 <small>固定費は家賃・光熱費・通信費・サブスク</small></section>
 <section class="card checks"><details><summary>要確認 ・ ${review.length}件</summary>
 ${review.map(detailRow).join('')||empty('確認が必要な明細はありません')}</details>
 <small>支出に含めない移動 ・ ${data.transfers}件</small></section>
 <div class="grid"><div>${subscriptions()}${bars(true)}</div><div>${trend()}${wealth()}</div></div>`
}
function line(name,sub,amount){
 return `<div class="row"><div>${esc(name)}<small>${esc(sub)}</small></div><strong class="${amount<0?'minus':''}">${yen(amount)}</strong></div>`
}
function assets(){
 const b=data.balances
 return wealth()+`<section class="card"><div class="between"><h2>妻の残高</h2><button class="link" data-balance="">＋ 残高を追加</button></div>
 ${data.manualBalances.map(a=>`<button class="row" data-balance="${a.id}"><span>${esc(a.label)}<small>${new Date(a.updated.replace(' ','T')+'Z').toLocaleDateString('ja-JP',{timeZone:'Asia/Tokyo'})} 更新 ・ 編集 ›</small></span><strong>${yen(a.amount)}</strong></button>`).join('')||empty('残高を追加すると総資産に反映されます')}</section>
 <section class="card"><h2>夫の口座別残高</h2><small>MoneyForward ${b.length?esc(b[0].day)+' 時点 ・ 負債控除後':''}</small>${b.map(a=>line(a.account,a.category,a.amount)).join('')||empty()}</section>
 <section class="card"><h2>保有資産一覧</h2><small>口座・種別と評価額</small>${data.holdings.map(a=>line(a.name,[a.institution,a.account,a.category].join(' ・ '),a.amount)).join('')||empty()}</section>`
}
const bar=(p,color)=>`<svg class="bar" width="100%" height="8" aria-hidden="true"><rect width="${Math.max(0,Math.min(p,100))}%" height="8" rx="4" fill="${color}"/></svg>`
const colors=['#23846e','#efac53','#e58166','#598db3','#978bbc','#a5b75a','#bc668c','#46abb0','#965a41','#566eb5','#cf905a','#85c9a1','#bc6870','#536f53','#88879f','#9caeaa']
function racing(rows){
 const bets=rows.filter(t=>t.kind==='bet'),payouts=rows.filter(t=>t.kind==='payout')
 return bets.length+payouts.length?`<p class="note">競馬の純支出　${yen(sum(bets)-sum(payouts))}
 <small>購入 ${yen(sum(bets))} ・ 払戻 ${yen(sum(payouts))}</small></p>`:''
}
function bars(compare=false){
 const rows=totals('expense'),total=sum(rows)
 const prev=new Map(totals('expense',move(-1)).map(t=>[t.category,t.amount]))
 const categories=new Map(rows.map(t=>[t.category,t.amount]))
 if(compare && comparable())for(const cat of prev.keys())if(!categories.has(cat))categories.set(cat,0)
 return `<section class="card"><div class="between"><h2>カテゴリ別支出</h2>${compare?'<button class="link" data-tab="book">収支へ ›</button>':'<b>'+yen(total)+'</b>'}</div>
 ${[...categories].map(([cat,amount],i)=>{
  const percent=total>0?100*amount/total:0,diff=amount-(prev.get(cat)||0)
  const items=data.entries.filter(t=>t.flow==='expense'&&t.category===cat)
  return `<details><summary class="row block"><span class="between"><b>${esc(cat)}</b><strong>${yen(amount)} <i>›</i></strong></span>
  ${bar(percent,colors[i%colors.length])}<small class="between">${total>0?percent.toFixed(1)+'%':'—'}
  <span class="${!comparable()||!diff?'':diff>0?'minus':'plus'}">前月比 ${comparable()?diffText(diff):'—'}</span></small>
  ${racing(items)}</summary>${items.map(detailRow).join('')||empty('今月の支出はありません')}</details>`
 }).join('')||empty('この月の支出はありません')}</section>`
}
function trend(){
 const values=data.trend.map(t=>t.amount)
 const min=Math.min(0,...values),max=Math.max(0,...values),scale=100/(max-min||1)
 const zero=10+max*scale
 return `<section class="card"><h2>6か月の支出推移</h2>
 <svg class="trend" viewBox="0 0 300 144" aria-hidden="true">
 ${[zero].map(y=>`<path d="M0 ${y}h300" stroke="#e5eae3"/>`).join('')}
 ${data.trend.map(({amount,month:m},i)=>{
  const h=amount*scale,x=i*50+25
  return `<rect x="${x-14}" y="${zero-Math.max(h,0)}" width="28" height="${Math.abs(h)}" rx="5" fill="${amount<0?'#c55735':m===month?'#16725d':'#90cbb7'}"/><text x="${x}" y="132" text-anchor="middle" fill="currentColor" font-size="12">${+m.slice(5)}月</text>`
 }).join('')}</svg>
 <div class="figures">${data.trend.map(t=>`<div><small>${t.month.replace('-','/')}</small><b>${yen(t.amount)}</b></div>`).join('')}</div></section>`
}
function subscriptions(){
 const {total,services}=data.subscriptions
 const compare=comparable()
 const changes=['新規','停止候補','増額','減額'].map(label=>label+' '+services.filter(s=>s.change===label).length).join(' ・ ')
 const active=services.filter(s=>s.change!=='停止候補')
 return `<section class="card subs"><details><summary><span class="between"><b>サブスク ・ ${active.length}件</b><strong>${yen(total)} <i>›</i></strong></span>
 <small>${compare?changes:'前月比較なし'}</small></summary>
 ${(compare?services:active).map(s=>`<details><summary class="row"><span>${esc(s.memo)}<small>${compare?s.change+' ・ 前月比 '+diffText(s.amount-(s.previous??0)):'前月比 —'}</small></span><strong>${yen(s.amount)} <i>›</i></strong></summary>
 ${s.items.map(r=>line(r.memo,r.day,r.net)).join('')}</details>`).join('')||empty('請求はありません')}
 ${compare?'<small>停止候補は前月のみ請求。今月の請求日前の場合もあります。</small>':''}</details></section>`
}
function book(){return flow()+bars()+'<section class="card"><details><summary>月の明細</summary><div id="details"></div></details></section>'}
function list(){
 return `<section class="card"><input type="search" id="search" placeholder="内容・カテゴリを検索" aria-label="明細検索"><div class="segment">${['','expense','income'].map((v,i)=>`<button class="${filter===v?'active':''}" data-filter="${v}">${['すべて','支出','収入'][i]}</button>`).join('')}</div><div id="details"></div></section>`
}
function detailRow(t){
 const tag=t.author?'button':'div',credit=t.flow==='income'||t.kind==='refund'||t.kind==='payout'
 const label={refund:'返品',bet:'競馬購入',payout:'競馬払戻'}[t.kind]||t.subcategory
 return `<${tag} class="row" ${t.author?'data-edit="'+t.id+'"':''}><div><small>${esc(t.day.slice(5).replace('-','/'))} ・ ${esc(t.category)} ${esc(label)}</small><b>${esc(t.memo||t.category)}</b><small>${esc(t.account)} ${t.author?'・ '+esc(t.author)+' ・ 編集 ›':''}</small></div><strong class="${credit?'plus':'minus'}">${credit?'+':'−'}${yen(t.amount)}</strong></${tag}>`
}
function details(){
 const rows=data.entries.filter(t=>t.day.startsWith(month)&&(!filter||filter===t.flow)&&[t.memo,t.category,t.subcategory].some(s=>s?.toLowerCase().includes(query.trim().toLowerCase())))
 $('#details').innerHTML=`<small>${rows.length} 件</small>`+(rows.map(detailRow).join('')||empty('該当する明細はありません'))
}
function choices(kind){
 const base=kind==='expense'?['家賃','光熱費','通信費','サブスク','外食','食料品','日用品','交通','医療','衣服・美容','趣味・娯楽','教育・書籍','税・社会保障','旅行','その他','ふるさと納税','要確認']:['収入','給与','その他']
 return [...new Set([...data.categories.filter(t=>t.kind===kind).map(t=>t.category),...base,...(kind==='expense'?data.budgets.map(t=>t.category):[])])]
}
function budget(){
 return `<section class="card"><h2>月ごとの予算</h2><small>カテゴリをタップして予算を設定</small>${choices('expense').map(cat=>{
 const amount=data.budgets.find(b=>b.month===month&&b.category===cat)?.amount||0
 const used=totals('expense').find(t=>t.category===cat)?.amount||0,p=used/(amount||1)*100
 return `<button class="row block" data-budget="${esc(cat)}"><span class="between">${esc(cat)}<span class="${used>amount&&amount?'minus':'plus'}">${amount?p.toFixed(1)+'%':'設定する'} ›</span></span>${bar(amount?p:0,used>amount?'#da7650':'#23846e')}<small>支出 ${yen(used)} / 予算 ${amount?yen(amount):'未設定'}</small></button>`
 }).join('')}</section>`
}
const amountField=(value,min=1)=>`<label>金額（円）<input required name="amount" type="number" inputmode="numeric" min="${min}" max="999999999999" placeholder="0" value="${value??''}"></label>`
function modal(title,fields,route,extra={},remove=false){
 form.innerHTML=`<div class="between"><h2>${esc(title)}</h2><button type="button" class="square" id="close" aria-label="閉じる">${icon('close')}</button></div>${fields}<p id="error" class="minus" role="alert"></p><button class="primary">保存する</button>${remove?'<button type="button" id="remove">削除する</button>':''}`
 $('#close').onclick=()=>dialog.close()
 async function submit(path,body){
  const buttons=form.querySelectorAll('button')
  buttons.forEach(b=>b.disabled=true)
  try{
   await api(path,body)
   dialog.close()
   if(body.day){
    month=body.day.slice(0,7);page='list';filter=query=''
   }
   await refresh()
   toast(path==='delete'||body.delete?'削除しました':'保存しました')
  }catch(e){error(e)}
  finally{buttons.forEach(b=>b.disabled=false)}
 }
 form.onsubmit=e=>{
  e.preventDefault()
  const body={...Object.fromEntries(new FormData(form)),...extra}
  body.amount=Number(body.amount)
  submit(route,body)
 }
 if(remove)$('#remove').onclick=()=>{if(!confirm('この手入力の記録を削除しますか？'))return
  if(route==='balance')submit(route,{...extra,delete:true})
  else submit('delete',extra)
 }
 dialog.showModal()
}
function entry(t={}){
 const kind=t.kind||'expense'
 const options=k=>choices(k).map(c=>`<option>${esc(c)}</option>`).join('')
 modal(t.id?'明細を編集':'現金を手入力',`
 <label>種類<select name="kind"><option value="expense">支出</option><option value="income" ${kind==='income'?'selected':''}>収入</option></select></label>
 ${amountField(t.amount)}
 <label>日付<input required type="date" name="day" value="${esc(t.day||data.today)}"></label>
 <label>カテゴリ<input required name="category" list="categories" maxlength="60" placeholder="選択または入力" value="${esc(t.category)}"></label><datalist id="categories">${options(kind)}</datalist>
 <label>メモ<input name="memo" maxlength="300" value="${esc(t.memo)}" placeholder="任意"></label>
 <label>入力者<input required name="author" maxlength="30" list="people" placeholder="名前" value="${esc(t.author)}"></label><datalist id="people"><option>妻</option><option>夫</option></datalist>`,'entry',t.id?{id:t.id}:{},!!t.id)
 form.elements.kind.onchange=e=>{$('#categories').innerHTML=options(e.target.value)}
}
document.addEventListener('click',e=>{
 const b=e.target.closest('button')
 if(!b||!data)return
 const d=b.dataset
 if(d.tab)navigate(d.tab)
 if(d.step)refresh(move(+d.step)).catch(error)
 if('filter' in d){filter=d.filter;render()}
 if('balance' in d){
  const a=data.manualBalances.find(r=>r.id===+d.balance)
  modal(a?'妻の残高を編集':'妻の残高を追加',
   `<label>名称<input required name="label" maxlength="60" value="${esc(a?.label)}"></label>`+amountField(a?.amount,0),
   'balance',a?{id:a.id}:{},!!a)
 }
 if(d.edit)entry(data.entries.find(t=>t.id===+d.edit))
 if(d.budget){
  const current=data.budgets.find(t=>t.category===d.budget&&t.month===month)
  modal(d.budget+' の予算',`<small>${month} ・ 0で設定解除</small>`+amountField(current?.amount,0),'budget',{month,category:d.budget})
 }
})
if(typeof navigator!=='undefined' && navigator.serviceWorker)
 navigator.serviceWorker.register('/sw.js').catch(()=>{})
refresh().catch(error)
