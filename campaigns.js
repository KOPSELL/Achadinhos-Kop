import {check,evolution} from './bot.js'
const delays=[30,45,60,90,120,180,300,600,900]
const phone=/^55[1-9]\d(?:9\d{8}|[2-5]\d{7})$/
export function campaigns({sql,db,open,seal,get,exclusive,hash}){
 db.exec('CREATE TABLE IF NOT EXISTS campaigns(uid TEXT PRIMARY KEY, due INTEGER, payload TEXT); CREATE TABLE IF NOT EXISTS excluded(uid TEXT, contact TEXT, PRIMARY KEY(uid,contact))')
 const read=id=>{const row=sql('SELECT payload FROM campaigns WHERE uid=?').get(id);return row?open(row.payload):{stage:'livre',list:[],ok:0,failed:0,skipped:0}}
 function write(id,q){
  if(q.stage==='finalizada'){delete q.message;q.list=[]}
  sql('INSERT OR REPLACE INTO campaigns(uid,due,payload) VALUES(?,?,?)').run(id,q.stage==='enviando'?q.nextAt:null,seal(q))
 }
 const idle=q=>['finalizada','livre','simulada'].includes(q.stage)
 const blocked=(id,n)=>!!sql('SELECT 1 FROM excluded WHERE uid=? AND contact=?').get(id,hash(id+n))
 const view=q=>({stage:q.stage,version:2,test:false,delay:q.delay,nextAt:q.nextAt,ok:q.ok,failed:q.failed,skipped:q.skipped,pending:q.list.length})
 const hook=a=>hash('dispatch-hook:'+a.token)
 async function incoming(body,secret){
  const name=body.instance
  if(!/^ach-[a-f0-9]{24}$/.test(name))return false
  const row=sql('SELECT id,box FROM users WHERE substr(id,1,24)=?').get(name.slice(4))
  if(!row||hook(open(row.box))!==secret)return false
  const d=body.data,k=d?.key,t=d?.message?.conversation||d?.message?.extendedTextMessage?.text
  const n=[k?.remoteJid,k?.remoteJidAlt].find(x=>/^\d+@s\.whatsapp\.net$/.test(x||''))?.split('@')[0]
  if(n&&k.fromMe===false&&!k.remoteJid?.endsWith('@g.us')&&/^(sair|parar|stop)$/i.test(String(t).trim()))
   sql('INSERT OR IGNORE INTO excluded VALUES(?,?)').run(row.id,hash(row.id+n))
  return true
 }
 async function send(id){
  const q=read(id)
  if(q.stage!=='enviando'||q.nextAt>Date.now())return
  const wa=evolution(open(get(id).box))
  try{
   const s=await wa.state()
   if(s.number!==q.sender)throw Error()
   while(q.list.length&&blocked(id,q.list[0])){q.list.shift();q.skipped++}
   if(!q.list.length){q.stage='finalizada';write(id,q);return}
   // Reserve before the network call so a restart cannot repeat an uncertain delivery.
   const n=q.list.shift()
   q.stage='pausada';q.failed++;write(id,q)
   const reply=await wa.send(n,q.message)
   if(!reply?.key?.id)throw Error()
   q.ok++;q.failed--;q.stage=q.list.length?'enviando':'finalizada'
   q.nextAt=Date.now()+q.delay*1000
  }catch{q.stage='pausada'}
  write(id,q)
 }
 function pump(){
  for(const {uid} of sql('SELECT uid FROM campaigns WHERE due<=? ORDER BY due LIMIT 25').all(Date.now()))
   void exclusive(uid,()=>send(uid)).catch(()=>{})
 }
 setInterval(pump,3000).unref()
 async function run(id,b){
  const q=read(id),action=b.action,a=open(get(id).box),wa=evolution(a)
  if(action==='status')return view(q)
  if(action==='connection')return wa.state()
  if(action==='groups'||action==='members')return wa.dispatchGroups(b)
  if(action==='pair'){check(idle(q)&&!get(id).active,'Pause o robô e finalize a campanha antes de conectar.');return wa.pair()}
  if(action==='cancel'){q.stage='livre';q.list=[];delete q.message;write(id,q);return view(q)}
  if(action==='pause'&&q.stage==='enviando'){q.stage='pausada';write(id,q);return view(q)}
  if(action==='resume'&&q.stage==='pausada'){
   check(q.list.length&&b.sender===q.sender&&(await wa.state()).number===q.sender,'Confira o remetente e os contatos pendentes.')
   q.stage='enviando';q.nextAt=Math.max(q.nextAt,Date.now());write(id,q);return view(q)
  }
  check(['simulate','start'].includes(action)&&idle(q),'Confira sua fila antes de iniciar.')
  check(Array.isArray(b.numbers)&&b.numbers.length>0&&b.numbers.length<=50&&b.numbers.every(n=>typeof n==='string'&&phone.test(n)),'Confira os contatos.')
  check(typeof b.message==='string'&&b.message.trim()&&b.message.length<=2000&&delays.includes(b.delay),'Confira a mensagem e o intervalo.')
  const list=[...new Set(b.numbers)].filter(n=>n!==b.sender&&!blocked(id,n))
  check(list.length,'Nenhum contato elegível.')
  if(action==='simulate')return {...view(q),info:'Simulação • '+list.length+' contatos elegíveis. Nenhuma mensagem enviada.'}
  check(b.consent===true&&typeof b.id==='string'&&/^[a-f0-9-]{36}$/.test(b.id),'Confirme a autorização dos contatos.')
  if(q.id===b.id)return {...view(q),info:'Campanha já registrada. Edite para criar outra.'}
  check(b.sender&&(await wa.state()).number===b.sender,'Confira o WhatsApp conectado.')
  await wa.subscribe(hook(a))
  write(id,{stage:'enviando',id:b.id,list,sender:b.sender,message:b.message.trim(),delay:b.delay,nextAt:Date.now(),ok:0,failed:0,skipped:0})
  await send(id)
  return view(read(id))
 }
 return {run,incoming,send,idle:id=>idle(read(id))}
}