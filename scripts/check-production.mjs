import {verifiedInboxes} from './production-inboxes.mjs';

try{
  const sources=verifiedInboxes(process.env.WEBXNI_INBOXES);
  console.log('Verified production inbox bindings · '+sources.length);
}catch(error){
  console.error(error.message);
  process.exitCode=1;
}
