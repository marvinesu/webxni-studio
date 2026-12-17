import { boundedText } from './public-site';
import type { Env } from './router';
import { fail, HttpError } from './policy';

export const appScope='@studio';
export const accountScope=(provider:string,id:string)=>'@'+provider+':'+id;
export function originFor(env:Env, request:Request) {
  const origin=new URL(request.url).origin;
  const expected=env.APP_ENV==='production'?'https://studio.webxni.com':env.APP_ENV==='preview'?
    'https://webxni-studio-preview.emarketwizdigit.workers.dev':null;
  if(expected?expected!==origin:!/^http:\/\/(localhost|127.0.0.1):\d+$/.test(origin))fail(403,'Use the configured Studio origin');
  return origin;
}
export const providerMessage=(e:unknown)=>e instanceof HttpError?e.message:'The provider did not respond. Try again or check the connection.';

// Only call with fixed provider origins or verified WordPress domains. Never
// forward authorization on redirect, retain response bodies on errors or log tokens.
export async function remote<T>(env:Env,name:string,url:string,options:RequestInit={},limit=1_500_000):Promise<T> {
  // Non-streaming generation can take longer than an account check. Keep
  // other requests short and finish well inside the 240-second job lease.
  const generation=options.method==='POST'&&(url===modelOrigin('anthropic')+'/messages'||url===modelOrigin('openai')+'/responses');
  const signal=AbortSignal.timeout(generation?90_000:20_000);
  const interrupted=()=>name+(signal.aborted?' timed out.':' did not respond.')+
    (generation?' Check provider usage before starting another paid request.':' Try again later.');
  let response:Response;
  try {
    response=await (env.PROVIDER_FETCH??fetch)(url,{...options,redirect:'manual',signal});
  } catch { fail(502,interrupted()); }
  if(!response.ok) {
    await response.body?.cancel();
    fail(response.status===429?429:502,name+' returned '+response.status+(
      [401,403].includes(response.status)?'. Reconnect and check permissions.':response.status===429?'. Check your usage limits.':'.'));
  }
  if(response.status===204) return {} as T;
  try { const data=await boundedText(response,limit); return (data?JSON.parse(data):{}) as T; }
  catch { fail(502,signal.aborted?interrupted():name+' returned an unexpected or oversized response.'); }
}
export function connect(db:D1Database,id:string,provider:string,state:'pending'|'connected'|'disconnected',config:object={},synced=false) {
  return db.prepare(`INSERT INTO site_connections(website_id,provider,state,public_config,last_sync)
    VALUES(?,?,?,?,CASE WHEN ? THEN CURRENT_TIMESTAMP ELSE NULL END)
    ON CONFLICT(website_id,provider) DO UPDATE SET state=excluded.state,last_error=NULL,public_config=excluded.public_config,
    last_sync=CASE WHEN excluded.last_sync IS NOT NULL THEN excluded.last_sync WHEN excluded.public_config=site_connections.public_config
      AND excluded.state!='disconnected' THEN site_connections.last_sync ELSE NULL END,updated_at=CURRENT_TIMESTAMP`)
    .bind(id,provider,state,JSON.stringify(config),+synced);
}
export type ConnectionRow={provider:string;state:'pending'|'connected'|'disconnected'|'error';public_config:string;last_error:string|null;last_sync:string|null};
export async function connection<T>(db:D1Database,id:string,provider:string) {
  const row=await db.prepare("SELECT * FROM site_connections WHERE website_id=? AND provider=? AND state!='disconnected'")
    .bind(id,provider).first<ConnectionRow>();
  return row && {...row,config:JSON.parse(row.public_config) as T};
}
export async function connectionError(db:D1Database,id:string,provider:string,e:unknown,expectedConfig:string) {
  await db.prepare(`UPDATE site_connections SET state='error',last_error=?,updated_at=CURRENT_TIMESTAMP
    WHERE website_id=? AND provider=? AND state!='disconnected' AND public_config=?`).bind(providerMessage(e).slice(0,220),id,provider,expectedConfig).run();
}
export function bearer(value:string) {
  return {authorization:'Bearer '+value,accept:'application/json','content-type':'application/json'};
}
export const modelHeaders=(provider:'openai'|'anthropic',key:string):Record<string,string>=>provider==='openai'?bearer(key):
  {'x-api-key':key,'anthropic-version':'2023-06-01','content-type':'application/json'};
export const modelOrigin=(provider:'openai'|'anthropic')=>provider==='openai'?'https://api.openai.com/v1':'https://api.anthropic.com/v1';
