import {readLocalFile,localContents,writeLocalFile,listMarkdownFiles,renderFileTree} from "./files.js";
const el=id=>document.getElementById(id);
const draft={title:"未命名.md",text:"",saved:"",local:{raw:"",newline:"\n"}};
let current=draft,timer,selection=0;
const dirty=()=>current.text!==current.saved && current.text!==current.downloaded;
function preview(){
  const out=document.createDocumentFragment();
  let list,code;
  function add(tag,text){const node=document.createElement(tag);node.textContent=text;out.append(node);return node;}
  for(const line of current.text.split("\n")){
    if(/^\s*```/.test(line)){code=code?null:add("pre","");list=null;continue;}
    if(code){code.append(line+"\n");continue;}
    const heading=/^(#{1,6})\s+(.+)$/.exec(line);
    const item=/^\s*([-*+] |\d+\. )(.*)$/.exec(line);
    if(item){const kind=/\d/.test(item[1])?"ol":"ul";if(list?.localName!==kind)list=add(kind,"");const li=document.createElement("li");li.textContent=item[2];list.append(li);continue;}
    list=null;
    if(heading)add("h"+heading[1].length,heading[2]);
    else if(line.startsWith("> "))add("blockquote",line.slice(2));
    else if(line.trim())add("p",line);
  }
  el("preview").replaceChildren(out);
}
function status(message){el("status").textContent=message;}
async function flush(doc){
  clearTimeout(timer);
  if(!doc.writable || doc.blocked)return;
  if(doc.saving)return doc.saving;
  doc.saving=(async()=>{
    try{
      while(doc.text!==doc.saved)await writeLocalFile(doc);
      if(current===doc)status("已写回原文件");
    }catch(error){doc.blocked=true;if(current===doc)status(error.message);}
  })().finally(()=>{doc.saving=null;});
  return doc.saving;
}
function download(){
  const a=document.createElement("a");
  const url=URL.createObjectURL(new Blob([localContents(current)],{type:"text/markdown;charset=utf-8"}));
  a.href=url;a.download=current.title;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
  current.downloaded=current.text;status("已下载 Markdown 副本");
}
async function choose(entry){
  const ticket=++selection;
  await flush(current);
  if(ticket!==selection)return false;
  if(dirty()&&!confirm("当前修改尚未保存，仍要切换文件吗？"))return false;
  const file=entry.handle?await entry.handle.getFile():entry.file;
  const next=await readLocalFile(file,entry.handle);
  if(ticket!==selection)return false;
  next.writable=entry.writable;current=next;
  el("name").textContent=next.title;el("source").value=next.text;preview();
  status(next.writable?"本地自动保存":"编辑后可下载副本");
  return true;
}
function report(error){if(error.name!=="AbortError")status(error.message||"打开失败");}
function open(entry){return choose(entry).catch(report);}
async function folder(name,entries){
  const sorted=entries.sort((a,b)=>a.path.localeCompare(b.path,"zh-CN",{numeric:true}));
  if(!sorted.length){status("文件夹中没有 Markdown 文件");return;}
  if(!await choose(sorted[0]))return;
  const tree=el("tree");renderFileTree(tree,name,sorted,open);tree.hidden=false;
}
el("source").oninput=()=>{
  current.text=el("source").value;preview();clearTimeout(timer);
  if(current.writable&&!current.blocked){status("等待保存…");timer=setTimeout(()=>flush(current),450);}
  else status(current.blocked?"写回已停止，请保存副本":"本地草稿 · 可下载");
};
el("download").onclick=download;
el("file").onclick=async()=>{
  el("upload").open=false;
  if(!window.showOpenFilePicker)return el("file-input").click();
  try{const [handle]=await showOpenFilePicker({types:[{description:"Markdown",accept:{"text/markdown":[".md",".markdown",".mdown"]}}]});
    const writable=await handle.requestPermission({mode:"readwrite"})==="granted";
    if(await choose({handle,writable}))el("tree").hidden=true;
  }catch(e){report(e);}
};
el("folder").onclick=async()=>{
  el("upload").open=false;
  if(!window.showDirectoryPicker)return el("folder-input").click();
  try{const dir=await showDirectoryPicker({mode:"readwrite"});const entries=await listMarkdownFiles(dir);
    await folder(dir.name,entries.map(entry=>({...entry,writable:true})));
  }catch(e){report(e);}
};
el("file-input").onchange=async e=>{const file=e.target.files[0];e.target.value="";if(file&&await open({file}))el("tree").hidden=true;};
el("folder-input").onchange=e=>{
  const files=[...e.target.files];e.target.value="";
  if(files.length)folder(files[0].webkitRelativePath.split("/")[0],files.filter(f=>/\.(md|markdown|mdown)$/i.test(f.name)).map(file=>({file,path:file.webkitRelativePath.split("/").slice(1).join("/")}))).catch(report);
};
window.addEventListener("beforeunload",e=>{if(dirty()){e.preventDefault();e.returnValue="";}});
document.addEventListener("keydown",e=>{if((e.metaKey||e.ctrlKey)&&e.key.toLowerCase()==="s"){e.preventDefault();if(current.writable&&!current.blocked)flush(current);else download();}});
