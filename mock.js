let name,token
global.fetch=async(url,o)=>{
 const ok=x=>({ok:true,json:async()=>x})
 if(url.includes('fetchInstances'))return ok(name?[{name,token,ownerJid:'5511000000000@s.whatsapp.net'}]:[])
 if(url.includes('instance/create')){({instanceName:name,token}=JSON.parse(o.body));return ok({qrcode:{base64:'abc='}})}
 if(url.includes('connectionState'))return ok({instance:{state:'open'}})
 if(url.includes('fetchAllGroups'))return ok([{id:'123@g.us',subject:'A'}])
 if(url.includes('shopee.com.br'))return ok({data:{productOfferV2:{nodes:[{itemId:42,shopId:1,productName:'Oferta',priceMin:'12',priceDiscountRate:40,offerLink:'https://s.shopee.com.br/'+o.headers.Authorization.split('=')[1].split(',')[0]}]}}})
 if(url.includes('sendText')&&JSON.parse(o.body).number==='123@g.us')return ok({key:{id:'test'}})
 throw Error('mock')
}