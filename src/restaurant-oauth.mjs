import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { db } from './database.mjs';

const settings = process.env.MARKET_RESTAURANT_CONFIG
  ? JSON.parse(readFileSync(process.env.MARKET_RESTAURANT_CONFIG,'utf8')) : {};
const salt=process.env.MARKET_RESTAURANT_TOKEN_KEY ?? '';
const key=Buffer.from(salt,'base64url');
const host=URL.parse(process.env.MARKET_ORIGIN ?? '');
const ready=key.length===32&&host?.protocol==='https:'&&process.env.MARKET_SECURE_COOKIES==='true';
const failures=(status,message)=>Object.assign(new Error(message),{status});
const hash=value=>createHash('sha256').update(value).digest('base64url');
const secret=()=>randomBytes(32).toString('base64url');
const allowedProviders=['uber','olo','doordash','grubhub','direct'];
const safe=value=>{
  const parsed=URL.parse(value);
  return parsed?.protocol==='https:'&&!parsed.username&&!parsed.password&&!parsed.port&&!parsed.hash?parsed:null;
};
export function linkConfig(id){
  const entry=allowedProviders.includes(id)?settings[id]:null;
  if(!ready||entry?.confirmed!==true||typeof entry.reference!=='string'||!entry.reference.trim()
    ||!Array.isArray(entry.scopes)||!entry.scopes.includes('account-link')||!entry.oauth)return null;
  const oauth=entry.oauth, authorization=safe(oauth.authorization), token=safe(oauth.token);
  if(!authorization||!token||!Array.isArray(oauth.allowedHosts)
    ||!oauth.allowedHosts.includes(authorization.hostname)||!oauth.allowedHosts.includes(token.hostname)
    ||!oauth.clientId||!/^[A-Z][A-Z0-9_]+$/.test(oauth.secretEnv??'')||!process.env[oauth.secretEnv]
    ||typeof oauth.scope!=='string'||!oauth.scope.trim())return null;
  return {authorization,token,clientId:oauth.clientId,secret:process.env[oauth.secretEnv],scope:oauth.scope,
    redirect:host.origin+'/api/restaurants/oauth/'+id};
}
function encrypt(value,actor,id){
  const iv=randomBytes(12),cipher=createCipheriv('aes-256-gcm',key,iv);
  cipher.setAAD(Buffer.from(actor+'|'+id));
  return Buffer.concat([iv,cipher.update(value,'utf8'),cipher.final(),cipher.getAuthTag()]).toString('base64url');
}
function decrypt(value,actor,id){
  const data=Buffer.from(value,'base64url'), decipher=createDecipheriv('aes-256-gcm',key,data.subarray(0,12));
  decipher.setAAD(Buffer.from(actor+'|'+id));
  decipher.setAuthTag(data.subarray(-16));
  return Buffer.concat([decipher.update(data.subarray(12,-16)),decipher.final()]).toString('utf8');
}
export function startRestaurantLink(actor,id){
  const config=linkConfig(id);
  if(!actor||!config)throw failures(503,'Provider account linking is unavailable.');
  const state=secret(), verifier=secret(), now=Date.now();
  db.prepare('DELETE FROM restaurant_oauth WHERE expires<=? OR (member=? AND provider=?)').run(now,actor.id,id);
  db.prepare('INSERT INTO restaurant_oauth VALUES (?,?,?,?,?)').run(hash(state),actor.id,id,verifier,now+8*60_000);
  const destination=new URL(config.authorization);
  for(const [field,value]of Object.entries({response_type:'code',client_id:config.clientId,redirect_uri:config.redirect,
    scope:config.scope,state,code_challenge:hash(verifier),code_challenge_method:'S256'}))destination.searchParams.set(field,value);
  return {url:destination.href};
}
export async function completeRestaurantLink(actor,id,state,code){
  const config=linkConfig(id);
  if(!actor||!config||!(/^[\w-]{43}$/.test(state??''))||typeof code!=='string'||!code||code.length>2048)throw failures(400,'Account link expired. Start again in Cook or Order.');
  const claim=db.prepare('DELETE FROM restaurant_oauth WHERE hash=? AND member=? AND provider=? AND expires>? RETURNING verifier')
    .get(hash(state),actor.id,id,Date.now());
  if(!claim)throw failures(400,'Account link expired. Start again in Cook or Order.');
  const response=await fetch(config.token,{method:'POST',signal:AbortSignal.timeout(8000),redirect:'error',
    headers:{authorization:'Basic '+Buffer.from(encodeURIComponent(config.clientId)+':'+encodeURIComponent(config.secret)).toString('base64'),
      'content-type':'application/x-www-form-urlencoded'},
    body:new URLSearchParams({grant_type:'authorization_code',code,redirect_uri:config.redirect,code_verifier:claim.verifier})});
  if(!response.ok) { await response.body?.cancel(); throw failures(502,'Provider sign-in did not complete.'); }
  const reply=await response.json();
  if(typeof reply.access_token!=='string'||reply.access_token.length>6000||reply.access_token.length<8||/[\x00-\x20\x7f]/.test(reply.access_token)
    ||!/^Bearer$/i.test(reply.token_type)||!Number.isFinite(reply.expires_in)||reply.expires_in<=0)throw failures(502,'The provider returned an unusable sign-in token.');
  if(typeof reply.scope!=='string'||reply.scope.split(/\s+/).some(scope=>!config.scope.split(/\s+/).includes(scope))) {
    throw failures(502,'The provider returned an unverified permission scope.');
  }
  db.prepare(`INSERT INTO restaurant_links VALUES (?,?,?,?) ON CONFLICT(member,provider)
    DO UPDATE SET token=excluded.token,expires=excluded.expires`)
    .run(actor.id,id,encrypt(reply.access_token,actor.id,id),Date.now()+Math.min(reply.expires_in,24*60*60)*1000);
}
export function linkedCredential(actor,id){
  if(!linkConfig(id))return null;
  const row=db.prepare('SELECT token FROM restaurant_links WHERE member=? AND provider=? AND expires>?').get(actor,id,Date.now());
  try{return row?decrypt(row.token,actor,id):null;}catch{return null;}
}
export function restaurantAccountLinks(actor){
  if(!actor)return [];
  return allowedProviders.filter(id=>Boolean(linkedCredential(actor.id,id)));
}
export function unlinkRestaurant(actor,id){
  if(!actor||!allowedProviders.includes(id))throw failures(400,'Provider account was not found.');
  db.prepare('DELETE FROM restaurant_links WHERE member=? AND provider=?').run(actor.id,id);
  db.prepare('DELETE FROM restaurant_oauth WHERE member=? AND provider=?').run(actor.id,id);
  return {ok:true};
}
