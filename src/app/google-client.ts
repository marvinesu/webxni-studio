// Parse Google's download in memory. Never return a provider URL, a project
// identifier or any field other than the two used by the Worker.
export async function readGoogleClient(file:File,callback:string){
  if(!file.size||file.size>32768)throw Error('Select a Google web application client JSON file up to 32 KB.');
  let web;
  try{web=JSON.parse(await file.text())?.web;}catch{throw Error('This is not a valid JSON file. Download the web client from Google Cloud.');}
  if(!web||typeof web.client_id!=='string'||!/^[-\w]+\.apps\.googleusercontent\.com$/.test(web.client_id)||
    typeof web.client_secret!=='string'||web.client_secret.trim().length<12||web.client_secret.length>350)
    throw Error('Choose the JSON for a Web application OAuth client. Desktop clients and service account keys cannot be used.');
  if(!Array.isArray(web.redirect_uris)||!web.redirect_uris.includes(callback))
    throw Error('The web client is missing this exact redirect URI. Add it in Google Cloud and download the updated file.');
  const path=new URL(callback).pathname;
  if(web.redirect_uris.some((url:unknown)=>typeof url!=='string'||(url!==callback&&url.includes(path))))
    throw Error('Use a separate Google web client for each Studio environment.');
  return {action:'google-client',clientId:web.client_id,clientSecret:web.client_secret.trim()};
}
