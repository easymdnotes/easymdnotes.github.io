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
    const req=read?store.get("cloudbase"):value?store.put(value,"cloudbase"):store.delete("cloudbase");
    tx.oncomplete=()=>resolve(read?req.result:null);
    tx.onabort=()=>reject(tx.error||Error("登录状态未能保存。"));
  });
}
export function authCall(action, body, accessToken) {
  const headers = {"Content-Type":"application/json"};
  if (accessToken) headers.Authorization = "Bearer " + accessToken;
  return fetch(apiOrigin + "/auth/v1/" + action, {
    method:"POST", headers, body:JSON.stringify(body), credentials:"omit", redirect:"error", cache:"no-store"
  });
}
export async function storeLogin(data) {
  if (!data.access_token || !data.sub) throw Error("登录会话创建失败。");
  await session({...data, validUntil: Date.now() + Number(data.expires_in)*1000});
}
async function currentSession() {
  const saved = await session();
  if (!saved || saved.validUntil > Date.now()+30000) return saved;
  return navigator.locks.request("easymd-refresh", async () => {
    const latest = await session();
    if (!latest || latest.validUntil > Date.now()+30000) return latest;
    const response = await authCall("token",{grant_type:"refresh_token",refresh_token:latest.refresh_token});
    if (!response.ok) {
      if (response.status >= 500) throw Error("登录服务暂时不可用。");
      await session(null);
      return null;
    }
    const fresh = await response.json();
    await storeLogin({...latest,...fresh,sub:fresh.sub || latest.sub});
    return session();
  });
}
export async function database(table, params, method="GET", body) {
  const user = await currentSession();
  if (!user) throw Object.assign(Error("请重新登录。"),{status:401});
  const headers = {Authorization:"Bearer " + user.access_token, Prefer:"return=representation"};
  if (body !== undefined) headers["Content-Type"]="application/json";
  const res = await fetch(apiOrigin + "/v1/rdb/rest/" + table + "?" + new URLSearchParams(params), {
    method, headers, body:body === undefined ? undefined : JSON.stringify(body),
    credentials:"omit", cache:"no-store", redirect:"error"
  });
  if (!res.ok) throw Object.assign(Error(res.status===401?"请重新登录。":"云端读写失败（"+res.status+"）。"),{status:res.status});
  return res.json();
}
