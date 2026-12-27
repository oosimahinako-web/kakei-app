'use strict'
const $=s=>document.querySelector(s), main=$('main'), dialog=$('dialog'), form=$('form')
const paths={
 home:'M3 11 12 3l9 8v10h-6v-7H9v7H3z',
 book:'M4 5q4-2 8 1 4-3 9-1v15q-5-2-9 1-4-3-9-1V5zM12 6v15',
 list:'M8 5h13M8 12h13M8 19h13M3 5h.1M3 12h.1M3 19h.1',
 budget:'M20 8H5a2 2 0 0 1 0-4h13v4M3 6v12a2 2 0 0 0 2 2h16V8M21 12h-6v4h6',
 assets:'M4 20v-6h3v6zM11 20V9h3v11zM18 20V4h3v16z',
 add:'M12 4v16M4 12h16',close:'M6 6l12 12M18 6 6 18',
 back:'M15 6l-6 6 6 6',next:'M9 6l6 6-6 6',
 lock:'M5 10h14v11H5zM8 10V7a4 4 0 0 1 8 0v3M12 14v3',
 erase:'M9 5h12v14H9l-7-7zM12 9l6 6m0-6-6 6'
}
const icon=name=>`<svg width="23" height="23" viewBox="0 0 24 24" aria-hidden="true"><path d="${paths[name]}" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/></svg>`
document.querySelectorAll('.brand').forEach(el=>el.innerHTML=`<svg width="34" height="34" viewBox="0 0 40 40"><path d="M3 18 20 3l17 15v15q0 4-4 4H7q-4 0-4-4" fill="#16725d"/><path d="M20 31C0 18 17 12 20 20 24 12 40 18 20 31" fill="#ffda93"/></svg>ふたりの家計簿`)
$('#lock').innerHTML=icon('lock')+' ロック'
const tabs={home:'ホーム',book:'家計簿',add:'手入力',list:'明細',budget:'予算',assets:'資産'}
const esc=value=>String(value??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;')
const yen=n=>n.toLocaleString('ja-JP')+'円'
const sum=rows=>rows.reduce((n,r)=>n+r.amount,0)
const empty=(msg='データがありません')=>`<p class="empty">${msg}</p>`
let expiresAt=0,data,month,page='home',filter='',query='',category='',pin='',busy=false,timer,toastTimer
function reset(){
 clearTimeout(timer)
 data=null;pin='';month='';page='home';filter=query=category=''
 dialog.close();form.replaceChildren();main.replaceChildren()
 $('#inside').hidden=true;$('#gate').hidden=false;$('#warning').textContent=''
 dots()
}
async function api(route,body={}){
 const r=await fetch('/'+route,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)})
 if(r.status===401 && route!=='login'){reset();throw Error('再度PINを入力してください')}
 if(!r.ok)throw Error(r.status===429?'1分後にお試しください':r.status===401?'PINが違います':'入力内容を確認してください')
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
function dots(){
 $('#dots').innerHTML=[0,1,2,3].map(i=>`<i class="${i<pin.length?'on':''}"></i>`).join('')
 $('#dots').setAttribute('aria-label',pin.length+'桁入力済み')
}
async function key(k){
 if(busy||data)return
 $('#warning').textContent=''
 pin=k==='Backspace'?pin.slice(0,-1):pin+k;dots()
 if(pin.length!==4)return
 busy=true
 try{await api('login',{pin});await refresh()}
 catch(e){error(e)}
 finally{pin='';dots();busy=false}
}
$('#keys').innerHTML='123456789'.split('').map(n=>`<button>${n}</button>`).join('')+`<span></span><button>0</button><button aria-label="一文字消す">${icon('erase')}</button>`
$('#keys').onclick=e=>{const b=e.target.closest('button');if(b)key(b.textContent||'Backspace')}
document.addEventListener('keydown',e=>{if(!data && /^(\d|Backspace)$/.test(e.key))key(e.key)})
function logout(){reset();api('logout').catch(()=>{})}
$('#lock').onclick=logout
async function refresh(){
 const result=await api('data')
 if(!data&&!busy)return
 data=result
 month ||= data.today.slice(0,7)
 $('#gate').hidden=true;$('#inside').hidden=false
 expiresAt=Date.now()+1800000
 clearTimeout(timer);timer=setTimeout(logout,1800000)
 render()
}
document.addEventListener('visibilitychange',()=>{
 if(document.hidden||!data)return
 if(Date.now()>=expiresAt)logout()
 else if(!dialog.open)refresh().catch(error)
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
function home(){
 const b=data.balances
 return `<section class="hero"><h2>総資産</h2><div class="big">${b.length?yen(sum(b)):'—'}</div><small>${b.length?esc(b[0].day.replaceAll('-','/'))+' 時点 ・ 負債控除後':'未取得'}</small></section>`+flow()+
 `<div class="grid"><section class="card"><div class="between"><h2>口座別残高</h2><button class="link" data-tab="assets">保有資産へ ›</button></div>${b.map(a=>line(a.account,a.category,a.amount)).join('')||empty()}</section>${bars(5)}</div>`
}
function line(name,sub,amount){
 return `<div class="row"><div>${esc(name)}<small>${esc(sub)}</small></div><strong class="${amount<0?'minus':''}">${yen(amount)}</strong></div>`
}
function assets(){
 return `<section class="card"><h2>保有資産一覧</h2><small>口座・種別と評価額</small>${data.holdings.map(a=>line(a.name,[a.institution,a.account,a.category].join(' ・ '),a.amount)).join('')||empty()}</section>`
}
const bar=(p,color)=>`<span class="bar"><i style="width:${Math.min(p,100)}%;background:${color}"></i></span>`
function bars(limit){
 const rows=totals('expense'),total=sum(rows)
 return `<section class="card"><div class="between"><h2>カテゴリ別支出</h2>${limit?'<button class="link" data-tab="book">すべて ›</button>':'<b>'+yen(total)+'</b>'}</div>${rows.slice(0,limit).map((t,i)=>{
 const percent=100*t.amount/(total||1)
 return `<button class="row block" data-cat="${esc(t.category)}"><span class="between"><span>${esc(t.category)}</span><strong>${yen(t.amount)} ›</strong></span>${bar(percent,['#23846e','#efac53','#e58166','#78a1be','#978bbc'][i%5])}<small>${percent.toFixed(1)}%</small></button>`
 }).join('')||empty('この月の支出はありません')}</section>`
}
function book(){return flow()+bars()}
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
 const base=kind==='expense'?['食費','日用品','交通費','趣味・娯楽','衣服・美容','その他']:['収入','給与','その他']
 return [...new Set([...data.totals.filter(t=>t.kind===kind).map(t=>t.category),...base,...(kind==='expense'?data.budgets.map(t=>t.category):[])])]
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
 form.innerHTML=`<div class="between"><h2>${esc(title)}</h2><button type="button" class="square" id="close" aria-label="閉じる">${icon('close')}</button></div>${fields}<p id="error" class="minus" role="alert"></p><button class="primary">保存する</button>${remove?'<button type="button" id="remove">この明細を削除</button>':''}`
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
   toast(path==='delete'?'削除しました':'保存しました')
  }catch(e){error(e)}
  finally{buttons.forEach(b=>b.disabled=false)}
 }
 form.onsubmit=e=>{
  e.preventDefault()
  const body={...Object.fromEntries(new FormData(form)),...extra}
  body.amount=Number(body.amount)
  submit(route,body)
 }
 if(remove)$('#remove').onclick=()=>{if(confirm('この手入力の明細を削除しますか？'))submit('delete',extra)}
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
 if(d.step){month=move(+d.step);render()}
 if(d.cat)navigate('list',d.cat)
 if('filter' in d){filter=d.filter;render()}
 if(d.edit)entry(data.entries.find(t=>t.id===+d.edit))
 if(d.budget){
  const current=data.budgets.find(t=>t.category===d.budget&&t.month===month)
  modal(d.budget+' の予算',`<small>${month} ・ 0で設定解除</small>`+amountField(current?.amount,0),'budget',{month,category:d.budget})
 }
})
reset()
