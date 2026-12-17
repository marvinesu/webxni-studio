import { base64url } from 'jose';
import { fail } from './policy';
import type { Env } from './router';

const enc = new TextEncoder();
const dec = new TextDecoder();
export const nonce = (size=32) => base64url.encode(crypto.getRandomValues(new Uint8Array(size)));

async function key(env: Env) {
  if (!env.VAULT_KEY || !/^[\w-]{43}=?$/.test(env.VAULT_KEY)) fail(503,'Secure storage is not configured for this environment');
  return crypto.subtle.importKey('raw',base64url.decode(env.VAULT_KEY) as BufferSource,{name:'AES-GCM'},false,['encrypt','decrypt']);
}

function params(env: Env, scope:string, provider:string, iv:Uint8Array) {
  return { name:'AES-GCM', iv:iv as BufferSource, additionalData:enc.encode(JSON.stringify(['studio.v1',env.APP_ENV,scope,provider])) };
}
export async function seal(env:Env, scope:string, provider:string, value:unknown) {
  const iv=crypto.getRandomValues(new Uint8Array(12));
  const data=await crypto.subtle.encrypt(params(env,scope,provider,iv),await key(env),enc.encode(JSON.stringify(value)));
  return '1.'+base64url.encode(iv)+'.'+base64url.encode(new Uint8Array(data));
}
export async function unseal<T>(env:Env, scope:string, provider:string, sealed:string):Promise<T> {
  const k=await key(env);
  try {
    const [version,iv,data]=sealed.split('.');
    if(version!=='1') throw Error();
    const value=await crypto.subtle.decrypt(params(env,scope,provider,base64url.decode(iv)),k,base64url.decode(data) as BufferSource);
    return JSON.parse(dec.decode(value)) as T;
  } catch { fail(503,'Credential unavailable. Check the secret binding or reconnect.'); }
}
export async function credential<T>(env:Env,scope:string,provider:string):Promise<T|null> {
  const value=await env.WEBXNI_DB!.prepare('SELECT sealed FROM site_credentials WHERE scope=? AND provider=?')
    .bind(scope,provider).first<string>('sealed');
  return value ? unseal<T>(env,scope,provider,value) : null;
}
export async function saveCredential(env:Env,scope:string,provider:string,actor:string,value:unknown) {
  const sealed=await seal(env,scope,provider,value);
  return env.WEBXNI_DB!.prepare(`INSERT INTO site_credentials(scope,provider,sealed,updated_by) VALUES(?,?,?,?)
    ON CONFLICT(scope,provider) DO UPDATE SET sealed=excluded.sealed,updated_by=excluded.updated_by,updated_at=CURRENT_TIMESTAMP`)
    .bind(scope,provider,sealed,actor);
}
export function forget(env:Env,scope:string,provider:string) {
  return env.WEBXNI_DB!.prepare('DELETE FROM site_credentials WHERE scope=? AND provider=?').bind(scope,provider);
}
