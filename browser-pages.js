import {database,session} from "./session.js";
const pages="easymd_note_pages";
const summary="id,title,revision,created_at,updated_at,trashed_at";
export async function request(path,options={}){
  try { return await handle(path,options); }
  catch(error){
    if(error.status===401){
      await session(null);
      location.replace("./login.html");
    }
    throw error;
  }
}
async function handle(path,options){
  const url=new URL(path,location.origin);
  if(url.pathname==="/api/note-image"){
    const image=options.body.get("image");
    const data=await new Promise((resolve,reject)=>{
      const reader=new FileReader();
      reader.onerror=()=>reject(Error("图片读取失败。"));
      reader.onload=()=>resolve(reader.result.split(",")[1]);
      reader.readAsDataURL(image);
    });
    const id=crypto.randomUUID();
    await database("easymd_note_images", {select:"id"}, "POST", {id,page_id:options.body.get("page"),data,mime:image.type});
    return {id,url:"/api/note-image/"+id};
  }
  const method=options.method||"GET";
  if(method==="GET"){
    const id=url.searchParams.get("id");
    if(id){
      const [item]=await database(pages,{id:"eq."+id,trashed_at:"is.null"});
      if(!item)throw Error("找不到该页面。");
      return item;
    }
    const trash=url.searchParams.has("trash");
    const list=[];
    for(let offset=0;;offset+=100){
      const batch=await database(pages,{select:summary,trashed_at:trash?"not.is.null":"is.null",order:(trash?"trashed_at":"updated_at")+".desc,id",offset,limit:100});
      list.push(...batch);
      if(batch.length<100)break;
    }
    return {pages:list,namespace:(await session()).sub};
  }
  if(method==="POST")return (await database(pages,{},"POST",{id:crypto.randomUUID(),title:"",markdown:""}))[0];
  const {id,title,markdown,revision}=JSON.parse(options.body);
  const now=new Date().toISOString();
  const changes=method==="PUT"?{title,markdown}:{trashed_at:method==="DELETE"?now:null};
  const [saved]=await database(pages,{id:"eq."+id,revision:"eq."+revision,trashed_at:method==="PATCH"?"not.is.null":"is.null"},"PATCH",{...changes,updated_at:now,revision:revision+1});
  if(saved)return saved;
  const [cloud]=await database(pages,{id:"eq."+id});
  if(!cloud)throw Error("找不到该笔记页面。");
  if(method==="PUT"?!cloud.trashed_at && cloud.title===title && cloud.markdown===markdown:Boolean(cloud.trashed_at)===(method==="DELETE"))return cloud;
  throw Object.assign(Error("另一台设备已更新此笔记。"),{status:409,body:{cloud}});
}
