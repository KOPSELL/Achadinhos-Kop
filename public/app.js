const $=id=>document.getElementById(id)
let signup=false,number='',ids=new Set(),timer,qrTimer,dirty=false,active=false
function tell(text){if($('entry').open){$('formError').textContent=text;return}clearTimeout(timer);$('notice').textContent=text;$('notice').hidden=false;timer=setTimeout(()=>$('notice').hidden=true,6500)}
async function api(action,data={}){
 const r=await fetch('/api',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action,...data})})
 const d=await r.json()
 if(!r.ok){if(r.status===401&&!$('panel').hidden)location.reload();throw Error(d.error)}
 return d
}
function bind(id,fn,event='onclick'){
 $(id)[event]=async e=>{e.preventDefault();const btn=$(id).querySelector('button')||$(id);btn.disabled=true
 try{await fn()}catch(err){tell(err.message)}finally{btn.disabled=false}}
}
let configured=false,connected=false,accepted=0
const normalized=x=>x.trim().toLocaleLowerCase('pt-BR')
const searches=()=>new Set(new Map($('terms').value.split(/[,\n]/).map(x=>x.trim()).filter(Boolean).map(x=>[normalized(x),x])).values())
const manual=[...$('setup').querySelectorAll('input')]
const indicators=[...$('setup').querySelectorAll('[role=img]')]
let mask=0
function renderSetup(){
 let total=0
 manual.forEach((input,i)=>{input.checked=!!(mask&(1<<i));if(input.checked)total++})
 indicators.forEach((el,i)=>{
  const ok=[configured,connected,active][i]
  el.classList.toggle('ready',ok)
  el.textContent=ok?'✓':'–'
  el.setAttribute('aria-label',ok?'Concluído':'Pendente')
  if(ok)total++
 })
 $('doneCount').textContent=total+' de 7'
 $('setupBar').value=total
}
manual.forEach((input,step)=>input.onchange=async()=>{
 const done=input.checked
 manual.forEach(c=>c.disabled=true)
 try{mask=(await api('tutorial',{step,done})).tutorial}
 catch{tell('Não foi possível salvar a etapa. Tente novamente.')}
 finally{manual.forEach(c=>c.disabled=false);renderSetup()}
})
$('setup').querySelectorAll('a[href^="#"]').forEach(link=>link.onclick=()=>{
 const target=$(link.hash.slice(1))
 if(target.tagName==='DETAILS'){$('credentials').open=true;target.open=true}
})
function guide(){
 renderSetup()
 const terms=searches()
 let line
 if(active&&!dirty)line=accepted>0?['Cada achadinho é uma nova oportunidade.','Confira na prévia se as próximas ofertas combinam com seu público.']:['Você escolheu os temas. Agora é com o robô!','A primeira busca vai seguir o horário que você definiu.']
 else if(!configured)line=['Comece pela Shopee','Conecte sua conta para gerar ofertas com seu link de afiliado.']
 else if(!connected)line=['Seu primeiro achadinho começa aqui.','Conecte o WhatsApp para escolher os grupos.']
 else if(!ids.size)line=['Pense em quem vai gostar da oferta.','Escolha um grupo que aceite promoções.']
 else if(!terms.size)line=['Que produto seu grupo vive pedindo?','Escolha um tema e veja as ofertas sem enviar.']
 else if(dirty)line=['Um bom achado começa com uma boa busca.','Confira a prévia e salve as alterações.']
 else line=['Tudo pronto para a próxima oferta?','Revise os grupos e os horários antes de ativar.']
 $('motto').textContent=line[0];$('hint').textContent=line[1]
 const interval=Number($('interval').value)
 $('scheduleLabel').textContent='A cada '+(interval>=60?interval/60+' h':interval+' min')+' · '+$('start').value+'h às '+$('end').value+'h · '+$('min').value+'% ou mais'
 const selected=new Set([...terms].map(normalized))
 for(const chip of $('chips').querySelectorAll('button[data-term]'))chip.setAttribute('aria-pressed',String(selected.has(normalized(chip.dataset.term))))
 if($('termCount'))$('termCount').textContent=' · '+terms.size+' de 25'+(terms.size>25?' — remova '+(terms.size-25):'')
 $('activate').hidden=active||dirty||!configured||!connected||!ids.size||!terms.size
}
let scheduleData,clockOffset=0
function nextSearch(now,due,start,end){
 const base=Math.max(now,due)
 const local=new Date(base-3*3600000)
 const hour=local.getUTCHours()
 if(hour>=start&&hour<end)return base
 if(hour>=end)local.setUTCDate(local.getUTCDate()+1)
 local.setUTCHours(start,0,0,0)
 return local.getTime()+3*3600000
}
function renderClock(){
 const d=scheduleData
 if(!d||$('panel').hidden)return
 let box=$('offerClock')
 if(!box){
  box=document.createElement('div');box.id='offerClock'
  box.style.cssText='margin:10px 0 18px;padding:16px 20px;border-radius:18px;background:#172e2c;color:white;display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap'
  $('last').closest('.summary').after(box)
  const label=document.createElement('div'),title=document.createElement('strong'),sub=document.createElement('div'),time=document.createElement('strong')
  title.id='clockTitle';sub.id='clockDetail';time.id='clockTime'
  sub.style.cssText='font-size:13px;color:#ccede3;margin-top:4px;overflow-wrap:anywhere'
  time.style.cssText='font-size:26px;font-variant-numeric:tabular-nums;color:#85f3c8'
  label.style.minWidth='0';label.append(title,sub);box.append(label,time)
 }
 const now=Date.now()+clockOffset
 const seconds=Math.ceil((nextSearch(now,d.due,d.config.start,d.config.end)-now)/1000)
 $('clockTitle').textContent=!d.active?'Envios pausados':seconds?'Próxima busca de oferta em':'Aguardando execução do robô'
 $('clockDetail').textContent=d.active?'Categoria: '+(d.nextTerm||'automática')+' · Envio sujeito à disponibilidade': 'Ative o robô para iniciar a contagem.'
 $('clockTime').textContent=d.active&&seconds?[Math.floor(seconds/3600),Math.floor(seconds/60)%60,seconds%60].map(v=>String(v).padStart(2,'0')).join(':'):'—'
}
setInterval(renderClock,1000)
function stats(d){
 scheduleData=d;clockOffset=(d.serverNow||Date.now())-Date.now();renderClock()
 active=d.active;$('badge').textContent=active?'● Ativo':'Pausado';$('badge').className=active?'on':''
 $('last').textContent=d.note||'Sem envios ainda.';$('total').textContent=d.accepted
 $('pause').hidden=!active;$('activate').hidden=active
 if(d.configured&&!configured)$('credentials').open=false
 configured=d.configured;accepted=d.accepted
 $('credentials').querySelector('summary').textContent=configured?'Alterar credenciais':'Conectar Shopee'
 $('shopeeFirst').classList.toggle('linked',configured)
 $('keys').textContent=configured?'✓ Credenciais validadas':'Use o App ID e o Secret da sua conta.'
 guide()
}
function count(){$('count').textContent=ids.size+(ids.size===1?' grupo selecionado':' grupos selecionados');guide()}
function change(){dirty=true;guide()}
function showGroups(groups){
 $('groups').replaceChildren()
 for(const g of groups){
  const l=document.createElement('label'),c=document.createElement('input')
  c.type='checkbox';c.checked=ids.has(g.id)
  c.onchange=()=>{if(c.checked)ids.add(g.id);else ids.delete(g.id);count();change()}
  l.append(c,document.createTextNode(g.title));$('groups').append(l)
 }
 $('search').value='';count()
}
$('search').oninput=()=>{for(const l of $('groups').children)l.hidden=!l.textContent.toLowerCase().includes($('search').value.toLowerCase())}
async function groups(){
 const d=await api('groups')
 if(number&&number!==d.number){ids.clear();change()}
 number=d.number;ids=new Set([...ids].filter(id=>d.groups.some(g=>g.id===id)))
 connected=true;showGroups(d.groups);$('groupBox').hidden=false
}
function hideQR(){clearTimeout(qrTimer);$('qrbox').hidden=true;$('qr').removeAttribute('src')}
async function state(){
 const d=await api('state')
 $('state').textContent=d.number?'● Conectado · +'+d.number:'Desconectado'
 $('pair').hidden=!!d.number;$('disconnect').hidden=!d.number
 connected=false;guide()
 if(d.number){hideQR();await groups()}
 else{$('groupBox').hidden=true;number=''}
}
async function enter(d){
 if(location.search==='?disparos=1'){location.replace('/disparos');return}
 mask=d.tutorial||0
 $('setup').open=false
 $('entry').close();$('access').hidden=true
 $('panel').hidden=$('exit').hidden=false;$('auth').hidden=true;$('account').textContent=d.email
 $('password').value=$('invite').value=''
 for(const k of ['interval','min','start','end'])$(k).value=d.config[k]
 $('terms').value=d.config.terms.join(', ');ids=new Set(d.config.ids);number=d.config.number||''
 stats(d);try{await state()}catch(e){$('state').textContent=e.message}
}
function setSignup(next){
 signup=next
 $('formError').textContent=''
 $('inviteBox').hidden=!signup
 $('invite').required=signup
 $('password').autocomplete=signup?'new-password':'current-password'
 $('title').textContent=signup?'Criar conta com convite':'Entrar no painel'
 $('enter').textContent=signup?'Criar minha conta →':'Entrar →'
 $('toggle').textContent=signup?'Já tenho conta':'Criar conta com convite'
}
function openLogin(next){
 setSignup(next)
 $('entry').showModal()
 $('email').focus()
}
$('access').onclick=$('existing').onclick=()=>openLogin(false)
for(const button of document.querySelectorAll('.join'))button.onclick=()=>openLogin(true)
$('toggle').onclick=()=>setSignup(!signup)
$('dismissLogin').onclick=()=>$('entry').close()
$('entry').onclose=()=>{$('password').value=$('invite').value=''}
const brl=new Intl.NumberFormat('pt-BR',{style:'currency',currency:'BRL'})
const examples=[
 ['fone Bluetooth','Ofertas de tecnologia','Fone Bluetooth com estojo',100,35],
 ['air fryer','Achadinhos para casa','Air fryer digital de 4 litros',250,40],
 ['kit de maquiagem','Beleza em oferta','Kit de pincéis para maquiagem',50,32]
]
let chosenPrice=100
function demo(index){
 const [term,group,product,price,discount]=examples[index]
 chosenPrice=price
 $('queryText').textContent='Busca por '+term
 $('groupText').textContent=group
 $('productText').textContent=product
 $('priceText').textContent=brl.format(price)
 $('discountText').textContent=discount+'% OFF'
 $('useOffer').textContent='Simular com '+brl.format(price)+' por venda'
 examples.forEach((_,i)=>$('topic'+i).setAttribute('aria-pressed',String(index===i)))
}
examples.forEach((_,i)=>$('topic'+i).onclick=()=>demo(i))
$('useOffer').onclick=()=>{$('ticket').value=chosenPrice;simulate();$('monthly').scrollIntoView({block:'nearest'})}
demo(0)
function simulate(){
 const sales=Number($('sales').value),ticket=Number($('ticket').value),rate=Number($('rate').value)
 const amount=ticket*rate/100
 const total=brl.format(amount*sales*30)
 $('monthly').textContent=total
 $('scenario').textContent='Com '+sales+(sales===1?' venda válida por dia':' vendas válidas por dia')+' pelo seu link, valor médio de '+brl.format(ticket)+' e comissão de '+rate.toLocaleString('pt-BR')+'%, você teria '+total+' em comissões em 30 dias.'
 $('breakdown').textContent=brl.format(amount)+' por venda · '+sales*30+' vendas no mês'
 $('salesValue').textContent=sales
 $('ticketValue').textContent=brl.format(ticket)
 $('rateValue').textContent=rate.toLocaleString('pt-BR')+'%'
 for(const id of ['sales','ticket','rate'])$(id).setAttribute('aria-valuetext',$(id+'Value').textContent)
}
for(const id of ['sales','ticket','rate'])$(id).oninput=simulate
simulate()
bind('login',async()=>enter(await api(signup?'register':'login',{email:$('email').value,password:$('password').value,invite:$('invite').value})),'onsubmit')
bind('exit',async()=>{await api('logout');location.reload()})
bind('refresh',groups)
bind('pair',async()=>{
 hideQR();const d=await api('pair')
 if(d.connected)return state()
 $('qr').src=d.qr;$('qrbox').hidden=false;$('pair').textContent='Gerar novo QR Code'
 const until=Date.now()+50000
 async function watch(){
  try{await state()}catch(e){tell(e.message)}
  if($('qrbox').hidden)return
  if(Date.now()>until){hideQR();tell('Gere outro QR se ainda não conectou.');return}
  qrTimer=setTimeout(watch,4000)
 }
 qrTimer=setTimeout(watch,4000)
})
bind('disconnect',async()=>{if(confirm('Pausar o robô e desconectar o WhatsApp?')){stats(await api('disconnect'));ids.clear();await state()}})
bind('connect',async()=>{
 stats(await api('keys',{appId:$('appId').value,secret:$('secret').value}))
 $('credentials').open=false;$('secret').value=$('appId').value='';$('items').replaceChildren();tell('Shopee validada. Robô pausado.')
},'onsubmit')
for(const k of ['terms','min','interval','start','end'])$(k).oninput=change
function addOptions(parent,options){
 for(const term of options){
  const chip=document.createElement('button')
  chip.type='button';chip.dataset.term=term;chip.textContent=term
  chip.onclick=()=>{
   const t=searches(),current=[...t].find(x=>normalized(x)===normalized(term))
   if(current)t.delete(current)
   else if(t.size>=25)return tell('Você pode escolher até 25 buscas. Remova uma para adicionar outra.')
   else t.add(term)
   $('terms').value=[...t].join(', ');change()
  }
  parent.append(chip)
 }
}
addOptions($('chips'),['Eletrônicos','Casa','Moda','Beleza','Ferramentas','Celulares','Air fryer','Fones','Pets','Brinquedos','Notebooks','Smart TV','Smartwatch','Tênis','Perfumes','Alexa'])
const moreOptions=document.createElement('details')
const moreLabel=document.createElement('summary')
moreLabel.textContent='Mais categorias · 87 opções no total'
moreOptions.append(moreLabel)
for(const [title,options] of Object.entries({"Tecnologia e informática":["Notebooks","Computadores","Placas de vídeo","Processadores","Memória RAM","SSD","Monitores","Teclados","Mouse gamer","Impressoras","Tablets","Carregadores"],"Áudio, games e casa inteligente":["Caixas de som","Smart TV","Smartwatch","Alexa","Câmeras Wi-Fi","Lâmpadas inteligentes","Videogames","Jogos","Controles gamer","Headsets"],"Cozinha e eletrodomésticos":["Cafeteiras","Liquidificadores","Panelas","Utensílios de cozinha","Potes herméticos","Garrafas térmicas","Micro-ondas","Aspiradores","Ventiladores","Robô aspirador"],"Casa e jardim":["Organizadores","Decoração","Móveis","Roupa de cama","Iluminação","Jardinagem","Tapetes","Cortinas","Limpeza"],"Moda e cuidados pessoais":["Moda feminina","Moda masculina","Moda infantil","Tênis","Bolsas","Relógios","Óculos de sol","Perfumes","Maquiagem","Skincare","Produtos para cabelo","Barbearia"],"Esporte e lazer":["Academia","Moda fitness","Futebol","Ciclismo","Pesca","Camping","Piscinas","Churrasco","Instrumentos musicais"],"Auto e moto":["Acessórios automotivos","Acessórios para moto","Som automotivo","Lava jato","Capacetes","Parafusadeiras"],"Família e papelaria":["Fraldas","Bebês","Material escolar","Mochilas","Livros","Artesanato","Artigos para festa","Acessórios para cães","Acessórios para gatos"]})){
 const group=document.createElement('div'),heading=document.createElement('h3')
 heading.textContent=title;group.append(heading)
 addOptions(group,options)
 moreOptions.append(group)
}
$('chips').append(moreOptions)
function settings(){const list=[...searches()];if(list.length>25)throw Error('Escolha até 25 buscas.');return {terms:list.join(', '),interval:+$('interval').value,min:+$('min').value,start:+$('start').value,end:+$('end').value,ids:[...ids],number}}
bind('preview',async()=>{
 $('items').textContent='Buscando novos produtos…'
 try{const d=await api('preview',settings());$('items').textContent=(d.term||'Prévia')+(d.items.length?' · '+d.items.length+' oferta(s)':' · Nenhuma novidade neste filtro.')+(d.next?' · Próxima busca: '+d.next:'')
 for(const item of d.items){const p=document.createElement('p');p.textContent=item.text;if(item.image){const photo=document.createElement('img');photo.src=item.image;photo.alt='Foto do produto';photo.referrerPolicy='no-referrer';photo.style.cssText='display:block;width:160px;max-width:100%;border-radius:12px;margin-bottom:12px';photo.onerror=()=>photo.remove();p.prepend(photo)}$('items').append(p)}}catch(e){$('items').replaceChildren();throw e}
})
bind('save',async()=>{const d=await api('save',settings());dirty=false;stats(d);tell('Preferências salvas. Ative quando quiser começar.')})
bind('activate',async()=>{if(dirty)return tell('Salve as alterações primeiro.');if(confirm('Ativar envios reais para '+ids.size+' grupo(s) autorizados do número +'+number+'?'))stats(await api('activate',{confirm:true}))})
bind('pause',async()=>stats(await api('pause')))
api('me').then(enter).catch(()=>{if(location.search==='?disparos=1')openLogin(false)})
setInterval(async()=>{if(!$('panel').hidden&&!document.hidden&&active){try{stats(await api('me'));if(dirty)change()}catch{}}},15000)
const lesson=$('lessonVideo')
const chapters=[...$('chapters').querySelectorAll('button')]
for(const button of chapters)button.onclick=()=>{
 lesson.currentTime=Number(button.dataset.time)
 lesson.play().catch(()=>tell('Toque em reproduzir ou abra o vídeo em outra aba.'))
 lesson.scrollIntoView({block:'center'})
}
lesson.ontimeupdate=()=>{
 const current=chapters.filter(b=>Number(b.dataset.time)<=lesson.currentTime).pop()
 for(const b of chapters)b.setAttribute('aria-current',String(b===current))
}
$('setup').addEventListener('toggle',()=>{if(!$('setup').open)lesson.pause()})
