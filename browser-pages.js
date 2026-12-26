import {api,session} from "./session.js";
export async function request(path,options){
  const res=await api(path,options);
  if(res.status===401){
    await session(null);
    location.replace("./login.html");
    throw Error("请重新登录。");
  }
  const data=await res.json().catch(()=>null);
  if(!res.ok||!data)throw Object.assign(Error(data?.error||"同步暂时不可用。"),{status:res.status,body:data});
  return data;
}
