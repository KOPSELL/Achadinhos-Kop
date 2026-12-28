import {createHash} from 'node:crypto'
export function check(value,reason){if(!value)throw Object.assign(new Error(reason),{safe:true})}
export async function request(url,options,service){
 try{
  const r=await fetch(url,{...options,redirect:'error',signal:AbortSignal.timeout(15000)})
  if([408,502,503,504].includes(r.status))throw Error('temporary')
  check(r.ok,service+' respondeu HTTP '+r.status+'.')
  return await r.json()
 }catch(e){
  if(e?.safe)throw e
  throw Object.assign(new Error(service+' sem resposta válida.'),{safe:true,temporaryConnection:true})
 }
}
function retryNextCycle(reason){
 throw Object.assign(new Error(reason),{safe:true,shopeeRetry:true})
}
export async function offers(keys,term,min,page=1,preview=false){
 let nodes
 for(let attempt=preview?2:0;attempt<3;attempt++){
 const limit=preview?12:[12,6,4][attempt]
 const query='query { productOfferV2(keyword:'+JSON.stringify(term)+',page:'+page+',limit:'+limit+'){ nodes { itemId shopId productName priceMin priceDiscountRate imageUrl offerLink periodEndTime } } }'
 try{
 const body=JSON.stringify({query}),time=Math.floor(Date.now()/1000)
 const sig=createHash('sha256').update(keys.id+time+body+keys.secret).digest('hex')
 const response=await fetch('https://open-api.affiliate.shopee.com.br/graphql',{method:'POST',body,redirect:'error',signal:AbortSignal.timeout(preview?7000:10000),headers:{'Content-Type':'application/json',Authorization:'SHA256 Credential='+keys.id+', Timestamp='+time+', Signature='+sig}})
 const status=response.status
 if(status===429)retryNextCycle('Limite de consultas da Shopee atingido. Aguarde antes de tentar novamente.')
 if(status===401||status===403)check(false,'Acesso recusado pela Shopee. Confira as credenciais e a permissão da API.')
 if(!response.ok){
  check(status===408||status>=500,'Shopee respondeu HTTP '+status+'.')
  throw Error('temporary')
 }
 const data=await response.json()
 nodes=data?.data?.productOfferV2?.nodes
 if(!data?.errors?.length&&Array.isArray(nodes))break
 const error=data?.errors?.[0]
 const code=String(error?.extensions?.code??error?.code??'')
 const message=String(error?.message||'')
 const suffix=/^\d{3,6}$/.test(code)?' (código '+code+')':''
 if(/rate limit|too many|quota|throttl/i.test(message))retryNextCycle('Limite da Shopee atingido'+suffix+'. Tente mais tarde.')
 if(/permission|forbidden|denied|unauthoriz|not authorized/i.test(message))check(false,'Confira a permissão da API de afiliados na Shopee'+suffix+'.')
 if(/invalid signature|invalid credential|invalid app|secret|timestamp/i.test(message))check(false,'A Shopee recusou a autenticação'+suffix+'. Confira App ID e Secret. Se estiverem corretos, verifique o relógio do servidor.')
 if(/cannot query field|syntax error|unknown argument/i.test(message))check(false,'Formato da consulta incompatível com a Shopee'+suffix+'.')
 if(preview&&['1000','10000'].includes(code))throw Object.assign(new Error('Shopee indisponível'+suffix+'. Tente novamente em instantes.'),{safe:true,previewRetry:true})
 if(preview)retryNextCycle('Consulta recusada pela Shopee'+suffix+'.')
 if(attempt===2&&code==='10000')throw Object.assign(new Error('Erro 10000 na consulta à Shopee.'),{safe:true,shopeeRetry:true,systemError:true})
 if(attempt===2)retryNextCycle('Shopee não retornou ofertas em três tentativas'+suffix+'. Tente novamente mais tarde.')
 throw Error('temporary')
 }catch(e){
  if(e.safe)throw e
  if(preview)throw Object.assign(new Error('A Shopee demorou para responder. Tente novamente em instantes.'),{safe:true,previewRetry:true})
  if(attempt===2)retryNextCycle('Shopee indisponível após três tentativas. Tente novamente mais tarde.')
  await new Promise(resolve=>setTimeout(resolve,1100*2**attempt+Math.random()*300))
 }
 }
 const nowSeconds=Math.floor(Date.now()/1000)
 return nodes.filter(x=>x.itemId&&x.productName&&Number(x.priceMin)>0&&Number(x.priceDiscountRate||0)>=min&&(!Number(x.periodEndTime)||Number(x.periodEndTime)>nowSeconds)&&/^https:\/\/(?:[\w-]+\.)*shopee\.(?:com\.br|ee)\//i.test(x.offerLink)).map(x=>{
  const price=Number(x.priceMin).toLocaleString('pt-BR',{style:'currency',currency:'BRL'})
  const title=x.productName.replace(/https?:\/\/\S+/gi,'').replace(/\s+/g,' ').slice(0,180)
  const image=/^https:\/\/(?:[\w-]+\.)+(?:susercontent\.com|shopeemobile\.com|shopee\.com\.br)\/[^\s\\]+$/i.test(x.imageUrl)?x.imageUrl:null
  const discount=Number(x.priceDiscountRate)||0
  const headline=discount>0&&discount<=100?'🔥 *'+discount+'% OFF NA SHOPEE!*':'🛍️ *OLHA ESSE ACHADINHO!*'
  const text=[
   headline+'  #publi',
   '*'+(title.replace(/\*/g,'').trim()||'Oferta da Shopee')+'*',
   '💸 A partir de *'+price+'*',
   '🛒 *Toque aqui pra ver a oferta* 👇\n'+x.offerLink
  ].join('\n\n')
  return {expires:Number(x.periodEndTime)||0,key:x.shopId+'-'+x.itemId,image,text}
 })
}
export function evolution(account){
 const name=account.name,base=process.env.EVOLUTION_URL.replace(/\/+$/,'')
 const call=(path,body,master=false,method=body?'POST':'GET')=>request(base+path,{method,headers:{'Content-Type':'application/json',apikey:master?process.env.EVOLUTION_API_KEY:account.token},body:body?JSON.stringify(body):undefined},'Evolution')
 async function state(){
  let list
  try{list=await call('/instance/fetchInstances?instanceName='+name,null,true)}
  catch(e){if(e.safe&&e.message.includes('404'))return {};throw e}
  check(Array.isArray(list),'Confira a versão da Evolution.')
  const item=list.find(i=>i.name===name)
  if(!item)return {}
  check(!item.token||item.token===account.token,'Instância incompatível.')
  const number=String(item.ownerJid||'').split(/[:@]/)[0]
  const connected=(await call('/instance/connectionState/'+name)).instance?.state==='open'
  return {exists:true,connected,number:connected&&/^\d+$/.test(number)?number:''}
 }
 async function pair(){
  const s=await state()
  if(s.connected)return s
  const created=s.exists?null:await call('/instance/create',{instanceName:name,token:account.token,qrcode:true,integration:'WHATSAPP-BAILEYS'},true)
  const qr=created?.qrcode?.base64||(await call('/instance/connect/'+name)).base64
  check(typeof qr==='string'&&/^(data:image\/png;base64,)?[a-zA-Z0-9+/=]+$/.test(qr),'Aguarde alguns segundos e gere o QR novamente.')
  return {qr:qr.startsWith('data:')?qr:'data:image/png;base64,'+qr}
 }
 async function groups(){
  const s=await state()
  check(s.number,'Conecte o WhatsApp primeiro.')
  const data=await call('/group/fetchAllGroups/'+name+'?getParticipants=false')
  const rows=Array.isArray(data)?data:data?.groups??data?.data
  check(Array.isArray(rows),'Não foi possível listar os grupos.')
  return {number:s.number,groups:rows.filter(g=>/^\d+(-\d+)?@g\.us$/.test(g.id)).map(g=>({id:g.id,title:g.subject||'Sem nome'}))}
 }
 async function dispatchGroups(input){
  const {action}=input,{connected,number}=await state()
  const problem=msg=>check(false,msg)
  const stateName=connected?'open':'closed'
  if(stateName!=='open'||!number)problem('Conecte o WhatsApp para ver os grupos.')
  const data=await call('/group/fetchAllGroups/'+name+'?getParticipants=false')
  const rows=Array.isArray(data)?data:data?.groups??data?.data
  if(!Array.isArray(rows))problem('A Evolution não retornou uma lista de grupos.')
  const unique=new Map()
  for(const g of rows){
   if(!g?.id||unique.has(g.id))continue
   const size=Number(g.size)
   unique.set(g.id,{id:g.id,name:String(g.subject||'').trim()||'Grupo sem nome',
    size:g.size!=null&&g.size!==''&&Number.isSafeInteger(size)&&size>=0?size:null})
  }
  if(action==='members'){
   const {groupId,limit,existing,sender}=input
   if(sender!==number||!unique.has(groupId)||!/^\d+(?:-\d+)?@g\.us$/.test(groupId))problem('Atualize os grupos desta conta.')
   if(!Number.isInteger(limit)||limit<1||limit>50||!Array.isArray(existing)||existing.length+limit>50||existing.some(v=>typeof v!=='string'||!/^55\d{10,11}$/.test(v)))problem('Confira o limite de 50 destinatários.')
   const result=await call('/group/participants/'+name+'?groupJid='+encodeURIComponent(groupId))
   const members=Array.isArray(result)?result:result?.participants??result?.data?.participants??result?.data
   if(!Array.isArray(members))problem('A Evolution não retornou os participantes deste grupo.')
   const seen=new Set([number,...existing]),numbers=[]
   for(const p of members){
    const fields=[p?.phoneNumber,p?.pn,p?.phone,p?.jid,p?.id,p]
    const phone=fields.map((v,i)=>{
     if(typeof v!=='string')return ''
     if(i>=3&&!v.endsWith('@s.whatsapp.net')&&!v.endsWith('@c.us'))return ''
     return v.replace(/(?::\d+)?@(?:s\.whatsapp\.net|c\.us)$/,'').replace(/[ ()+.-]/g,'')
    }).find(v=>/^55[1-9]\d(?:9\d{8}|[2-5]\d{7})$/.test(v))
    if(!phone||seen.has(phone))continue
    seen.add(phone);numbers.push(phone)
    if(numbers.length===limit)break
   }
   return {number,numbers}
  }
  return {number,groups:[...unique.values()].sort((a,b)=>a.name.localeCompare(b.name,'pt-BR'))}
 }

 const subscribe=secret=>call('/webhook/set/'+name,{webhook:{enabled:true,url:new URL('/dispatch-events',process.env.APP_URL).href,headers:{'x-dispatch-key':secret},byEvents:false,base64:false,events:['MESSAGES_UPSERT']}})
 return {state,pair,groups,dispatchGroups,subscribe,logout:()=>call('/instance/logout/'+name,null,false,'DELETE'),send:(number,text,image)=>image?call('/message/sendMedia/'+name,{number,mediatype:'image',media:image,caption:text,fileName:'achadinho.jpg',mimetype:'image/jpeg'}):call('/message/sendText/'+name,{number,text})}
}
export function inWindow(config,now=new Date()){
 const hour=Number(now.toLocaleString('en-GB',{timeZone:'America/Sao_Paulo',hour:'2-digit',hourCycle:'h23'}))
 return hour>=config.start&&hour<config.end
}
