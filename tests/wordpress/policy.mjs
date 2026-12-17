import {host,fixture} from './transport.mjs';
import assert from 'node:assert/strict';

export async function policyProof(request,code){
  const runtime=body=>request('runtime',body);
  const url='https://'+host+'/';
  const results=[];
  const invalid=await fixture(url+'wp-json/webxni/v1/policy',{method:'POST',headers:{'content-type':'application/json'},body:'{}'});
  assert.equal(invalid.status,403);
  let data=await runtime({action:'pair',host,kind:'wordpress',code});
  assert(!JSON.stringify(data).includes(code));
  assert(data.paired.visible,JSON.stringify(data.paired));
  const initial=await fixture(url);assert(!(await initial.text()).includes('data-wx-tags'));
  const apply=async spec=>{
    const preview=await runtime({...spec,version:data.paired.version});
    const proposal=preview.changes[0];
    assert.equal(proposal.state,'ready');
    const confirm={action:'approve',id:proposal.id,fingerprint:proposal.fingerprint,confirmDomain:host,applyNow:true};
    await assert.rejects(()=>runtime({...confirm,confirmDomain:'wrong.example.org'}),/exact website domain/);
    data=await runtime(confirm);
    assert.equal(data.changes[0].state,'confirmed');
    assert(data.paired.visible,JSON.stringify(data.paired));assert.equal(data.paired.version,proposal.fingerprint);
    results.push({version:data.paired.version,status:data.paired.publicStatus,kind:proposal.purpose,visible:data.paired.visible});
  };
  const sample={analytics:'G-FICTION123',ads:'AW-1234567',clarity:'example123',meta:'123456789'};
  await apply({action:'tracking',tags:sample});
  const body=await (await fixture(url)).text();
  const attr=body.match(/data-wx-tags="([^"]+)"/)?.[1];
  assert.deepEqual(JSON.parse(atob(attr)),sample);
  assert(!body.includes('googletagmanager.com'));
  await apply({action:'availability',paused:true,pauseOn:null});
  const paused=await fixture(url);assert.equal(paused.status,503);assert.equal(paused.headers.get('Retry-After'),'3600');
  assert(!(await paused.text()).includes('data-wx-tags'));
  const admin=await fixture(url+'wp-login.php');assert.equal(admin.status,200);
  const rest=await fixture(url+'wp-json/wp/v2/pages');assert.equal(rest.status,503);
  await apply({action:'availability',paused:false,pauseOn:null});
  await apply({action:'tracking',tags:{analytics:'',ads:'',clarity:'',meta:''}});
  const recovered=await fixture(url);assert.equal(recovered.status,200);assert(!(await recovered.text()).includes('data-wx-tags'));
  await runtime({action:'detach',confirmDomain:host,keepWebsiteSettings:true});
  assert.equal((await runtime()).paired,null);
  console.log('Plugin pairing, signed approvals, visitor settings, maintenance and recovery verified.');
  return results;
}
