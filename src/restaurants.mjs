import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { prepareStatement } from './database.mjs';
import { isCents } from '../public/pricing.mjs';
import { currentQuote, orderTotal, restaurantCartOptions } from '../public/cook-order.mjs';

const providerNames = {
  uber: 'Uber Consumer Delivery', olo: 'Olo', doordash: 'DoorDash',
  grubhub: 'Grubhub', direct: 'Direct restaurant partners',
};
const config=process.env.MARKET_RESTAURANT_CONFIG ? JSON.parse(readFileSync(process.env.MARKET_RESTAURANT_CONFIG,'utf8')) : {};
const methods=['Pickup','Delivery'];
export const cuisines=['Any','Fast food','Pizza','Restaurant','Takeout','Family meals'];
const categories=['Family bundle','Value menu','Combo','Entrée','Coupon','Loyalty','Promotion'];
const clip=(value,max=150)=>typeof value==='string'?value.trim().slice(0,max):'';
const key=value=>typeof value==='string'&&/^[\w.-]{1,100}$/.test(value);
const failure=(status,message)=>Object.assign(new Error(message),{status});
const healthRead=prepareStatement('SELECT health,checked,success FROM provider_health WHERE id=?');
const healthWrite=prepareStatement(`INSERT INTO provider_health VALUES (?,?,?,?) ON CONFLICT(id)
  DO UPDATE SET health=excluded.health,checked=excluded.checked,success=COALESCE(excluded.success,provider_health.success)`);
function healthStatus(id) {
  const row=healthRead.get('restaurant:'+id);
  return row?{state:row.health,lastChecked:row.checked,lastSuccess:row.success}:{state:'Awaiting retrieval'};
}
function mark(id,state,success){
  const stamp=new Date().toISOString();
  healthWrite.run('restaurant:'+id,state,stamp,success?stamp:null);
}
const handoffs=new Map();
function url(input) {
  const found=URL.parse(input);
  return found&&found.protocol==='https:'&&!found.username&&!found.password&&!found.port ? found:null;
}
function provider(id) {
  const entry=Object.hasOwn(providerNames,id)&&config[id];
  if(!entry?.confirmed || entry.confirmed!==true || !clip(entry.reference) || !Array.isArray(entry.scopes)) return null;
  return entry;
}
function endpoint(id) {
  const entry=provider(id);
  const address=url(entry?.endpoint);
  if (!address||address.hash||address.search||!['discovery','menu','quote','comparison'].every(scope=>entry.scopes.includes(scope))
      || !/^[A-Z][A-Z0-9_]+$/.test(entry.credentialEnv??'')||!process.env[entry.credentialEnv]
      || !Array.isArray(entry.hosts)||!entry.hosts.length||!entry.hosts.every(host=>/^[a-z0-9.-]+$/i.test(host))) return null;
  return { base:address.href.replace(/\/$/,''), token:process.env[entry.credentialEnv], hosts:new Set(entry.hosts.map(host=>host.toLowerCase())), scopes:entry.scopes };
}
export function restaurantStatus() {
  return Object.entries(providerNames).map(([id,name])=>({id,name,enabled:Boolean(endpoint(id)),authorization:provider(id)?'Approval recorded':'Authorization required',
    accountLink: Boolean(linkConfig(id)), checkout: endpoint(id)?.scopes.includes('checkout-handoff')??false,
    health: endpoint(id)?healthStatus(id):{state:'Disabled'} }));
}
async function invoke(adapter,path,payload,accountToken) {
  const response=await fetch(adapter.base+'/'+path,{method:'POST',redirect:'error',signal:AbortSignal.timeout(8000),
    headers:{authorization:'Bearer '+adapter.token,'content-type':'application/json',
      ...(accountToken?{'x-customer-authorization':'Bearer '+accountToken}:{})},body:JSON.stringify(payload)});
  if(!response.ok) {await response.body?.cancel();throw failure(502,'Restaurant provider unavailable.');}
  const reader=response.body.getReader();
  const chunks=[];let bytes=0;
  while (true) {
    const result=await reader.read();if(result.done)break;
    bytes+=result.value.length;
    if(bytes>1_500_000){await reader.cancel();throw failure(502,'Invalid restaurant provider response.');}
    chunks.push(result.value);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}
async function record(id, operation) {
  try {
    const result=await operation();
    const unavailable=result?.unavailable??0;
    mark(id,unavailable?'Some requests unavailable':'Healthy',!unavailable||result.methods?.some(row=>row.quotes.length));
    return result;
  } catch(error) { mark(id,'Unavailable',false);throw error; }
}
function verifiedSource(value,adapter) {
  const target=url(value);return target&&adapter.hosts.has(target.hostname)?target.href:null;
}
function restaurant(row, id, zip, adapter, now=Date.now()) {
  const methodsFound=Array.isArray(row.methods)?[...new Set(row.methods.filter(method=>methods.includes(method)))]:[];
  const sourceUrl=verifiedSource(row.sourceUrl,adapter);
  if(row.zip!==zip||row.available!==true||!key(row.id)||!clip(row.name)||!clip(row.address,250)||!methodsFound.length
    || !sourceUrl||!currentQuote(row,now)||!Number.isFinite(row.distance)||row.distance<0||row.distance>100) return null;
  return {id:row.id,provider:id,providerName:providerNames[id],name:clip(row.name),address:clip(row.address,250),
    zip,methods:methodsFound,distance:row.distance,category:clip(row.category),sourceUrl,retrievedAt:row.retrievedAt,expiresAt:row.expiresAt};
}
async function discoverOne(id,adapter,zip,radius,category,query){
  const data=await invoke(adapter,'restaurants',{zip,radius,category,query});
  if(!Array.isArray(data.restaurants)||data.restaurants.length>150) throw failure(502,'Invalid restaurant listing.');
  return data.restaurants.filter(row=>row&&row.distance<=radius)
    .map(row=>restaurant(row,id,zip,adapter)).filter(Boolean);
}
export async function discoverDining({zip,radius,category,query}){
  const list=Object.keys(providerNames).flatMap(id=>{
    const adapter=endpoint(id);
    return adapter?[[id,adapter]]:[];
  });
  const results=await Promise.allSettled(list.map(([id,adapter])=>record(id,()=>discoverOne(id,adapter,zip,radius,category,query))));
  return { providers:restaurantStatus(), restaurants:results.flatMap(result=>result.value??[]).sort((a,b)=>a.distance-b.distance) };
}
export function normalizeMenu(data, merchant, method, adapter) {
  if(!Array.isArray(data.packages)||data.packages.length>100||data.restaurantId!==merchant.id||data.zip!==merchant.zip||data.method!==method) {
    throw failure(502,'Restaurant menu could not be verified.');
  }
  const seen=new Set();
  return data.packages.flatMap(row=>{
    if(!row||!key(row.id)||seen.has(row.id)||!clip(row.name)||!currentQuote(row)||row.available!==true||typeof row.membersOnly!=='boolean'
      || !categories.includes(row.category)||!isCents(row.priceCents)||!Number.isInteger(row.serves)||row.serves<1||row.serves>60
      || !Number.isInteger(row.max)||row.max<1||row.max>100||!verifiedSource(row.sourceUrl,adapter))return [];
    seen.add(row.id);
    return [{id:row.id,name:clip(row.name),category:row.category,available:true,membersOnly:row.membersOnly,serves:row.serves,max:row.max,
      priceCents:row.priceCents,terms:clip(row.terms,400),retrievedAt:row.retrievedAt,expiresAt:row.expiresAt,
      sourceUrl:verifiedSource(row.sourceUrl,adapter)}];
  });
}
function keyedPacks(rows) {
  return rows.map(row=>[row.id,row.qty]).sort((a,b)=>a[0].localeCompare(b[0]));
}
export function diningQuote(row,merchant,method,option,request,adapter,accountId) {
  const sourceUrl=verifiedSource(row?.sourceUrl,adapter);
  if(!sourceUrl||row.restaurantId!==merchant.id||row.zip!==merchant.zip||row.method!==method||row.available!==true
    ||row.currency!=='USD'||!currentQuote(row)||!Array.isArray(row.packs)||row.packs.length!==option.packs.length
    ||JSON.stringify(keyedPacks(row.packs.filter(item=>key(item?.id)&&Number.isInteger(item?.qty))))!==JSON.stringify(keyedPacks(option.packs)))return null;
  const keys=['subtotal','tax','delivery','service','other','tip','discount'];
  const cost=Object.fromEntries(keys.map(key=>[key,isCents(row.cost?.[key])?row.cost[key]:null]));
  if(cost.tip!==null&&cost.tip!==request.tip||method==='Pickup'&&cost.delivery!==null&&cost.delivery!==0)return null;
  const complete=orderTotal(cost);
  const addressVerified=method==='Pickup'||Boolean(request.address&&row.destinationVerified===true);
  const verifiedCheckout=addressVerified&&complete!==null&&row.checkoutVerified===true&&Number.isSafeInteger(row.totalCents)&&row.totalCents===complete;
  const checkout=verifiedCheckout&&adapter.scopes.includes('checkout-handoff')&&verifiedSource(row.checkoutUrl,adapter);
  let handoff=null;
  if(checkout&&accountId){
    const now=Date.now();
    for(const [token,record]of handoffs)if(record.expires<=now)handoffs.delete(token);
    if(handoffs.size<5000){
      handoff=randomBytes(24).toString('base64url');
      handoffs.set(handoff,{url:checkout,expires:Math.min(now+5*60_000,Date.parse(row.expiresAt),Date.parse(row.retrievedAt)+10*60_000),accountId});
    }
  }
  return {provider:merchant.provider,providerName:merchant.providerName,restaurant:merchant.name,restaurantId:merchant.id,
    address:merchant.address,zip:merchant.zip,method,cost,verifiedCheckout,total:verifiedCheckout?complete:null,handoff,
    servings:option.portions,extra:option.extra,packs:option.packs,sourceUrl,
    retrievedAt:row.retrievedAt,expiresAt:row.expiresAt,discountTerms:clip(row.discountTerms,400)};
}
export async function quoteDining(request, actor) {
  const adapter=endpoint(request.provider);
  if(!adapter)throw failure(503,'Approved restaurant quote access is unavailable.');
  return record(request.provider,async()=>{
    const [merchant]=(await discoverOne(request.provider,adapter,request.zip,request.radius,'Any',request.name))
      .filter(row=>row.id===request.restaurantId);
    if(!merchant)throw failure(404,'Restaurant availability could not be verified for this ZIP.');
    const sources=await Promise.allSettled(merchant.methods.filter(method=>!request.method||method===request.method).map(async method=>{
      const token=request.useLinked&&actor&&adapter.scopes.includes('linked-quotes')?linkedCredential(actor.id,request.provider):null;
      const menu=normalizeMenu(await invoke(adapter,'menu',{zip:request.zip,restaurantId:merchant.id,method},token),merchant,method,adapter);
      const choices=restaurantCartOptions(menu,request.servings,{leftovers:request.leftovers,members:Boolean(token)});
      const quoted=await Promise.allSettled(choices.map(async option=>{
        const data=await invoke(adapter,'quote',{ zip:request.zip,restaurantId:merchant.id,method,packs:option.packs.map(({id,qty})=>({id,qty})),
          tip:request.tip,couponCode:request.couponCode,address:method==='Delivery'?request.address:undefined },token);
        return diningQuote(data,merchant,method,option,request,adapter,actor?.id);
      }));
      return {method,menu,quotes:quoted.flatMap(row=>row.value?[row.value]:[]),
        unavailable:quoted.filter(row=>row.status==='rejected'||!row.value).length};
    }));
    const ready=sources.flatMap(row=>row.value?[row.value]:[]);
    return { merchant, methods:ready,
      unavailable:sources.filter(row=>row.status==='rejected').length+ready.reduce((sum,row)=>sum+row.unavailable,0) };
  });
}
export function releaseCheckout(token,actor,confirmed){
  const entry=handoffs.get(token);
  if(!actor||confirmed!==true||!entry||entry.accountId!==actor.id||entry.expires<=Date.now())throw failure(400,'Confirm a fresh quote before continuing to the provider.');
  handoffs.delete(token);
  return {url:entry.url};
}
import { linkConfig, linkedCredential } from './restaurant-oauth.mjs';
