import {database} from "./session.js";
self.addEventListener("install",e=>e.waitUntil(self.skipWaiting()));
self.addEventListener("activate",e=>e.waitUntil(self.clients.claim()));
self.addEventListener("fetch",event=>{
  const url=new URL(event.request.url);
  const match=url.pathname.match(/^\/api\/note-image\/([a-f0-9-]{36})$/);
  if(url.origin!==self.location.origin || !match || event.request.method!=="GET")return;
  event.respondWith((async()=>{
    try{
      const [row]=await database("easymd_note_images",{id:"eq."+match[1],select:"mime,data"});
      if(!row)return new Response(null,{status:404});
      return new Response(Uint8Array.from(atob(row.data),c=>c.charCodeAt(0)),{headers:{
        "Content-Type": row.mime,"Cache-Control":"no-store","X-Content-Type-Options":"nosniff"
      }});
    }catch(error){return new Response(null,{status:error.status||503});}
  })());
});
