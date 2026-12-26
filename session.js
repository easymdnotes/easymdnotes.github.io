import {apiOrigin} from "./api-config.js";
let opening;
function storage(){
  return opening??=new Promise((resolve,reject)=>{
    const r=indexedDB.open("easymd-auth",1);
    r.onupgradeneeded=()=>r.result.createObjectStore("session");
    r.onsuccess=()=>resolve(r.result);
    r.onerror=()=>{opening=null;reject(r.error);};
  });
}
export async function session(value){
  const db=await storage(),read=value===undefined;
  return new Promise((resolve,reject)=>{
    const tx=db.transaction("session",read?"readonly":"readwrite");
    const store=tx.objectStore("session");
    const req=read?store.get("current"):value?store.put(value,"current"):store.delete("current");
    tx.oncomplete=()=>resolve(read?req.result:null);
    tx.onabort=()=>reject(tx.error||Error("登录状态未能保存。"));
  });
}
export async function api(path,options={}){
  if(!apiOrigin.startsWith("https://")||!/^\/(api|auth)\//.test(path))throw Error("笔记服务尚未连接。");
  const headers=new Headers(options.headers);
  const key=await session();
  if(key)headers.set("Authorization","Bearer "+key);
  return fetch(new URL(path,apiOrigin),{...options,headers,credentials:"omit",redirect:"error",cache:"no-store"});
}
