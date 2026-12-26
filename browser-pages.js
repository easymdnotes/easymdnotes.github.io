// The Pages demo uses the editor's existing page model in browser storage.
let opening;
function blankPage(){
  const now=new Date().toISOString();
  return {id:crypto.randomUUID(),title:"",markdown:"",revision:1,created_at:now,updated_at:now,trashed_at:null};
}
function database(){
  return opening??=new Promise((resolve,reject)=>{
    const req=indexedDB.open("easymd-pages-demo",1);
    req.onupgradeneeded=()=>{
      const db=req.result;
      db.createObjectStore("pages",{keyPath:"id"}).add(blankPage());
      db.createObjectStore("images");
    };
    req.onsuccess=()=>resolve(req.result);
    req.onerror=()=>{opening=null;reject(req.error);};
  });
}
function read(req){
  return new Promise((resolve,reject)=>{
    req.onsuccess=()=>resolve(req.result);
    req.onerror=()=>reject(req.error);
  });
}
async function transaction(name,mode,action){
  const db=await database(),tx=db.transaction(name,mode);
  const done=new Promise((resolve,reject)=>{
    tx.oncomplete=resolve;tx.onabort=()=>reject(tx.error||Error("保存中断"));
  });
  const [value]=await Promise.all([action(tx.objectStore(name)),done]);
  return value;
}
export const imageById=id=>transaction("images","readonly",s=>read(s.get(id)));
async function storeImage(form){
  if(!navigator.serviceWorker)throw Error("此浏览器不支持本机图片存储。");
  await navigator.serviceWorker.register(new URL("./image-worker.js",import.meta.url),{type:"module"});
  await navigator.serviceWorker.ready;
  if(!navigator.serviceWorker.controller)await new Promise(resolve=>navigator.serviceWorker.addEventListener("controllerchange",resolve,{once:true}));
  const id=crypto.randomUUID();
  await transaction("images","readwrite",s=>read(s.add(form.get("image"),id)));
  return {id,url:new URL("./api/note-image/"+id,import.meta.url).pathname};
}
export async function request(path,{method="GET",body}={}){
  if(path==="/api/note-image"&&method==="POST")return storeImage(body);
  const url=new URL(path,location.origin);
  if(url.pathname!=="/api/note-pages")throw Error("未知的本地操作");
  return transaction("pages",method==="GET"?"readonly":"readwrite",async store=>{
    if(method==="GET"){
      if(url.searchParams.has("id"))return read(store.get(url.searchParams.get("id")));
      const trash=url.searchParams.get("trash")==="1";
      const pages=(await read(store.getAll())).filter(p=>Boolean(p.trashed_at)===trash);
      pages.sort((a,b)=>b.updated_at.localeCompare(a.updated_at));
      return {pages,namespace:"easymd-pages-browser"};
    }
    if(method==="POST"){const page=blankPage();await read(store.add(page));return page;}
    const input=JSON.parse(body),page=await read(store.get(input.id));
    if(!page)throw Error("找不到该页面。");
    if(page.revision!==input.revision)throw Object.assign(Error("页面已更新。"),{status:409,body:{cloud:page}});
    const now=new Date().toISOString();
    if(method==="PUT"){page.title=input.title;page.markdown=input.markdown;}
    else if(method==="DELETE"||method==="PATCH")page.trashed_at=method==="DELETE"?now:null;
    else throw Error("未知的本地操作");
    page.updated_at=now;page.revision++;
    await read(store.put(page));return page;
  });
}
