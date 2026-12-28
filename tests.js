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
 const vid=await fetch(root+'/guia.mp4')
 assert.equal(vid.headers.get('content-type'),'video/mp4')
 assert.equal(vid.body.toString('ascii',4,8),'ftyp')
 assert.equal((await fetch(root+'/guia.png')).headers.get('content-type'),'image/png')
 for(const range of ['bytes=0-1','bytes=-20','bytes=200-']){
  const part=await fetch(root+'/guia.mp4',{headers:{range}})
  assert.equal(part.status,206)
  assert.deepEqual(part.body,range==='bytes=0-1'?vid.body.subarray(0,2):vid.body.subarray(range==='bytes=-20'?-20:200))
 }
 assert.equal((await fetch(root+'/guia.mp4',{headers:{range:'bytes=99-1'}})).status,416)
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
 await wait(1300)
 assert.equal((await call(a,'me')).accepted,1)
 assert(!(await call(a,'pause')).active)
 }
 assert.equal((await call(b,'me')).accepted,0)
 assert.equal((await fetch(root+'/disparos')).status,302)
 const page=async cookie=>(await fetch(root+'/disparos',{headers:{cookie}})).body
 const mark=async cookie=>(await page(cookie)).match(/data-mark="([a-f0-9]+)"/)[1]
 const ma=await mark(a),mb=await mark(b)
 assert.notEqual(ma,mb)
 assert(!(await page(a)).includes('type="password"'))
 const act=(cookie,input,token=cookie===a?ma:mb)=>call(cookie,'dispatch',{input,mark:token})
 assert((await act(b,{action:'status'},ma)).info)
 const mock=global.fetch
 let sends=0,number=group.number,hook,instance
 global.fetch=async(url,opt)=>{
  const ok=x=>({ok:true,json:async()=>x})
  if(url.includes('fetchInstances')){
   instance=new URL(url).searchParams.get('instanceName')
   return ok([{name:instance,ownerJid:number+'@s.whatsapp.net'}])
  }
  if(url.includes('/webhook/set/')){hook=JSON.parse(opt.body).webhook;return ok({})}
  if(url.includes('sendText')){sends++;return ok({key:{id:'ok'}})}
  return mock(url,opt)
 }
 const draft={action:'start',numbers:['5511999991111','5511999992222'],id:crypto.randomUUID(),message:'Teste',delay:30,consent:true,sender:number}
 assert((await act(a,{...draft,consent:false})).info)
 assert((await act(a,{...draft,action:'simulate'})).info)
 assert.equal(sends,0)
 assert.equal((await act(a,draft)).pending,1)
 assert.equal(sends,1)
 assert.equal((await act(b,{action:'status'})).stage,'livre')
 await act(b,{action:'cancel'})
 assert.equal((await act(a,{action:'pause'})).pending,1)
 number='5511988889999'
 assert((await act(a,{action:'resume',sender:draft.sender})).info)
 number=group.number
 const event={instance,data:{key:{fromMe:false,remoteJid:draft.numbers[1]+'@s.whatsapp.net'},message:{conversation:'SAIR'}}}
 const incoming=headers=>fetch(root+'/dispatch-events',{method:'POST',headers,body:JSON.stringify(event)})
 assert.equal((await incoming({})).status,403)
 assert.equal((await incoming(hook.headers)).status,200)
 await act(a,{action:'cancel'})
 assert.equal((await act(a,{...draft,id:crypto.randomUUID()})).stage,'finalizada')
 assert.equal(sends,2)
 const realNow=Date.now
 try{
  const more={...draft,numbers:['5511999993333','5511999994444'],id:crypto.randomUUID()}
  const queued=await act(a,more)
  assert.equal(queued.pending,1)
  assert.equal(sends,3)
  Date.now=()=>queued.nextAt+1
  await wait(3250)
  assert.equal(sends,4)
  assert.equal((await act(a,{action:'status'})).stage,'finalizada')
  assert.equal((await act(b,{action:'status'})).ok,0)
 }finally{Date.now=realNow}
 // The internal scheduler and the authenticated n8n webhook may fire together.
 const trigger=()=>fetch(root+'/tick',{method:'POST',headers:{'x-cron-token':secret}})
 let mode='partial',queries=0,accepted=0
 global.fetch=async(url,opt)=>{
  if(url.includes('shopee.com.br')){
   queries++
   if(mode==='limited')return {ok:false,status:429}
   if(mode==='down'||queries===1)return {ok:true,json:async()=>({errors:[{extensions:{code:1000}}]})}
   return {ok:true,json:async()=>({data:{productOfferV2:{nodes:[1,2,3].map(itemId=>({itemId,shopId:7,productName:'Oferta',priceMin:15,priceDiscountRate:40,periodEndTime:Math.floor(Date.now()/1000)+(itemId===2?120:3600),imageUrl:'https://img.susercontent.com/a',offerLink:'https://s.shopee.com.br/'+itemId}))}}})}
  }
  if(url.includes('sendMedia')){accepted++;return {ok:true,json:async()=>({key:{id:'mock'}})}}
  return mock(url,opt)
 }
 try{
  assert((await call(a,'save',{...params,terms:'casa,cozinha'})).config)
  assert((await call(a,'activate',{confirm:true})).active)
  await Promise.all([trigger(),trigger()])
  await wait(900)
  const first=await call(a,'me')
  assert.equal(accepted,1)
  assert.equal(queries,2)
  await trigger();await wait(80)
  assert.equal(accepted,1)
  Date.now=()=>first.due+1
  mode='down'
  await trigger();await wait(1350)
  const second=await call(a,'me')
  assert.equal(accepted,2)
  assert.match(second.note,/reserva/)
  assert(second.active)
  Date.now=()=>second.due+1
  await trigger();await wait(1350)
  const third=await call(a,'me')
  assert.equal(accepted,2)
  assert.match(third.note,/Sem oferta nova/)
  assert.equal(third.due-Date.now(),120000)
  mode='limited'
  Date.now=()=>third.due+1
  await trigger();await wait(100)
  const limited=await call(a,'me')
  assert.equal(limited.due-Date.now(),600000)
  assert.equal(accepted,2)
  await call(a,'pause')
 }finally{Date.now=realNow;global.fetch=mock}
 await call(a,'logout')
 assert((await act(a,{action:'status'})).error)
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
 for(const [,id] of app.matchAll(/\$\('([^']+)'\)/g))assert($(id)||app.includes(".id='"+id+"'"),id)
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

test('capítulos do tutorial e pausa ao fechar',async()=>{
 const {readFileSync}=await import('node:fs')
 const html=readFileSync('public/index.html','utf8')
 const buttons=[...html.matchAll(/data-time="(\d+)"/g)].map(m=>({dataset:{time:m[1]},setAttribute(k,v){this.current=v}}))
 const play={play:async()=>{},scrollIntoView(){},pause(){this.paused=true}}
 const setup={addEventListener(k,fn){this.toggle=fn}}
 const app=readFileSync('public/app.js','utf8')
 new Function('$',app.slice(app.indexOf('const lesson=')))(id=>({lessonVideo:play,setup,chapters:{querySelectorAll:()=>buttons}})[id])
 assert.deepEqual(buttons.map(b=>{b.onclick();play.ontimeupdate();assert.equal(b.current,'true');return play.currentTime}),[0,6,12,18,36,48,60])
 setup.toggle();assert(play.paused)
})

test('tutorial fechado no primeiro acesso e em contas existentes',async()=>{
 const {readFileSync}=await import('node:fs')
 const html=readFileSync('public/index.html','utf8'),app=readFileSync('public/app.js','utf8')
 assert(html.includes('<details id="setup">'))
 assert(html.includes('Tem dúvidas? Ver tutorial em vídeo'))
 assert(html.indexOf('id="lessonVideo"')<html.indexOf('id="checklist"'))
 assert(html.includes('</details></details>\n<section class="summary">'))
 assert.deepEqual(app.split('\n').filter(line=>line.includes("$('setup').open=")).map(x=>x.trim()),["$('setup').open=false"])
})

test('Shopee é a primeira ação no painel e na orientação',async()=>{
 const {readFileSync}=await import('node:fs')
 const html=readFileSync('public/index.html','utf8'),js=readFileSync('public/app.js','utf8')
 assert(html.includes('<details id="credentials"><summary>Conectar Shopee</summary>'))
 assert(html.indexOf('id="credentials"')<html.indexOf('id="setup"'))
 assert(html.indexOf('id="connect"')<html.indexOf('id="pair"'))
 assert(js.indexOf('if(!configured)line=')>=0&&js.indexOf('if(!configured)line=')<js.indexOf('if(!connected)line='))
})

test('atalho de disparos no topo do painel abre em nova aba',async()=>{
 const {readFileSync}=await import('node:fs')
 const html=readFileSync('public/index.html','utf8')
 const top=html.slice(html.indexOf('id="panel"'),html.indexOf('id="shopeeFirst"'))
 assert(top.includes('href="/disparos" target="_blank" rel="noopener noreferrer"'))
 assert(top.includes('Bot de Disparos'))
})

test('Disparos usa a sessão da página sem pedir senha ou transmitir credenciais',async()=>{
 const {readFileSync}=await import('node:fs')
 const html=readFileSync('public/disparos.html','utf8'),js=readFileSync('public/disparos.js','utf8')
 assert(!html.includes('type="password"'))
 assert(!js.includes('Authorization'))
 const nodes=Object.fromEntries([...html.matchAll(/id="([^"]+)"/g)].map(([,id])=>[id,{value:'',hidden:true,removeAttribute(){},replaceChildren(){}}]))
 const actions=[]
 const mock=async(url,o)=>{
  const data=JSON.parse(o.body)
  assert.equal(url,'/api');assert.equal(data.mark,'test')
  actions.push(data.input.action)
  return {ok:true,json:async()=>({version:2,stage:'livre',test:false,connected:false})}
 }
 new Function('document','fetch','window','setInterval','setTimeout',js)({getElementById:id=>nodes[id],documentElement:{dataset:{mark:'test'}}},mock,{addEventListener(){}},()=>{},()=>{})
 await new Promise(r=>setImmediate(r))
 assert.deepEqual(actions,['status','connection'])
 assert.equal(nodes.pair.hidden,false)
})

test('legenda destaca o desconto real e termina com um único link da Shopee',async()=>{
 const prev=global.fetch
 try{
  const offerLink='https://s.shopee.com.br/abc'
  const nodes=[45,0].map((priceDiscountRate,itemId)=>({itemId:itemId+1,productName:'Fone Bluetooth https://example.org',priceMin:49.9,priceDiscountRate,offerLink}))
  global.fetch=async()=>({ok:true,json:async()=>({data:{productOfferV2:{nodes}}})})
  const [sale,regular]=await offers({id:'1',secret:'2'},'fone',0)
  assert.ok(sale.text.startsWith('🔥 *45% OFF NA SHOPEE!*'))
  assert.ok(!regular.text.includes('% OFF'))
  for(const {text} of [sale,regular]){
   assert.match(text,/\*Fone Bluetooth\*/)
   assert.match(text,/A partir de \*R\$\s49,90\*/)
   assert.ok(text.endsWith('👇\n'+offerLink))
   assert.equal(text.match(/https:/g).length,1)
  }
 }finally{global.fetch=prev}
})
