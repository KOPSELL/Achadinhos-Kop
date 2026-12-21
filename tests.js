import test from 'node:test'
import assert from 'node:assert/strict'
import {offers,inWindow} from './bot.js'

import {mkdtempSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
test('janela de Brasília',()=>{assert(inWindow({start:8,end:22},new Date('2026-12-20T11:00Z')));assert(!inWindow({start:8,end:22},new Date('2026-12-21T01:00Z')))})
test('filtra sem link e abaixo do desconto',async()=>{
 const prev=global.fetch
 try{
 global.fetch=async()=>({ok:true,json:async()=>({data:{productOfferV2:{nodes:[{itemId:1,productName:'Teste',priceMin:15,priceDiscountRate:55},{itemId:2,productName:'Item',priceMin:23,priceDiscountRate:15,offerLink:'https://s.shopee.com.br/x'}]}}})})
 assert.equal((await offers({id:'1',secret:'2'},'oi',30)).length,0)
 }finally{global.fetch=prev}
})
test('duas contas, QR, credenciais, grupo, deduplicação e pausa',async()=>{
 const root='http://127.0.0.1:38591',secret='c'.repeat(32),invite='i'.repeat(24)
 Object.assign(process.env,{DATA_DIR:mkdtempSync(join(tmpdir(),'ak-')),APP_URL:root,EVOLUTION_URL:'https://example.invalid',EVOLUTION_API_KEY:'test',CRON_SECRET:secret,DATA_KEY:'a'.repeat(64),INVITE_CODE:invite})
 const {handle}=await import('./server.js')
 const original=global.fetch
 await import('./mock.js')
 async function fetch(path,options={}){
 const headers={},req={url:path.slice(root.length)||'/',method:options.method||'GET',headers:options.headers||{},setEncoding(){},async *[Symbol.asyncIterator](){yield options.body}}
 const res={setHeader(k,v){headers[k.toLowerCase()]=v},writeHead(status){this.status=status},end(body){this.body=body}}
 await handle(req,res);return {body:res.body,status:res.status,headers:new Headers(headers),json:async()=>JSON.parse(res.body)}
 }
 const wait=ms=>new Promise(r=>setTimeout(r,ms))
 async function call(cookie,action,data={}){
 const r=await fetch(root+'/api',{method:'POST',headers:{cookie,origin:root,'content-type':'application/json'},body:JSON.stringify({action,...data})})
 return {...await r.json(),cookie:r.headers.get('set-cookie')?.split(';')[0]}
 }
 try{
 for(const [resource,mime] of [['/?ref=teste','text/html'],['/style.css?v=3','text/css'],['/app.js?v=3','application/javascript'],['/style.css','text/css'],['/app.js','application/javascript']]){
  const response=await fetch(root+resource)
  assert(response.headers.get('content-type')?.startsWith(mime),resource)
  assert(response.body.length>100)
 }
 assert.equal((await fetch(root+'/server.js?v=3')).status,404)
 const reg=email=>call('','register',{email,password:'p'.repeat(14),invite})
 const a=(await reg('a@test.com')).cookie,b=(await reg('b@test.com')).cookie
 assert(a&&b&&a!==b)
 assert((await call('','tutorial',{step:0,done:true})).error)
 assert((await call(a,'tutorial',{step:4,done:true})).error)
 assert.equal((await call(a,'tutorial',{step:3,done:true})).tutorial,8)
 await call(a,'tutorial',{step:0,done:true})
 assert.equal((await call(a,'me')).tutorial,9)
 assert.equal((await call(b,'me')).tutorial,0)
 assert.equal((await call(a,'tutorial',{step:0,done:false})).tutorial,8)
 assert((await call(a,'pair')).qr)
 const group=await call(a,'groups')
 assert(group.number)
 assert((await call(a,'keys',{appId:'123',secret:'test'})).configured)
 assert(!(await call(b,'me')).configured)
 const params={ids:[group.groups[0].id],number:group.number,terms:'casa',start:0,end:24,interval:10,min:10}
 assert((await call(a,'save',{...params,ids:['999@g.us']})).error)
 assert((await call(a,'preview',params)).items[0].text.includes('https://s.shopee.com.br/123'))
 assert((await call(a,'save',params)).config)
 for(let i=0;i<2;i++){
 assert((await call(a,'activate',{confirm:true})).active)
 await call(a,'tutorial',{step:2,done:!i})
 assert((await call(a,'me')).active)
 assert.equal((await fetch(root+'/tick',{method:'POST',headers:{'x-cron-token':secret}})).status,202)
 await wait(150)
 assert.equal((await call(a,'me')).accepted,1)
 assert(!(await call(a,'pause')).active)
 }
 assert.equal((await call(b,'me')).accepted,0)
 }finally{global.fetch=original}
})
test('simulador, acesso por convite e login',async()=>{
 const {readFileSync}=await import('node:fs')
 const html=readFileSync('public/index.html','utf8'),app=readFileSync('public/app.js','utf8')
 const elements={}
 for(const [,id] of html.matchAll(/id="([^"]+)"/g)){
  assert(!elements[id],id)
  elements[id]={value:'',setAttribute(){},focus(){},showModal(){this.open=true}}
 }
 const $=id=>elements[id]
 for(const [,id] of app.matchAll(/\$\('([^']+)'\)/g))assert($(id),id)
 const join={}
 Object.assign($('sales'),{value:3});$('ticket').value=100;$('rate').value=8
 const init=app.slice(app.indexOf('function setSignup'),app.indexOf("bind('login'"))
 new Function('$','document','let signup=false;'+init)($,{querySelectorAll:()=>[join]})
 assert.match($('monthly').textContent,/720,00/)
 $('sales').value=0;$('sales').oninput();assert.match($('monthly').textContent,/\s0,00/)
 $('sales').value=2;$('rate').value=3.5;$('rate').oninput();assert.match($('monthly').textContent,/210,00/)
 $('monthly').scrollIntoView=()=>{}
 $('topic1').onclick();$('useOffer').onclick()
 assert.equal($('ticket').value,250)
 assert.match($('monthly').textContent,/525,00/)
 assert($('scenario').textContent.includes($('monthly').textContent))
 $('topic2').onclick();assert.equal($('discountText').textContent,'32% OFF')
 join.onclick();assert($('invite').required&&$('entry').open)
 $('access').onclick();assert($('inviteBox').hidden&&!$('invite').required)
})
