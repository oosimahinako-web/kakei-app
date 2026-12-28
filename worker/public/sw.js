// Access の認証画面・HTML・APIはブラウザの通常のネットワーク処理に任せる。
const cacheName='kakei-static-v3'
const assets=new Map([
  ['/app.js',/^(text|application)\/javascript/], ['/app.css',/^text\/css/],
  ['/house.svg',/^image\/svg\+xml/], ['/icon-192.png',/^image\/png/], ['/icon-512.png',/^image\/png/]
])
self.addEventListener('fetch',event=>{
  const req=event.request, url=new URL(req.url)
  const mime=assets.get(url.pathname)
  if(req.method!=='GET'||url.origin!==self.location.origin||!mime||url.search)return
  event.respondWith((async()=>{
    let response
    try{response=await fetch(req)}
    catch(error){
      const cached=await caches.match(req,{cacheName})
      if(cached)return cached
      throw error
    }
    if(response.status===200 && response.type==='basic' && !response.redirected &&
       response.url===req.url && mime.test(response.headers.get('Content-Type')||'')){
      const copy=response.clone()
      try{await (await caches.open(cacheName)).put(req,copy)}catch{}
    }
    return response
  })())
})
