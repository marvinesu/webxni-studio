// Only reachable through Miniflare's isolated outbound service.
import {Response} from 'miniflare';
const origin='https://builder.example.org';
const path='/wp-json/webxni-drafts/v1/';
const account=123;
const photo={id:300,url:origin+'/wp-content/uploads/photo.png',alt:'Front garden in spring'};
const selected={id:444,url:origin+'/wp-content/uploads/photo-sample.png',alt:'Accessible garden path'};
const missing={id:445,url:origin+'/wp-content/uploads/photo-extra.png',alt:''};
const page={version:'4.4.3',origin,account,page:41,title:'Garden design',link:origin+'/garden/',digest:'a'.repeat(64),elements:27,widgets:[
  {id:'e7d3aa2',kind:'heading',text:'Our latest project',tag:'h2'},
  {id:'79e7001',kind:'paragraph',text:'See how we transformed this garden.'},
  {id:'a786ded',kind:'button',text:'Read more',href:'/more/'},
  {id:'aa7fa1c',kind:'image',image:photo}
]};
const saved=new Map();
const denied=()=>new Response('Unexpected test request',{status:403});
export async function builderFixture(request){
  const url=new URL(request.url);
  if(url.origin!==origin)return denied();
  if(url.pathname==='/wp-json/'&&request.method==='GET')return Response.json({home:origin,url:origin,namespaces:['wp/v2'],authentication:{'application-passwords':{}}});
  if(url.pathname.startsWith('/wp-content/uploads/')&&request.method==='GET'&&!request.headers.has('authorization')){
    if(url.pathname.endsWith('/photo-extra.png'))return new Response('Unavailable',{status:404});
    return new Response(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/lWQAAAAASUVORK5CYII=','base64'),{headers:{'content-type':'image/png'}});
  }
  if(request.headers.get('authorization')!=='Basic '+Buffer.from('studio-qa:0123456789abcdefghijklmn').toString('base64'))return denied();
  if(url.pathname==='/wp-json/wp/v2/users/me'&&request.method==='GET')return Response.json({id:account,capabilities:{edit_pages:true,edit_posts:true,upload_files:true}});
  if(url.pathname==='/wp-json/wp/v2/pages'&&request.method==='GET')return Response.json([
    {id:41,slug:'garden',status:'publish',title:{raw:page.title},link:page.link,modified_gmt:'2026-10-10',webxni_elementor:true},
    {id:42,slug:'other',status:'draft',title:{raw:'Unpublished'},link:origin+'/other/',modified_gmt:'2026-10-10',webxni_elementor:true}
  ]);
  if(!url.pathname.startsWith(path)||request.headers.get('x-webxni-builder')!=='1')return denied();
  const op=url.pathname.slice(path.length);
  if(request.method==='GET'){
    if(op==='pages/41')return Response.json(page);
    if(op==='library/1')return Response.json({origin,account,page:1,more:false,items:[photo,missing,selected].map(image=>({image,thumbnail:image.url}))});
    if(op==='images/444')return Response.json(selected);
    if(saved.has(op))return Response.json(saved.get(op));
  }
  if(request.method==='POST'&&/^pages\/41\/drafts\/[a-f0-9-]{36}$/.test(op)&&!saved.has(op)){
    const {source,edits}=await request.json();
    if(source!==page.digest||edits.length!==4||edits[3].image.id!==selected.id)return denied();
    const data={key:op.split('/').at(-1),page:41,source,account,origin,draft:52,proof:'f'.repeat(64),
      preview:origin+'/?page_id=52&preview=true',edits,status:'draft'};
    saved.set(op,data);
    return Response.json(data);
  }
  return denied();
}
