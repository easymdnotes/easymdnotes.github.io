import {imageById} from "./browser-pages.js";
self.addEventListener("activate",event=>event.waitUntil(self.clients.claim()));
const imageBase=new URL("./api/note-image/",self.location.href).href;
self.addEventListener("fetch",event=>{
  if(event.request.method!=="GET"||!event.request.url.startsWith(imageBase))return;
  const id=event.request.url.slice(imageBase.length);
  event.respondWith(imageById(id).then(image=>{
    if(!image||!["image/png","image/jpeg","image/webp","image/gif"].includes(image.type))return new Response(null,{status:404});
    return new Response(image,{headers:{"Content-Type":image.type,"X-Content-Type-Options":"nosniff","Cache-Control":"no-store"}});
  }));
});
