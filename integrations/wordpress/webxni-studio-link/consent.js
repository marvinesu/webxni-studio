// Runs first party. No vendor code or network request until the visitor agrees.
// Existing vendor scripts stay under the site's original consent manager.
(() => {
  'use strict';
  const script=document.currentScript;
  if(!script || document.getElementById('wx-privacy-controls'))return;
  let tags;
  try{tags=JSON.parse(atob(script.dataset.wxTags));}catch{return;}
  const patterns={analytics:/^G-[A-Z0-9]{4,20}$/,ads:/^AW-[0-9]{5,18}$/,clarity:/^[a-z0-9]{5,24}$/,meta:/^[0-9]{5,24}$/};
  if(!tags||Object.keys(tags).length!==4||Object.keys(patterns).some(k=>typeof tags[k]!=='string'||tags[k]&&!patterns[k].test(tags[k])))return;
  const start=()=>{
    const w=window,d=document;
    if(!d.body||d.getElementById('wx-privacy-controls'))return;
    const existing=Array.from(d.scripts).filter(s=>s!==script).map(s=>s.src||s.textContent||'').join('\n');
    if(w.google_tag_manager||w.gtag||/googletagmanager\.com|google-analytics\.com|\bgtag\s*\(/i.test(existing))tags.analytics=tags.ads='';
    if(w.clarity||/clarity\.ms\/tag|clarity\s*\(\s*['"]/i.test(existing))tags.clarity='';
    if(w.fbq||/connect\.facebook\.net|\bfbq\s*\(/i.test(existing))tags.meta='';
    const hasStats=!!(tags.analytics||tags.clarity);
    const limit=navigator.globalPrivacyControl===true||navigator.doNotTrack==='1';
    const hasAds=!limit&&!!(tags.ads||tags.meta);
    if(!hasStats&&!hasAds)return;
    const group=JSON.stringify(tags);
    const key='wx_visitor_preferences_v1';
    const read=()=>{
      try{
        const x=JSON.parse(localStorage.getItem(key));
        if(x?.group===group&&x.until>Date.now()&&typeof x.analytics==='boolean'&&typeof x.marketing==='boolean')return x;
      }catch{}
      return null;
    };
    const prior=read();
    const load=src=>{
      const el=d.createElement('script');
      el.async=true;el.src=src;el.referrerPolicy='strict-origin';d.head.append(el);
    };
    let started=false;
    function activate(choice){
      if(started)return;
      const analytics=choice.analytics&&hasStats,marketing=choice.marketing&&hasAds;
      const ga=analytics&&tags.analytics,ads=marketing&&tags.ads;
      if(!analytics&&!marketing)return;
      started=true;
      if((ga||ads)&&!w.gtag&&!w.google_tag_manager){
        w.dataLayer=w.dataLayer||[];
        w.gtag=function(){w.dataLayer.push(arguments);};
        w.gtag('consent','default',{analytics_storage:analytics?'granted':'denied',ad_storage:marketing?'granted':'denied',
          ad_user_data:marketing?'granted':'denied',ad_personalization:'denied'});
        w.gtag('js',new Date());
        const options={page_location:location.origin+location.pathname,page_referrer:'',allow_google_signals:false,
          allow_ad_personalization_signals:false};
        if(ga)w.gtag('config',ga,options);
        if(ads)w.gtag('config',ads,options);
        load('https://www.googletagmanager.com/gtag/js?id='+(ga||ads));
        if(ga)d.addEventListener('click',e=>{
          if(e.isTrusted&&e.target?.closest?.('a[href^="tel:"]'))w.gtag('event','phone_link_click',{send_to:ga});
        });
      }
      if(analytics&&tags.clarity&&!w.clarity){
        w.clarity=function(){(w.clarity.q=w.clarity.q||[]).push(arguments);};
        w.clarity('consentv2',{analytics_Storage:'granted',ad_Storage:'denied'});
        load('https://www.clarity.ms/tag/'+tags.clarity);
      }
      if(marketing&&tags.meta&&!w.fbq){
        const fn=function(){fn.callMethod?fn.callMethod.apply(fn,arguments):fn.queue.push(arguments);};
        fn.push=fn;fn.loaded=true;fn.version='2.0';fn.queue=[];w.fbq=fn;w._fbq=fn;
        fn('consent','grant');fn('set','autoConfig',false,tags.meta);fn('init',tags.meta);fn('track','PageView');
        load('https://connect.facebook.net/en_US/fbevents.js');
      }
    }
    const host=d.createElement('div');host.id='wx-privacy-controls';d.body.append(host);
    const root=host.attachShadow({mode:'open'});
    function add(element,content,parent=root){
      const el=d.createElement(element);el.textContent=content;parent.append(el);return el;
    }
    add('style',':host{all:initial;font:15px/1.45 system-ui;color:#172725;position:fixed;bottom:14px;left:14px;z-index:2147483000;max-width:calc(100vw - 28px)}'+
      'section,button{background:white;color:inherit;border-radius:12px;border:1px solid #becbc8;padding:9px 13px;font:inherit}'+
      'section{max-width:395px;padding:18px;box-shadow:0 6px 44px #19333026;max-height:75vh;overflow:auto}'+
      'p{margin:6px 0 12px}label{display:block;padding:4px 0}input{accent-color:#126156;margin:0 9px 0 0}button{cursor:pointer;font-weight:600;font-size:14px}'+
      'button:hover,button:focus-visible{background:#e7f4f1;outline:2px solid #205552}footer{display:flex;flex-wrap:wrap;gap:6px;margin-top:14px}'+
      'footer button{flex-grow:1;border-color:#49716d}h2{font:600 18px/1.4 system-ui;margin:0}button[hidden],section[hidden]{display:none}');
    const open=add('button','Privacy choices');
    const card=add('section','');
    card.setAttribute('role','region');card.setAttribute('aria-label','Privacy choices');
    const title=add('h2','Your privacy choices',card);title.tabIndex=-1;
    add('p','Choose which optional services can use cookies and collect activity on this site. You can change your choices at any time.',card);
    const toggle=(label,checked)=>{
      const field=add('label','',card);const input=add('input','',field);
      input.type='checkbox';input.checked=!!checked;field.append(label);return input;
    };
    const stats=hasStats&&toggle('Analytics · '+[tags.analytics&&'Google Analytics',tags.clarity&&'Clarity session recordings'].filter(Boolean).join(' and '),prior?.analytics);
    const ads=hasAds&&toggle('Advertising · '+[tags.ads&&'Google Ads',tags.meta&&'Meta Pixel'].filter(Boolean).join(' and '),prior?.marketing);
    if(limit&&(tags.ads||tags.meta))add('p','Your browser has disabled optional advertising.',card);
    const footer=add('footer','',card);
    let choice=prior;
    const display=show=>{
      card.hidden=!show;open.hidden=show;
      if(show){if(stats)stats.checked=!!choice?.analytics;if(ads)ads.checked=!!choice?.marketing;}
    };
    open.onclick=()=>{display(true);title.focus();};
    function decide(analytics,marketing){
      const previous=choice;
      choice={analytics:analytics&&hasStats,marketing:marketing&&hasAds,group,until:Date.now()+180*86400000};
      let stored=false;
      try{localStorage.setItem(key,JSON.stringify(choice));stored=true;}catch{}
      display(false);open.focus();
      if(started&&previous&&(previous.analytics!==choice.analytics||previous.marketing!==choice.marketing)){
        if(tags.clarity&&w.clarity&&!choice.analytics)w.clarity('consentv2',{analytics_Storage:'denied',ad_Storage:'denied'});
        if(tags.meta&&w.fbq&&!choice.marketing)w.fbq('consent','revoke');
        if((tags.analytics||tags.ads)&&w.gtag)w.gtag('consent','update',{analytics_storage:choice.analytics?'granted':'denied',
          ad_storage:choice.marketing?'granted':'denied',ad_user_data:choice.marketing?'granted':'denied',ad_personalization:'denied'});
        if(!stored)try{localStorage.removeItem(key);}catch{}
        location.reload();
        return;
      }
      activate(choice);
    }
    add('button','Reject optional',footer).onclick=()=>decide(false,false);
    add('button','Save choices',footer).onclick=()=>decide(!!stats?.checked,!!ads?.checked);
    add('button','Accept all',footer).onclick=()=>decide(true,true);
    display(!prior);
    if(prior)activate(prior);
  };
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',start,{once:true});else start();
})();
