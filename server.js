import {campaigns} from './campaigns.js'
import http from 'node:http'
import {pathToFileURL} from 'node:url'
import {readFileSync,mkdirSync} from 'node:fs'
import {DatabaseSync} from 'node:sqlite'
import {createCipheriv,createDecipheriv,randomBytes,createHash,scrypt,timingSafeEqual} from 'node:crypto'
import {promisify} from 'node:util'
import {offers,evolution,inWindow,check} from './bot.js'
const env=process.env
for(const key of ['DATA_KEY','INVITE_CODE','CRON_SECRET','EVOLUTION_URL','EVOLUTION_API_KEY','APP_URL'])if(!env[key])throw Error('Defina '+key)
if(!/^[a-f0-9]{64}$/i.test(env.DATA_KEY)||env.CRON_SECRET.length<24||env.INVITE_CODE.length<16||!env.EVOLUTION_URL.startsWith('https://'))throw Error('Confira as chaves e a URL')
const key=Buffer.from(env.DATA_KEY,'hex'),random=()=>randomBytes(24).toString('hex'),hash=s=>createHash('sha256').update(s).digest('hex')
const dir=env.DATA_DIR||'data'
mkdirSync(dir,{recursive:true})
const db=new DatabaseSync(dir+'/achados.sqlite')
db.exec('PRAGMA journal_mode=WAL; CREATE TABLE IF NOT EXISTS users(id TEXT PRIMARY KEY,email TEXT UNIQUE,pw TEXT,box TEXT,session TEXT,expires INTEGER,active INTEGER DEFAULT 0,due INTEGER DEFAULT 0,idx INTEGER DEFAULT 0,note TEXT DEFAULT ""); CREATE TABLE IF NOT EXISTS history(uid TEXT,gid TEXT,product TEXT,stamp INTEGER,status TEXT,PRIMARY KEY(uid,gid,product))'.replace('DEFAULT ""',"DEFAULT ''"))
db.exec('CREATE TABLE IF NOT EXISTS onboarding(uid TEXT PRIMARY KEY, mask INTEGER NOT NULL DEFAULT 0)')
const progress=id=>sql('SELECT mask FROM onboarding WHERE uid=?').get(id)?.mask??0
const sql=s=>db.prepare(s)
function seal(obj){
 const iv=randomBytes(12),c=createCipheriv('aes-256-gcm',key,iv),payload=Buffer.concat([c.update(JSON.stringify(obj)),c.final()])
 return Buffer.concat([iv,c.getAuthTag(),payload]).toString('base64')
}
function open(value){
 const b=Buffer.from(value,'base64'),c=createDecipheriv('aes-256-gcm',key,b.subarray(0,12))
 c.setAuthTag(b.subarray(12,28));return JSON.parse(Buffer.concat([c.update(b.subarray(28)),c.final()]).toString())
}
const safe=e=>e.safe?e.message:'Falha de comunicação. Confira a conexão antes de tentar novamente.'
const locks=new Set()
async function exclusive(id,fn){
 check(!locks.has(id),'Operação em andamento. Aguarde e tente novamente.')
 locks.add(id);try{return await fn()}finally{locks.delete(id)}
}
const get=id=>sql('SELECT * FROM users WHERE id=?').get(id)
const brasilTime=stamp=>new Date(stamp).toLocaleString('pt-BR',{timeZone:'America/Sao_Paulo',day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit'})
function summary(u){
 const last=sql("SELECT max(stamp) AS stamp FROM history WHERE uid=? AND status='ok'").get(u.id).stamp
 const a=open(u.box)
 return {serverNow:Date.now(),nextTerm:a.config.terms[u.idx%a.config.terms.length],tutorial:progress(u.id),email:u.email,configured:!!a.keys,active:!!u.active,config:a.config,note:(u.note||"")+(u.active&&lastScan?" · Agendador verificado: "+brasilTime(lastScan):"")+(last?" · Último envio aceito: "+brasilTime(last):""),due:u.due,accepted:sql("SELECT count(*) AS n FROM history WHERE uid=? AND status='ok'").get(u.id).n}
}
function pause(id,msg){sql('UPDATE users SET active=0,note=? WHERE id=?').run(msg,id)}
function save(id,a){sql('UPDATE users SET box=?,active=0,idx=0,note=? WHERE id=?').run(seal(a),'Configuração salva. Robô pausado.',id)}
function settings(b){
 const terms=[...new Set(String(b.terms||'').split(/[,\n]/).map(t=>t.trim()).filter(Boolean))]
 check(terms.length&&terms.length<=25&&terms.every(t=>t.length<=70),'Informe de 1 a 25 buscas de até 70 caracteres.')
 const {start,end,min,interval}=b
 check([start,end,min].every(Number.isInteger)&&start>=0&&end<=24&&start<end&&min>=0&&min<=90&&[10,15,30,60,120].includes(interval),'Confira horário, intervalo e desconto.')
 return {terms,start,end,min,interval}
}
async function verify(a){
 const live=await evolution(a).groups()
 check(a.config.number===live.number&&a.config.ids.length&&a.config.ids.every(id=>live.groups.some(g=>g.id===id)),'Conta ou grupo mudou. Selecione os grupos e salve novamente.')
}
db.exec('CREATE TABLE IF NOT EXISTS previews(uid TEXT PRIMARY KEY, state TEXT NOT NULL)')
db.exec('CREATE TABLE IF NOT EXISTS preview_cache(uid TEXT PRIMARY KEY,box TEXT)')
function cachedOffers(id){
 const box=sql('SELECT box FROM preview_cache WHERE uid=?').get(id)?.box
 return box?open(box).filter(x=>Date.now()-x.at<1800000&&(!x.item.expires||x.item.expires>Date.now()/1000)):[]
}
function rememberOffers(id,term,min,batch){
 if(!batch.length)return
 const keys=new Set(batch.map(x=>x.key))
 const rows=batch.map(item=>({term,min,item,at:Date.now()})).concat(cachedOffers(id).filter(x=>!keys.has(x.item.key)))
 sql('INSERT OR REPLACE INTO preview_cache VALUES(?,?)').run(id,seal(rows.slice(0,90)))
}
async function previewOffers(id,a,c){
 const signature=JSON.stringify([c.terms,c.min])
 let state=JSON.parse(sql('SELECT state FROM previews WHERE uid=?').get(id)?.state||'{}')
 if(state.signature!==signature)state={signature,index:0,pages:[],recent:state.recent||[]}
 const saveState=()=>sql('INSERT OR REPLACE INTO previews VALUES(?,?)').run(id,JSON.stringify(state))
 const recent=new Set(state.recent)
 const items=[]
 const until=Date.now()+35000
 let term,lastError
 for(let attempt=0;attempt<Math.max(3,c.terms.length)&&Date.now()<until;attempt++){
  const index=state.index
  term=c.terms[index]
  state.index=(index+1)%c.terms.length
  saveState()
  const page=state.pages[index]||1
  if(attempt)await new Promise(resolve=>setTimeout(resolve,650))
  let batch
  try{batch=await offers(a.keys,term,c.min,page,true)}
  catch(e){if(!e.previewRetry)throw e;lastError=e;continue}
  rememberOffers(id,term,c.min,batch)
  let more=false
  for(const item of batch){
   if(recent.has(item.key))continue
   if(items.length===3){more=true;break}
   items.push(item);recent.add(item.key)
  }
  state.pages[index]=more?page:page%10+1
  if(items.length)break
 }
 if(!items.length){
  const rows=cachedOffers(id).filter(x=>x.min===c.min&&c.terms.includes(x.term))
  const first=rows.find(x=>!recent.has(x.item.key))||rows[0]
  if(first){
   term=first.term+' · prévia salva em '+brasilTime(first.at)+' · confira o preço'
   for(const row of rows)if(row.term===first.term&&row.at===first.at&&items.length<3&&(row===first||!recent.has(row.item.key))){
    items.push(row.item);recent.add(row.item.key)
   }
  }
 }
 state.recent=[...recent].slice(-90)
 saveState()
 if(!items.length&&lastError)throw lastError
 return {items,term,next:c.terms[state.index]}
}
async function processUser(id){
 const u=get(id),a=open(u.box),c=a.config
 if(!u.active||u.due>Date.now()||!inWindow(c))return
 let sending=false
 let term,item
 const tried=[]
 let backup,errors=0,fromCache=false
 const deadline=Date.now()+45000
 try{
  const seen=sql('SELECT 1 FROM history WHERE uid=? AND gid=? AND product=?')
  const fresh=x=>!x.expires||x.expires>Date.now()/1000
  const available=x=>fresh(x)&&c.ids.some(g=>!seen.get(id,g,x.key))
  // The preview path makes a single bounded request. Rotate before retrying a failing term.
  for(let n=0;n<Math.max(3,c.terms.length)&&Date.now()<deadline;n++){
   if(!get(id).active||!inWindow(c))return
   const cursor=u.idx+n
   term=c.terms[cursor%c.terms.length]
   tried.push(term)
   sql('UPDATE users SET idx=?,note=? WHERE id=? AND active=1').run(cursor+1,'Buscando em '+term+' · tentativa '+tried.length,id)
   const page=1+Math.floor(cursor/c.terms.length)%10
   try{
    const batch=await offers(a.keys,term,c.min,page,true)
    rememberOffers(id,term,c.min,batch)
    const candidates=batch.filter(available)
    item=candidates.find(x=>x.image)
    if(!backup&&candidates.length)backup={...candidates[0],term}
   }catch(e){
    if(!e?.previewRetry)throw e
    errors++
    if(errors>=4)break
   }
   if(item)break
   if(n+1<Math.max(3,c.terms.length))await new Promise(resolve=>setTimeout(resolve,450))
  }
  if(!item){
   const rows=cachedOffers(id).filter(x=>x.min===c.min&&c.terms.includes(x.term)&&available(x.item)&&
    (x.item.expires||Date.now()-x.at<600000))
   const row=rows.find(x=>x.item.image)||(!backup&&rows[0])
   if(row){item=row.item;term=row.term;fromCache=true}
   else if(backup&&available(backup)){item=backup;term=backup.term}
  }
  if(!item){
   const note=tried.length+' busca(s) · '+(errors?errors+' falha(s) temporária(s) da Shopee. ':'')+'Sem oferta nova elegível. Nova busca em 2 min.'
   sql('UPDATE users SET due=?,note=? WHERE id=? AND active=1').run(Date.now()+120000,note,id)
   return
  }
  let count=0
  if(item){
   await verify(a)
   for(const gid of c.ids){
    if(!inWindow(c)||!get(id).active||!fresh(item))break
    const reserved=sql("INSERT OR IGNORE INTO history VALUES(?,?,?,?,'pending')").run(id,gid,item.key,Date.now())
    if(!reserved.changes)continue
    sending=true
    sql('UPDATE users SET due=? WHERE id=?').run(Date.now()+c.interval*60000,id)
    const reply=await evolution(a).send(gid,item.text,item.image)
    if(!reply?.key?.id)throw Object.assign(new Error('Sem confirmação'),{temporaryConnection:true})
    sending=false
    sql("UPDATE history SET status='ok',stamp=? WHERE uid=? AND gid=? AND product=?").run(Date.now(),id,gid,item.key)
    count++
   }
  }
  sql('UPDATE users SET due=?,note=? WHERE id=? AND active=1').run(Date.now()+(count?c.interval:2)*60000,tried.length+' busca(s)'+(errors?' · '+errors+' falha(s) temporária(s) da Shopee':'')+(fromCache?' · oferta recente em reserva':'')+(count?' · '+term+(item.image?' com foto':' sem foto')+' · oferta aceita em '+count+' grupo(s).':' · nenhuma oferta nova.'),id)
 }catch(e){
  if(e?.temporaryConnection){
   const note=sending?'WhatsApp sem confirmação. Confira o grupo. A oferta não será repetida.':'Falha temporária ao consultar o WhatsApp. Nova tentativa em 2 min.'
   sql('UPDATE users SET due=?,note=? WHERE id=? AND active=1').run(Date.now()+(sending?c.interval:2)*60000,note,id)
   return
  }
  if(e?.systemError){
   sql('UPDATE users SET due=?,note=? WHERE id=? AND active=1').run(Date.now()+120000,term+' · Shopee retornou erro 10000. Nova busca programada em 2 min.',id)
   return
  }
  if(e?.shopeeRetry){
   sql('UPDATE users SET due=?,note=? WHERE id=? AND active=1').run(Date.now()+c.interval*60000,safe(e)+' Robô ativo. Nova busca no próximo intervalo.',id)
   return
  }
  pause(id,'Pausado. '+safe(e))
 }
}
// One server instance, one lock per account shared by cron, timer and manual operations.
let workers=0,lastScan=0
async function tick(){
 lastScan=Date.now()
 const jobs=[]
 for(const {id} of sql('SELECT id FROM users WHERE active=1 AND due<=? ORDER BY due,id').all(Date.now())){
  if(workers>=4)break
  if(locks.has(id))continue
  try{if(!inWindow(open(get(id).box).config))continue}
  catch{pause(id,'Confira a configuração.');continue}
  workers++
  jobs.push(exclusive(id,()=>processUser(id)).catch(()=>pause(id,'Confira a configuração.')).finally(()=>{workers--}))
 }
 await Promise.all(jobs)
}
function runScheduler(){void tick().catch(()=>console.error('Falha no agendamento'))}
const dispatch=campaigns({sql,db,open,seal,get,exclusive,hash})
const assets=new Map(['index.html','app.js','style.css','disparos.js'].map(p=>['/'+p,readFileSync('public/'+p)]))
const video=readFileSync('public/guia.mp4'),cover=readFileSync('public/guia.png')
function serveGuide(req,res,path){
 const movie=path==='/guia.mp4',buf=movie?video:cover,size=buf.length
 res.setHeader('Content-Type',movie?'video/mp4':'image/png')
 res.setHeader('Cache-Control','public, max-age=3600')
 res.setHeader('Accept-Ranges','bytes')
 let start=0,end=size-1,status=200
 if(req.headers.range && req.method==='GET'){
  const m=/^bytes=(\d*)-(\d*)$/.exec(req.headers.range)
  if(!m||(!m[1]&&!m[2]))start=size
  else if(!m[1])start=Math.max(0,size-Number(m[2]))
  else{start=Number(m[1]);if(m[2])end=Math.min(end,Number(m[2]))}
  if(start>end){res.writeHead(416,{'Content-Range':'bytes */'+size});return res.end()}
  res.setHeader('Content-Range','bytes '+start+'-'+end+'/'+size)
  status=206
 }
 res.setHeader('Content-Length',String(end-start+1))
 res.writeHead(status)
 return res.end(req.method==='HEAD'?undefined:buf.subarray(start,end+1))
}
const dispatchPage=readFileSync('public/disparos.html','utf8')
function currentUser(req){
 const cookie=req.headers.cookie?.match(/(?:^|; )ak=([a-f0-9]{48})(?:;|$)/)?.[1]
 return sql('SELECT * FROM users WHERE session=? AND expires>?').get(hash(cookie||''),Date.now())
}
const attempts=new Map()
setInterval(()=>attempts.clear(),600000).unref()
export async function handle(req,res){
 const respond=(value,status=200)=>{res.writeHead(status,{'Content-Type':'application/json'});res.end(JSON.stringify(value))}
 res.setHeader('Cache-Control','no-store')
 res.setHeader('Content-Security-Policy',"default-src 'self'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'")
 try{
 const pathname=req.url.split('?',1)[0]
 const path=pathname==='/'?'/index.html':pathname
 if(['GET','HEAD'].includes(req.method)&&['/guia.mp4','/guia.png'].includes(path))return serveGuide(req,res,path)
 if(path==='/status'&&req.method==='GET'){
  const healthy=lastScan>0&&Date.now()-lastScan<90000
  res.writeHead(healthy?200:503,{'Content-Type':'text/plain; charset=utf-8'})
  return res.end('Achadinhos Kop · Agendador '+(healthy?'ativo':'aguardando verificação')+(lastScan?' · Última verificação em Brasília: '+brasilTime(lastScan):''))
 }
 if(path==='/disparos'&&req.method==='GET'){
  const user=currentUser(req)
  if(!user){res.writeHead(302,{Location:'/?disparos=1'});return res.end()}
  res.setHeader('Content-Type','text/html; charset=utf-8')
  res.setHeader('Content-Security-Policy',"default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: https://*.susercontent.com https://*.shopeemobile.com https://*.shopee.com.br; frame-ancestors 'none'; base-uri 'none'")
  return res.end(dispatchPage.replace('SESSION_MARK',hash('dispatch:'+user.session)))
 }
 if(req.method==='GET'&&assets.has(path)){
  res.setHeader('Content-Type',(path.endsWith('html')?'text/html':path.endsWith('css')?'text/css':'application/javascript')+'; charset=utf-8')
  return res.end(assets.get(path))
 }
 if(req.method!=='POST')return respond({},404)
 if(path==='/tick'){
  if(hash(req.headers['x-cron-token']||'')!==hash(env.CRON_SECRET))return respond({},403)
  runScheduler()
  return respond({accepted:true},202)
 }
 if(path==='/dispatch-events'){
  let data='';req.setEncoding('utf8');for await(const chunk of req){data+=chunk;check(data.length<100000,'Evento grande.')}
  return respond({},await dispatch.incoming(JSON.parse(data),req.headers['x-dispatch-key'])?200:403)
 }
 check(path==='/api'&&req.headers.origin===env.APP_URL&&req.headers['content-type']?.startsWith('application/json'),'Confira APP_URL ou a origem da requisição.')
 let raw='';req.setEncoding('utf8');for await(const chunk of req){raw+=chunk;check(raw.length<16000,'Dados muito grandes.')}
 const b=JSON.parse(raw),action=b.action
 if(action==='login'||action==='register'){
  const email=String(b.email||'').trim().toLowerCase(),pw=String(b.password||'')
  check(/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)&&email.length<180&&pw.length>=12&&pw.length<=160,'Confira o e-mail e a senha de pelo menos 12 caracteres.')
  const tries=attempts.get(email)||0;check(tries<10&&attempts.size<5000,'Aguarde alguns minutos e tente novamente.');attempts.set(email,tries+1)
  let u=sql('SELECT * FROM users WHERE email=?').get(email)
  const id=u?.id||random(),derived=await promisify(scrypt)(pw,id,64)
  if(action==='register'){
   check(!u&&hash(String(b.invite||''))===hash(env.INVITE_CODE),'Cadastro indisponível. Confira seu convite e e-mail.')
   sql('INSERT INTO users(id,email,pw,box) VALUES(?,?,?,?)').run(id,email,derived.toString('hex'),seal({name:'ach-'+id.slice(0,24),token:random(),config:{terms:[],ids:[],interval:10,min:30,start:8,end:22}}))
  }else check(u&&timingSafeEqual(derived,Buffer.from(u.pw,'hex')),'E-mail ou senha incorretos.')
  attempts.delete(email)
  const session=random()
  sql('UPDATE users SET session=?,expires=? WHERE id=?').run(hash(session),Date.now()+604800000,id)
  res.setHeader('Set-Cookie','ak='+session+'; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=604800')
  return respond(summary(get(id)))
 }
 const u=currentUser(req)
 if(!u)return respond({error:'Entre novamente.'},401)
 const id=u.id
 if(action==='dispatch'){
  if(b.mark!==hash('dispatch:'+u.session))return respond({info:'Entre novamente.'},401)
  try{
   const input=b.input
   const result=['status','connection','groups','members'].includes(input?.action)?await dispatch.run(id,input):await exclusive(id,()=>dispatch.run(id,input))
   return respond(result)
  }catch(e){return respond({info:safe(e)},400)}
 }
 if(action==='logout'){sql('UPDATE users SET session=NULL WHERE id=?').run(id);return respond({})}
 if(action==='tutorial'){
  if(!Number.isInteger(b.step)||b.step<0||b.step>3||typeof b.done!=='boolean')return respond({error:'Etapa inválida.'},400)
  const bit=1<<b.step,mask=b.done?progress(id)|bit:progress(id)&~bit
  sql('INSERT OR REPLACE INTO onboarding(uid,mask) VALUES(?,?)').run(id,mask)
  return respond({tutorial:mask})
 }
 if(action==='me')return respond(summary(u))
 if(action==='pause'){pause(id,'Pausado pelo usuário.');return respond(summary(get(id)))}
 return respond(await exclusive(id,async()=>{
  const a=open(u.box),wa=evolution(a)
  if(action==='state')return wa.state()
  if(action==='groups')return wa.groups()
  if(action==='pair'){check(!u.active,'Pause antes de conectar.');return wa.pair()}
  if(action==='disconnect'){check(dispatch.idle(id),'Finalize ou cancele a campanha em Disparos.');pause(id,'Desconectando');await wa.logout();a.config.ids=[];delete a.config.number;save(id,a)}
  else if(action==='keys'){
   const keys={id:String(b.appId||'').trim(),secret:String(b.secret||'').trim()}
   check(/^\d+$/.test(keys.id)&&keys.secret,'Preencha as duas credenciais.')
   await offers(keys,'casa',0);sql('DELETE FROM preview_cache WHERE uid=?').run(id);a.keys=keys;save(id,a)
  }else if(action==='preview'||action==='save'){
   check(a.keys,'Conecte a Shopee primeiro.')
   const c=settings(b)
   if(action==='preview')return previewOffers(id,a,c)
   check(Array.isArray(b.ids)&&b.ids.length&&b.ids.length<=20,'Escolha de 1 a 20 grupos.')
   a.config={...c,ids:[...new Set(b.ids)],number:b.number}
   await verify(a);save(id,a)
  }else if(action==='activate'){
   check(a.keys&&b.confirm===true,'Confirme a ativação.')
   await verify(a)
   sql('UPDATE users SET active=1,due=?,note=? WHERE id=?').run(Date.now(),'Ativo. Aguardando a próxima verificação do servidor.',id)
  }else check(false,'Comando inválido.')
  return summary(get(id))
 }))
 }catch(e){respond({error:safe(e)},400)}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 http.createServer(handle).listen(Number(env.PORT||3000),'0.0.0.0',()=>{
  setInterval(runScheduler,30000).unref()
  runScheduler()
 })
}
