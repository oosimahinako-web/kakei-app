'use strict'
const $=s=>document.querySelector(s), main=$('main'), dialog=$('dialog'), form=$('dialog form')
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
let data,month,page='home',filter='',query='',category='',toastTimer,revision=0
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
function navigate(tab,cat=''){
 if(tab==='add')return entry()
 page=tab;category=cat;query='';filter=cat?'expense':''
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
 return `<section class="hero"><h2>ふたりの総資産</h2>
 <div class="big">${date||manual?yen(total):'—'}</div>
 <div class="split"><div><small>夫 ・ 自動同期</small><b>${date?yen(husband):'未取得'}</b></div>
 <div><small>妻 ・ 手入力</small><b>${manual?yen(wife):'未登録'}</b></div></div>
 ${page==='home'?'<button class="link" data-tab="assets">残高を管理する ›</button>':''}</section>`
}
function home(){
 return wealth()+flow()+`<div class="grid">${bars(true)}<div>${trend()}${subscriptions()}</div></div>`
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
const bar=(p,color)=>`<svg class="bar" width="100%" height="8" aria-hidden="true"><rect width="${Math.min(p,100)}%" height="8" rx="4" fill="${color}"/></svg>`
const colors=['#23846e','#efac53','#e58166','#598db3','#978bbc','#a5b75a','#bc668c','#46abb0','#965a41','#566eb5','#cf905a','#85c9a1','#bc6870','#536f53','#88879f','#9caeaa']
function donut(rows,total){
 let offset=0
 const arcs=rows.map(({amount},i)=>{
  const size=100*amount/(total||1)
  const arc=`<circle cx="100" cy="100" r="88" pathLength="100" stroke="${colors[i%colors.length]}" stroke-dasharray="${size} 100" stroke-dashoffset="-${offset}"/>`
  offset+=size
  return arc
 }).join('')
 return `<div class="donut"><svg viewBox="0 0 200 200" aria-hidden="true"><g fill="none" stroke-width="20" transform="rotate(-90 100 100)"><circle cx="100" cy="100" r="88" stroke="#edf1ed"/>${arcs}</g></svg><div><small>支出合計</small><b>${yen(total)}</b></div></div>`
}
function bars(compare=false){
 const rows=totals('expense'),total=sum(rows)
 const prev=new Map(totals('expense',move(-1)).map(t=>[t.category,t.amount]))
 const categories=new Map(rows.map(t=>[t.category,t.amount]))
 if(compare)for(const cat of prev.keys())if(!categories.has(cat))categories.set(cat,0)
 return `<section class="card"><div class="between"><h2>カテゴリ別支出</h2>${compare?'<button class="link" data-tab="book">家計簿へ ›</button>':'<b>'+yen(total)+'</b>'}</div>
 ${compare&&categories.size?donut(rows,total):''}
 ${[...categories].map(([cat,amount],i)=>{
  const percent=100*amount/(total||1),diff=amount-(prev.get(cat)||0)
  const change=diff>0?'↑ +':diff<0?'↓ −':'→ '
  const delta=prev.size?change+yen(Math.abs(diff)):'—'
  return `<button class="row block" data-cat="${esc(cat)}"><span class="between"><span>${esc(cat)}</span><strong>${yen(amount)} ›</strong></span>
  ${bar(percent,colors[i%colors.length])}<small class="between">${percent.toFixed(1)}%
  ${compare?`<span class="${!prev.size||!diff?'':diff>0?'minus':'plus'}">前月比 ${delta}</span>`:''}</small></button>`
 }).join('')||empty('この月の支出はありません')}</section>`
}
function trend(){
 const max=Math.max(1,...data.trend.map(t=>t.amount))
 return `<section class="card"><h2>6か月の支出推移</h2>
 <svg class="trend" viewBox="0 0 300 144" aria-hidden="true">
 ${[10,60,110].map(y=>`<path d="M0 ${y}h300" stroke="#e5eae3"/>`).join('')}
 ${data.trend.map(({amount,month:m},i)=>{
  const h=100*amount/max,x=i*50+25
  return `<rect x="${x-14}" y="${110-h}" width="28" height="${h}" rx="5" fill="${m===month?'#16725d':'#90cbb7'}"/><text x="${x}" y="132" text-anchor="middle" fill="currentColor" font-size="12">${+m.slice(5)}月</text>`
 }).join('')}</svg>
 <div class="figures">${data.trend.map(t=>`<div><small>${t.month.replace('-','/')}</small><b>${yen(t.amount)}</b></div>`).join('')}</div></section>`
}
function subscriptions(){
 const {items,total,increased,stopped}=data.subscriptions
 const name=r=>r.memo.trim()||'名称未入力'
 return `<section class="card subs"><div class="between"><h2>サブスク</h2><strong>${yen(total)}</strong></div>
 <small>${+month.slice(5)}月の明細 ・ ${items.length}件</small>
 ${items.map(r=>line(name(r),r.day.replaceAll('-','/'),r.amount)).join('')||empty('この月のサブスクはありません')}
 <h3>新規・増額</h3>
 ${increased.map(r=>line(name(r),r.previous===null?'前月なし':'前月比 +'+yen(r.amount-r.previous),r.amount)).join('')||'<small>なし</small>'}
 <h3>止まった候補</h3><small>前月のみの請求です。請求日前のものも含みます。</small>
 ${stopped.map(r=>line(name(r),'前月の合計',r.amount)).join('')||'<small>なし</small>'}</section>`
}
function book(){return flow()+bars()+'<section class="card"><h2>月の明細</h2><div id="details"></div></section>'}
function list(){
 return `<section class="card"><input type="search" id="search" placeholder="内容・カテゴリを検索" aria-label="明細検索"><div class="segment">${['','expense','income'].map((v,i)=>`<button class="${filter===v?'active':''}" data-filter="${v}">${['すべて','支出','収入'][i]}</button>`).join('')}</div>${category?`<button class="link" data-tab="list">${esc(category)} ×</button>`:''}<div id="details"></div></section>`
}
function details(){
 const rows=data.entries.filter(t=>t.day.startsWith(month)&&(!category||t.category===category)&&(!filter||filter===t.kind)&&[t.memo,t.category,t.subcategory].some(s=>s?.toLowerCase().includes(query.trim().toLowerCase())))
 $('#details').innerHTML=`<small>${rows.length} 件</small>`+ (rows.map(t=>{
 const tag=t.author?'button':'div',income=t.kind==='income'
 return `<${tag} class="row" ${t.author?'data-edit="'+t.id+'"':''}><div><small>${esc(t.day.slice(5).replace('-','/'))} ・ ${esc(t.category)} ${esc(t.subcategory)}</small><b>${esc(t.memo||t.category)}</b><small>${esc(t.account)} ${t.author?'・ '+esc(t.author)+' ・ 編集 ›':''}</small></div><strong class="${income?'plus':'minus'}">${income?'+':'−'}${yen(t.amount)}</strong></${tag}>`
 }).join('')||empty('該当する明細はありません'))
}
function choices(kind){
 const base=kind==='expense'?['家賃','光熱費','通信費','サブスク','外食','食料品','日用品','交通','医療','衣服・美容','趣味・娯楽','教育・書籍','税・社会保障','旅行','その他','未分類']:['収入','給与','その他']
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
    month=body.day.slice(0,7);page='list';filter=query=category=''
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
 if(d.cat)navigate('list',d.cat)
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
refresh().catch(error)
