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
 return {state,pair,groups,logout:()=>call('/instance/logout/'+name,null,false,'DELETE'),send:(number,text)=>call('/message/sendText/'+name,{number,text})}
}
export function inWindow(config,now=new Date()){
 const hour=Number(now.toLocaleString('en-GB',{timeZone:'America/Sao_Paulo',hour:'2-digit',hourCycle:'h23'}))
 return hour>=config.start&&hour<config.end
}
