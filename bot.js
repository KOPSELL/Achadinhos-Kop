import {createHash} from 'node:crypto'
export function check(value,reason){if(!value)throw Object.assign(new Error(reason),{safe:true})}
export async function request(url,options,service){
 const r=await fetch(url,{...options,redirect:'error',signal:AbortSignal.timeout(15000)})
 check(r.ok,service+' respondeu HTTP '+r.status+'.')
 return r.json()
}
export async function offers(keys,term,min){
 const query='query { productOfferV2(keyword:'+JSON.stringify(term)+',page:1,limit:30){ nodes { itemId shopId productName priceMin priceDiscountRate offerLink periodEndTime } } }'
 const body=JSON.stringify({query}),time=Math.floor(Date.now()/1000)
 const sig=createHash('sha256').update(keys.id+time+body+keys.secret).digest('hex')
 const data=await request('https://open-api.affiliate.shopee.com.br/graphql',{method:'POST',body,headers:{'Content-Type':'application/json',Authorization:'SHA256 Credential='+keys.id+', Timestamp='+time+', Signature='+sig}},'Shopee')
 const nodes=data.data?.productOfferV2?.nodes
 check(!data.errors?.length&&Array.isArray(nodes),'Shopee recusou a consulta. Confira App ID, segredo e permissão da API de afiliados.')
 return nodes.filter(x=>x.itemId&&x.productName&&Number(x.priceMin)>0&&Number(x.priceDiscountRate||0)>=min&&(!Number(x.periodEndTime)||Number(x.periodEndTime)>time)&&/^https:\/\/(?:[\w-]+\.)*shopee\.(?:com\.br|ee)\//i.test(x.offerLink)).map(x=>{
  const price=Number(x.priceMin).toLocaleString('pt-BR',{style:'currency',currency:'BRL'})
  const title=x.productName.replace(/https?:\/\/\S+/gi,'').replace(/\s+/g,' ').slice(0,180)
  return {key:x.shopId+'-'+x.itemId,text:'🛍️ *'+title+'*\n\nA partir de *'+price+'*'+(x.priceDiscountRate>0?' · '+Number(x.priceDiscountRate)+'% OFF':'')+'\n\n'+x.offerLink+'\n\nLink de afiliado • Posso receber comissão. Preço sujeito a alteração.'}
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
 return {state,pair,groups,dispatchGroups,subscribe,logout:()=>call('/instance/logout/'+name,null,false,'DELETE'),send:(number,text)=>call('/message/sendText/'+name,{number,text})}
}
export function inWindow(config,now=new Date()){
 const hour=Number(now.toLocaleString('en-GB',{timeZone:'America/Sao_Paulo',hour:'2-digit',hourCycle:'h23'}))
 return hour>=config.start&&hour<config.end
}
