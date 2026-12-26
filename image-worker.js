import {api} from "./session.js";
self.addEventListener("install",e=>e.waitUntil(self.skipWaiting()));
self.addEventListener("activate",e=>e.waitUntil(self.clients.claim()));
self.addEventListener("fetch",e=>{
  const url=new URL(e.request.url);
  if(url.origin===self.location.origin && /^\/api\/note-image\/[a-f0-9-]{36}$/.test(url.pathname) && e.request.method==="GET"){
    e.respondWith(api(url.pathname).then(async res=>new Response(await res.blob(),{
      status:res.status,headers:{"Content-Type":res.headers.get("Content-Type")||"application/octet-stream","Cache-Control":"no-store","X-Content-Type-Options":"nosniff"}
    })));
  }
});
