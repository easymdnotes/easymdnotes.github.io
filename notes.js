import {authCall,session} from "./session.js";
import { request } from "./browser-pages.js";
import { createStickyWindow } from "./sticky.js";
import { readLocalFile, localContents, writeLocalFile, listMarkdownFiles, renderFileTree } from "./local.js";
import { zip } from "./note-zip.js";


const $ = id => document.getElementById(id);

const dialog = $("notes-dialog");
const select = $("notes-page-select");
const titleInput = $("note-title-input");
const pageList = new Map();
const editor = $("note-editor");
const visual = $("note-visual");

const panes = $("notes-panes");
const docs = new Map();
const timers = new Map();
const limit = 160000;
const imageLimit = 6 * 1024 * 1024;
const encodeText = s => s.replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"})[c]);
let active=null, opening=0, rich=null, richPromise=null, namespace="", pendingCreate=false, loadingPages=false, listSequence=0;
let trashReturnId="";
let trashOpen=false, trashSequence=0, moveBusy=false, outlineKey="";

const key = n => "agentlearning/note-page/" + n.namespace + "/" + n.id;
const lastKey = () => "agentlearning/last-note-page/" + namespace;
const dirty = n => n.text !== n.saved || n.title !== n.savedTitle;
const displayTitle = title => title?.trim()||"未命名笔记";
const more = $("notes-more");

const sticky = createStickyWindow({
  read() {
    return {
      title: active ? displayTitle(active.title) : "便签",
      text: active?.text ?? "",
      local: !!active?.local,
      editable: !!active && !active.conflict && !moveBusy,
      status: active ? $("notes-status").textContent : "请在笔记本中选择页面",
    };
  },
  edit(value) {
    if (!active || active.conflict || moveBusy) return;
    if (!active.local && value.length > limit) { setStatus("笔记已达到字数上限","error"); return; }
    updateText(active, value);
    loadEditorText(active);
  },
  upload: uploadEditorImage,
  saveShortcut: saveNow,
  flush() { void save(active); },
});
$("sticky-open").addEventListener("click", () => {
  capture();
  void sticky.open().catch(() => setStatus("小窗未能打开，请允许此网站打开弹窗后重试。","error"));
});
function endRename() {
  titleInput.readOnly = true;
  titleInput.value = active ? displayTitle(active.title) : "";
  titleInput.setSelectionRange(0, 0);
}
function renamePage() {
  if (!active || active.local || moveBusy) return;
  titleInput.readOnly = false;
  titleInput.value = active.title;
  titleInput.focus();
  titleInput.select();
}
titleInput.addEventListener("dblclick", renamePage);
$("notes-rename").addEventListener("click", renamePage);
titleInput.addEventListener("blur", endRename);
titleInput.addEventListener("keydown", event => {
  if (event.isComposing) return;
  if (titleInput.readOnly && ["F2", "Enter"].includes(event.key)) {
    event.preventDefault();
    renamePage();
    return;
  }
  if (titleInput.readOnly || !["Enter", "Escape"].includes(event.key)) return;
  event.preventDefault();
  endRename();
  titleInput.blur();
});
for (const menu of [more, $("upload-menu")]) {
  const toggle = menu.querySelector("summary");
  menu.addEventListener("click", event => {
    if (!event.target.closest("button")) return;
    menu.open = false;
    if (menu.contains(document.activeElement)) toggle.focus();
  });
  document.addEventListener("pointerdown", event => {
    if (menu.open && !menu.contains(event.target)) menu.open = false;
  });
  menu.addEventListener("keydown", event => {
    if (event.key === "Escape" && menu.open) {
      event.preventDefault();
      menu.open = false;
      toggle.focus();
    }
  });
}
function getDraft(n){
  try{
    const pageDraft=localStorage.getItem(key(n));
    if(pageDraft)return JSON.parse(pageDraft);
    if(n.id.startsWith("legacy-")&&n.revision===n.originalRevision){
      const k="agentlearning/note/"+n.namespace+"/"+n.id.slice(7);
      const oldDraft=localStorage.getItem(k);
      if(oldDraft)return {...JSON.parse(oldDraft),legacyKey:k};
    }
  }catch{}
  return null;
}
function cacheDraft(n){
  if(n.local)return;
  try{
    if(dirty(n))localStorage.setItem(key(n),JSON.stringify({markdown:n.text,title:n.title,revision:n.revision}));
    else localStorage.removeItem(key(n));
  }catch{/* Active edits remain in memory if browser storage is full. */}
}
function noteURL(id){return "/api/note-pages?id="+encodeURIComponent(id);}
function rememberPage(id){try{localStorage.setItem(lastKey(),id);}catch{}}
function rememberedPage(){try{return localStorage.getItem(lastKey());}catch{return null;}}
function filename(n,suffix){
  const name=displayTitle(n.title).replace(/[\\/:*?"<>|]/g,"_").slice(0,70);
  return name+suffix;
}
function setStatus(text,style=""){
  const s=$("notes-status");s.textContent=text;s.title=text;s.className="notes-status "+style;sticky.render();
}
function updateStatus(n){
  if(active!==n)return;
  $("notes-conflict").hidden=!n.conflict;
  $("save-note").disabled=!!n.conflict||n.saving;
  if(n.local){
    const status = n.error || (n.saving ? "正在保存…" : n.local.exported === n.text ? "已下载副本" : dirty(n) ? "本地 · 未保存" : n.local.writable ? "本地 · 自动保存" : "本地 · 仅可下载");
    setStatus(status, n.error ? "error" : "");
    return;
  }
  if(n.conflict)setStatus("等待选择版本","error");
  else if(n.saving)setStatus("正在保存…");
  else if(n.error)setStatus(n.error,"error");
  else if(n.uploads)setStatus("正在上传图片…");
  else if(dirty(n))setStatus("未保存","pending");
  else if(n.revision)setStatus("已保存","saved");
  else setStatus("自动保存已开启");
}
function adopt(n,cloud){
  n.saved=cloud.markdown;
  n.text=cloud.markdown;
  n.title=cloud.title;n.savedTitle=cloud.title;
  n.revision=cloud.revision;
  n.conflict=null;n.error="";
  cacheDraft(n);rememberSummary(cloud);
  if(active===n){
    loadEditorText(n);titleInput.value=titleInput.readOnly?displayTitle(n.title):n.title;
    $("cloud-copy").hidden=true;
    updateStatus(n);
  }
}
function reconcile(n,cloud){
  if(cloud.revision<=n.revision)return;
  if(!dirty(n)||(n.text===cloud.markdown&&n.title===cloud.title)){adopt(n,cloud);return;}
  if(n.conflict?.revision!==cloud.revision)$("cloud-copy").hidden=true;
  n.conflict=cloud;
  updateStatus(n);
}
async function synchronize(n){
  if(!n||n.local||n.saving||n.refreshing)return;
  n.refreshing=true;
  try{
    const cloud=await request(noteURL(n.id));
    if(active===n)capture();
    if(!n.saving)reconcile(n,cloud);
  }catch{/* A later focus or connection event retries. */}
  finally{n.refreshing=false;}
}
function queueSave(n,delay=700){
  if(n.local && (!n.local.writable || n.local.blocked))return;
  clearTimeout(timers.get(n.id));
  timers.set(n.id,setTimeout(()=>{timers.delete(n.id);void save(n);},delay));
}
function save(n){
  if(n?.saveTask)return n.saveTask;
  if(!n||n.conflict||!dirty(n)||n.uploads)return Promise.resolve();
  if(n.local){
    if(!n.local.writable || n.local.blocked)return Promise.resolve();
    n.saveTask=saveLocal(n).finally(()=>{n.saveTask=null;});
    return n.saveTask;
  }
  n.saveTask=saveDraft(n).finally(()=>{n.saveTask=null;});
  return n.saveTask;
}
async function saveDraft(n){
  clearTimeout(timers.get(n.id));timers.delete(n.id);
  const text=n.text, title=n.title, revision=n.revision;
  n.saving=true;n.error="";updateStatus(n);
  let success=false;
  try{
    const cloud=await request("/api/note-pages",{method:"PUT",headers:{"Content-Type":"application/json"},body:JSON.stringify({id:n.id,title,markdown:text,revision})});
    n.saved=cloud.markdown;n.savedTitle=cloud.title;n.revision=cloud.revision;
    if(n.legacyKey){try{localStorage.removeItem(n.legacyKey);}catch{}n.legacyKey=null;}
    cacheDraft(n);rememberSummary(cloud);success=true;
  }catch(error){
    if(error.status===409&&error.body?.cloud)n.conflict=error.body.cloud;
    else n.error="保存失败 · 本机草稿已保留";
  }finally{
    n.saving=false;updateStatus(n);
    if(success&&dirty(n))queueSave(n,200);
  }
}
function syncUI(){
  if(!active)return;
  $("notes-count").textContent=active.text.length.toLocaleString()+" 字符";
  refreshOutline();
}
function renderPageList(preferred=active?.id||select.value){
  const summary=[...pageList.values()].sort((a,b)=>b.updated_at.localeCompare(a.updated_at)||a.id.localeCompare(b.id));

  select.replaceChildren();
  const prompt=new Option(summary.length?"选择笔记页面":"暂无页面","");
  prompt.disabled=true;select.add(prompt);
  for(const p of summary)select.add(new Option(displayTitle(docs.get(p.id)?.title??p.title),p.id));
  const locals = [...docs.values()].filter(n=>n.local);
  if(locals.length){
    const group=document.createElement("optgroup");
    group.label="本地文件";
    for(const n of locals)group.append(new Option(n.title,n.id));
    select.append(group);
  }
  select.value=preferred || "";
  select.disabled=select.options.length<=1;
  if (!active && titleInput.readOnly) titleInput.value = select.selectedOptions[0]?.textContent || "";
}
function rememberSummary(cloud){
  if(!cloud.id)return;
  pageList.set(cloud.id,{id:cloud.id,title:cloud.title,updated_at:cloud.updated_at,revision:cloud.revision});
  if(dialog.open)renderPageList();
}
function isVisual(){return panes.dataset.mode==="visual";}
function updateText(n,text){
  if(text===n.text)return;
  n.text=text;if(!n.local?.blocked)n.error="";cacheDraft(n);
  if(active===n){updateStatus(n);syncUI();}
  queueSave(n);
}
function capture(){
  if(!active)return;
  if(isVisual())rich?.capture();
  else updateText(active,editor.value);
}
function loadEditorText(n,force=false){
  editor.value=n.text;
  if(isVisual()&&rich)rich.setMarkdown(n.text,force);
  syncUI();
}
async function uploadOne(n,file){
  if(n.local)throw Error("请在源码中填写本地图片路径。");
  if(file.size===0||file.size>imageLimit)throw Error("单张图片需小于或等于 6 MB。");
  const body=new FormData();body.set("page",n.id);
  body.set("image",file,file.name||"粘贴图片.png");
  return request("/api/note-image",{method:"POST",body});
}
async function uploadEditorImage(file){
      const n=active;
      if(!n)throw Error("请先打开笔记。");
      n.uploads++;updateStatus(n);
      try{
        const result=await uploadOne(n,file);
        if(active!==n)throw Error("请在原笔记中重新插入图片。");
        return result.url;
      }catch(error){
        n.error=error.message;throw error;
      }finally{n.uploads--;updateStatus(n);}
}
function loadRich(){
  if(richPromise)return richPromise;
  const link=document.createElement("link");link.rel="stylesheet";link.href="./rich-editor.css";
  document.head.append(link);
  richPromise=import("./rich-editor.js").then(({createRichNote})=>createRichNote($("rich-note-root"),{
    changed(text){
      const n=active;
      if(!n||!isVisual())return;
      if(!n.local&&text.length>limit){setStatus("笔记已达到字数上限，请删减后保存","error");return;}
      updateText(n,text);
    },
    upload: uploadEditorImage,
  })).then(value=>{rich=value;$("rich-loading").hidden=true;return value;})
    .catch(error=>{
      console.error("Rich note editor failed",error);
      richPromise=null;link.remove();throw error;
    });
  return richPromise;
}
function applyMode(mode){
  panes.dataset.mode=mode;
  $("note-source").hidden=mode!=="source";visual.hidden=mode!=="visual";
  for(const b of $("note-modes").querySelectorAll("button[data-mode]"))b.setAttribute("aria-pressed",String(b.dataset.mode===mode));
}
async function chooseMode(mode){
  if(panes.dataset.mode===mode)return;
  capture();applyMode(mode);
  const n=active;
  if(mode==="source"){
    if(n){editor.value=n.text;editor.focus();syncUI();}
    return;
  }
  if(!n)return;
  try{
    const view=await loadRich();
    if(active!==n||!isVisual())return;
    view.setMarkdown(n.text);view.setEditable(true);view.focus();syncUI();
  }catch{if(active===n){applyMode("source");editor.value=n.text;editor.focus();setStatus("可视化编辑暂时不可用","error");}}
}
async function show(n){
  active=n;editor.disabled=false;editor.value=n.text;titleInput.value=displayTitle(n.title);
  $("notes-empty").hidden=true;$("notes-workspace").hidden=false;select.value=n.id;
  titleInput.disabled=false;editor.disabled=false;
  for(const id of ["notes-rename","notes-delete","note-image-button","note-export-bundle"])$(id).hidden=!!n.local;
  $("save-note").textContent=n.local?(n.local.handle?"保存到原文件":"下载修改版"):"保存";
  if(n.local)editor.removeAttribute("maxlength");else editor.maxLength=limit;
  highlightFile(n);
  if(!n.local)rememberPage(n.id);
  updateStatus(n);syncUI();
  if(!isVisual()){editor.focus();return;}
  try{
    const view=await loadRich();
    if(active!==n||!isVisual())return;
    view.setMarkdown(n.text,true);view.setEditable(true);view.focus();syncUI();
  }catch{
    if(active===n&&isVisual()){applyMode("source");editor.focus();setStatus("可视化编辑暂时不可用","error");}
  }
}
function makeDoc(cloud){
  const n={id:cloud.id,namespace,text:cloud.markdown,saved:cloud.markdown,title:cloud.title,savedTitle:cloud.title,revision:cloud.revision,
    originalRevision:cloud.revision,uploads:0,saving:false,refreshing:false,error:"",conflict:null};
  const draft=getDraft(n);
  if(draft&&typeof draft.markdown==="string"&&Number.isInteger(draft.revision)){
    n.legacyKey=draft.legacyKey??null;
    const draftTitle=typeof draft.title==="string"?draft.title.slice(0,100):cloud.title;
    if(draft.markdown!==cloud.markdown||draftTitle!==cloud.title){
      n.text=draft.markdown.slice(0,limit);n.title=draftTitle;
      if(draft.revision!==cloud.revision)n.conflict=cloud;
    }
    if(n.legacyKey&&!dirty(n)){try{localStorage.removeItem(n.legacyKey);}catch{}n.legacyKey=null;}
  }
  cacheDraft(n);docs.set(n.id,n);return n;
}
function leaveActive(){
  capture();
  const n=active;active=null;endRename();sticky.render();
  rich?.setEditable(false);
  if(n)void save(n);
}
async function openPage(id,focusTitle=false){
  if(!id||!dialog.open)return;
  endRename();leaveActive();
  hideTrash();closeDelete();
  if(focusTitle)applyMode("visual");
  const ticket=++opening;
  $("notes-workspace").hidden=true;$("notes-empty").hidden=true;
  $("notes-conflict").hidden=true;$("cloud-copy").hidden=true;
  $("notes-find").hidden=true;$("notes-query").value="";$("notes-find-count").textContent="";
  setStatus("正在读取…");
  try{
    let n=docs.get(id);
    if(!n){
      const cloud=await request(noteURL(id));
      if(ticket!==opening||!dialog.open)return;
      n=makeDoc(cloud);rememberSummary(cloud);
    }
    if(ticket!==opening||!dialog.open)return;
    const display=show(n);
    void synchronize(n);
    if(!n.conflict&&dirty(n))queueSave(n,250);
    await display;
    if(focusTitle&&active===n&&dialog.open)renamePage();
  }catch(error){if(ticket===opening&&dialog.open)setStatus(error.message,"error");}
}
async function refreshPages({initial=false,ticket=opening}={}){
  if(loadingPages&&!initial)return;
  const listRequest=++listSequence;loadingPages=true;
  try{
    const response=await request("/api/note-pages");
    if(ticket!==opening||listRequest!==listSequence||!dialog.open)return;
    namespace=response.namespace;
    pageList.clear();for(const page of response.pages)pageList.set(page.id,page);
    loadingPages=false;
    $("notes-new-page").disabled=false;
    $("notes-trash-toggle").disabled=false;
    renderPageList();
    if(initial){
      if(location.hash==="#trash"){enterTrash();return;}
      const id=rememberedPage();
      if(active?.local)return;
      if(response.pages.length)void openPage(pageList.has(id)?id:response.pages[0].id);
      else {setStatus("");$("notes-empty").hidden=false;$("notes-new-page").focus();}
    }
  }catch(error){
    if(ticket===opening&&dialog.open)setStatus(error.message,"error");
  }finally{
    if(listRequest===listSequence){
      loadingPages=false;
      if(dialog.open)select.disabled=select.options.length<=1;
    }
  }
}
select.addEventListener("change",()=>void openPage(select.value));
async function createPage(){
  if(!dialog.open||pendingCreate||!namespace)return;
  pendingCreate=true;
  const ticket=opening;
  $("notes-new-page").disabled=true;
  capture();setStatus("正在新建页面…");
  try{
    const cloud=await request("/api/note-pages",{method:"POST"});
    if(!dialog.open||ticket!==opening)return;
    rememberSummary(cloud);
    await openPage(cloud.id,true);
  }catch(error){if(dialog.open)setStatus(error.message,"error");}
  finally{pendingCreate=false;$("notes-new-page").disabled=false;}
}
$("notes-new-page").addEventListener("click",()=>void createPage());
titleInput.addEventListener("input",()=>{
  const n=active;
  if(!n||n.title===titleInput.value)return;
  n.title=titleInput.value;n.error="";cacheDraft(n);updateStatus(n);
  const choice=select.selectedOptions[0];
  if(choice)choice.textContent=displayTitle(n.title);
  queueSave(n);
});
function downloadLocal(n){
  download(new Blob([localContents(n)],{type:"text/markdown;charset=utf-8"}),n.title);
  n.local.exported=n.text;
  updateStatus(n);
}
async function saveNow(){
  capture();
  const n=active;
  if(!n?.local)return save(n);
  if(!n.local.handle){downloadLocal(n);return;}
  try{
    n.local.writable=await canWrite(n.local.handle);
    if(!n.local.writable){n.error="未获写入权限，请下载副本";updateStatus(n);return;}
    n.local.blocked=false;
    await save(n);
  }catch(e){n.error=e.message;updateStatus(n);}
}
async function saveLocal(n){
  n.saving=true;n.error="";updateStatus(n);
  try{await writeLocalFile(n);}
  catch(e){
    n.local.blocked=true;
    n.error=e.name==="NotAllowedError"?"写入权限已失效，请重新授权或下载副本":e.message||"写入失败，请下载副本";
  }finally{
    n.saving=false;updateStatus(n);
    if(!n.local.blocked && dirty(n))queueSave(n,200);
  }
}
$("save-note").addEventListener("click",saveNow);
$("see-cloud").addEventListener("click",()=>{
  if(!active?.conflict)return;
  const box=$("cloud-copy");box.value=displayTitle(active.conflict.title)+"\n\n"+active.conflict.markdown;
  box.hidden=!box.hidden;if(!box.hidden)box.focus();
});
$("keep-cloud").addEventListener("click",()=>{if(active?.conflict)adopt(active,active.conflict);});
$("keep-draft").addEventListener("click",()=>{
  capture();
  const n=active;if(!n?.conflict)return;
  n.revision=n.conflict.revision;n.saved=n.conflict.markdown;n.savedTitle=n.conflict.title;n.conflict=null;
  $("cloud-copy").hidden=true;cacheDraft(n);void save(n);
});
const refresh=()=>{if(active?.local)return;if(dialog.open&&!document.hidden){if(active)void synchronize(active);if(trashOpen)void refreshTrash();else void refreshPages();}};
window.addEventListener("focus",refresh);
window.addEventListener("online",()=>{
  for(const n of docs.values())if(dirty(n)&&!n.conflict)queueSave(n,0);
  refresh();
});
document.addEventListener("visibilitychange",()=>{if(!document.hidden)refresh();else capture();});
setInterval(refresh,20000);
editor.addEventListener("input",()=>{if(active&&!isVisual())updateText(active,editor.value);});
$("note-modes").addEventListener("click",e=>{
  const b=e.target.closest("button[data-mode]");if(b)void chooseMode(b.dataset.mode);
});
dialog.addEventListener("keydown",e=>{
  if(!(e.metaKey||e.ctrlKey)||e.altKey)return;
  const k=e.key.toLowerCase();
  if(k==="s"){e.preventDefault();saveNow();}
  if(k==="f"){e.preventDefault();showFind();}
});
function showFind(){
  $("notes-find").hidden=false;$("notes-query").focus();$("notes-query").select();
}
$("note-search-toggle").addEventListener("click",()=>{
  if($("notes-find").hidden)showFind();
  else $("notes-find").hidden=true;
});
function find(next){
  const q=$("notes-query").value.toLowerCase();
  const status=$("notes-find-count");
  if(!q){status.textContent="";return;}
  if(isVisual()){
    const result=rich?.find(q,next);
    status.textContent=result?.total?result.index+" / "+result.total:"无匹配";return;
  }
  const text=editor.value.toLowerCase();const positions=[];
  for(let i=text.indexOf(q);i>=0;i=text.indexOf(q,i+q.length))positions.push(i);
  if(!positions.length){status.textContent="无匹配";return;}
  const position=next?(positions.find(i=>i>=editor.selectionEnd)??positions[0]):positions[0];
  status.textContent=(positions.indexOf(position)+1)+" / "+positions.length;
  editor.setSelectionRange(position,position+q.length,"forward");
  if(next)editor.focus();
}
$("notes-query").addEventListener("input",()=>find(false));
$("notes-query").addEventListener("keydown",e=>{if(e.key==="Enter"){e.preventDefault();find(true);}});
$("note-find-next").addEventListener("click",()=>find(true));

const markdownImage=/!\[((?:\\.|[^\]\\])*)\]\(((?:\/[\w-]+)*\/api\/note-image\/[0-9a-f-]{36})(?: "width=(\d{1,3})%")?\)/g;
function asImage({alt,url}){return "!["+alt.replace(/[\[\]\\\n]/g," ")+"]("+url+' "width=100%")';}
function editSource(text,at=editor.selectionStart,end=editor.selectionEnd){
  if(!active||editor.value.length-(end-at)+text.length>limit){
    setStatus("笔记已达到字数上限","error");return false;
  }
  editor.setRangeText(text,at,end,"end");updateText(active,editor.value);
  editor.focus();return true;
}
async function insertImages(files){
  const n=active;
  if(!n||!files.length)return;
  if(n.local){setStatus("请在源码中填写本地图片路径。");return;}
  const images=[];
  n.uploads++;updateStatus(n);
  let rejected=0;
  try{
    for(const file of Array.from(files).slice(0,10)){
      try{
        const data=await uploadOne(n,file);
        images.push({alt:file.name||"图片",url:data.url});
      }catch{rejected++;}
    }
    if(images.length){
      const md=images.map(asImage).join("\n\n");
      if(active!==n)updateText(n,n.text+(n.text?"\n\n":"")+md);
      else if(isVisual())rich?.insertImages(images);
      else editSource("\n"+md+"\n");
    }
  }finally{
    n.uploads--;
    if(rejected)n.error=rejected+" 张图片上传失败，可重试。";
    updateStatus(n);if(dirty(n))queueSave(n,250);
  }
}
$("note-image-button").addEventListener("click",()=>{if(active)$("notes-image-input").click();});
$("notes-image-input").addEventListener("change",e=>{
  const files=Array.from(e.target.files);e.target.value="";void insertImages(files);
});
for(const surface of [editor,visual]){
  surface.addEventListener("paste",e=>{
    const files=Array.from(e.clipboardData?.items||[]).filter(i=>i.kind==="file"&&i.type.startsWith("image/")).map(i=>i.getAsFile()).filter(Boolean);
    if(files.length){e.preventDefault();e.stopPropagation();void insertImages(files);}
  },true);
  surface.addEventListener("dragover",e=>{
    if(e.dataTransfer?.types.includes("Files")){e.preventDefault();surface.classList.add("drag-over");}
  },true);
  surface.addEventListener("dragleave",()=>surface.classList.remove("drag-over"));
  surface.addEventListener("drop",e=>{
    surface.classList.remove("drag-over");
    const files=[...e.dataTransfer.files].filter(f=>f.type.startsWith("image/"));
    if(files.length){e.preventDefault();e.stopPropagation();void insertImages(files);}
  },true);
}
function download(blob,name){
  const url=URL.createObjectURL(blob), a=document.createElement("a");
  a.href=url;a.download=name;document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);
}
$("note-import").addEventListener("click",()=>{if(active)$("notes-import-input").click();});
$("notes-import-input").addEventListener("change",async e=>{
  const file=e.target.files[0];e.target.value="";
  if(!file||!active)return;
  const n=active;
  if(file.size>4*limit){setStatus("导入的笔记太长","error");return;}
  const text=await file.text();
  if(active!==n)return;
  capture();
  if(n.text.length+text.length>limit){setStatus("导入后将超过笔记字数上限","error");return;}
  if(isVisual())rich?.insertMarkdown(text);
  else editSource((editor.value&&editor.selectionStart===editor.value.length?"\n\n":"")+text);
});
function exportMarkdown(text,pathFor){
  return text.replace(markdownImage,(_,alt,src,width)=> width&&width!=="100"
    ? '<img src="'+pathFor(src)+'" alt="'+encodeText(alt)+'" style="width:'+width+'%">'
    : "!["+alt+"]("+pathFor(src)+")");
}
$("note-export").addEventListener("click",()=>{
  capture();
  if(active?.local){downloadLocal(active);return;}
  if(active)download(new Blob([exportMarkdown(active.text,src=>location.origin+src)],{type:"text/markdown;charset=utf-8"}),filename(active,".md"));
});
$("note-export-bundle").addEventListener("click",async()=>{
  capture();
  if(!active)return;
  const n=active, button=$("note-export-bundle");
  button.disabled=true;
  try{
    const paths=new Map(), files=[];
    const text=n.text;
    for(const m of text.matchAll(markdownImage)){
      const src=m[2];
      if(paths.has(src))continue;
      const result=await fetch(src);
      if(!result.ok)throw Error("无法导出其中一张图片");
      const mime=result.headers.get("Content-Type");
      const extension={"image/png":"png","image/jpeg":"jpg","image/webp":"webp","image/gif":"gif"}[mime];
      if(!extension)throw Error("图片格式无效");
      const path="images/"+src.split("/").pop()+"."+extension;
      paths.set(src,path);files.push({name:path,bytes:new Uint8Array(await result.arrayBuffer())});
    }
    const md=exportMarkdown(text,src=>paths.get(src));
    files.unshift({name:filename(n,".md"),bytes:new TextEncoder().encode(md)});
    download(zip(files),filename(n,".zip"));
  }catch(error){if(active===n)setStatus(error.message,"error");}
  finally{button.disabled=false;}
});

function sourceHeadings(text){
  const headings=[];
  let fence=null, pos=0, previous=null;
  for(const raw of text.split("\n")){
    const line=raw.replace(/\r$/,"");
    const cursor=pos;pos+=raw.length+1;
    const match=/^ {0,3}(\x60{3,}|~{3,})(.*)$/.exec(line);
    if(match){
      const marker=match[1];
      if(!fence)fence=marker;
      else if(marker[0]===fence[0]&&marker.length>=fence.length&&!match[2].trim())fence=null;
      previous=null;continue;
    }
    if(fence){previous=null;continue;}
    const h=/^ {0,3}(#{1,6})[ \t]+(.+?)[ \t]*#*[ \t]*$/.exec(line);
    if(h){
      headings.push({text:h[2],level:h[1].length,pos:cursor});
      previous=null;continue;
    }
    const setext=/^ {0,3}(=+|-+)[ \t]*$/.exec(line);
    if(setext&&previous){
      headings.push({...previous,level:setext[1][0]==="="?1:2});
      previous=null;continue;
    }
    previous=/^[^\s#>|\x60~*-]/.test(line)?{pos:cursor,text:line.trim()}:null;
  }
  return headings;
}
function outlineItems(){
  if(!active)return [];
  return isVisual()?(rich?.headings()||[]):sourceHeadings(active.text);
}
function refreshOutline(){
  const list=$("notes-outline-list");
  const items=outlineItems();
  const key=JSON.stringify([active?.id,panes.dataset.mode,items.map(h=>[h.level,h.text])]);
  if(key===outlineKey)return;
  outlineKey=key;list.replaceChildren();
  if(!items.length){
    const label=document.createElement("small");label.textContent="暂无标题";list.append(label);
    return;
  }
  const base=Math.min(...items.map(h=>h.level));
  for(const [i,item] of items.entries()){
    const button=document.createElement("button");button.type="button";
    button.textContent=item.text;button.title=item.text;
    button.style.setProperty("--outline-depth",String(Math.min(4,item.level-base)));
    button.addEventListener("click",()=>{
      const target=outlineItems()[i];if(!target)return;
      for(const old of list.querySelectorAll('[aria-current="location"]'))old.removeAttribute("aria-current");
      button.setAttribute("aria-current","location");
      if(target.node)target.node.scrollIntoView({block:"start",behavior:"instant"});
      else{
        editor.focus({preventScroll:true});
        editor.setSelectionRange(target.pos,target.pos);
        editor.scrollTop=editor.scrollHeight*target.pos/Math.max(1,editor.value.length);
      }
    });
    list.append(button);
  }
}
$("note-outline-toggle").addEventListener("click",()=>{
  const show=panes.dataset.outline!=="show";
  panes.dataset.outline=show?"show":"hide";
  $("note-outline-toggle").setAttribute("aria-expanded",String(show));
});

function closeDelete(){
  $("notes-delete-confirm").hidden=true;
  $("notes-delete").setAttribute("aria-expanded","false");
}
$("notes-delete").addEventListener("click",()=>{
  if(!active||moveBusy)return;
  if(!$("notes-delete-confirm").hidden){closeDelete();return;}
  $("notes-delete-text").textContent="将「"+displayTitle(active.title)+"」移入废纸篓？";
  $("notes-delete-confirm").hidden=false;
  $("notes-delete").setAttribute("aria-expanded","true");
  $("notes-delete-cancel").focus();
});
$("notes-delete-cancel").addEventListener("click",()=>{closeDelete();$("notes-delete").focus();});
function hideTrash(){
  trashOpen=false;++trashSequence;
  $("notes-trash").hidden=true;
  $("notes-trash-toggle").setAttribute("aria-pressed","false");
}
function pageMove(page,method){
  return request("/api/note-pages",{method,headers:{"Content-Type":"application/json"},body:JSON.stringify({id:page.id,revision:page.revision})});
}
async function deletePage(){
  const n=active;if(!n||moveBusy)return;
  capture();
  if(n.uploads){setStatus("正在上传图片，请稍后再试。","error");return;}
  if(n.conflict){setStatus("请先选择要保留的版本。","error");return;}
  moveBusy=true;sticky.render();titleInput.disabled=true;editor.disabled=true;rich?.setEditable(false);
  $("notes-delete-yes").disabled=true;$("notes-delete-cancel").disabled=true;
  try{
    await save(n);
    if(dirty(n))await save(n);
    if(dirty(n)||n.conflict)throw Error("本机草稿尚未同步，请保存后重试。");
    if(active!==n||!dialog.open)return;
    setStatus("正在删除…");
    await pageMove(n,"DELETE");
    closeDelete();docs.delete(n.id);pageList.delete(n.id);
    if(active===n){
      active=null;
      $("notes-workspace").hidden=true;
      renderPageList("");
      const next=[...pageList.values()].sort((a,b)=>b.updated_at.localeCompare(a.updated_at))[0];
      if(next)await openPage(next.id);
      else {$("notes-empty").hidden=false;$("notes-new-page").focus();}
      if(dialog.open)setStatus("已移入废纸篓。","saved");
    }else if(dialog.open)renderPageList();
  }catch(error){
    if(active===n){setStatus(error.message,"error");if(error.status===409)void synchronize(n);}
  }finally{
    moveBusy=false;sticky.render();$("notes-delete-yes").disabled=false;$("notes-delete-cancel").disabled=false;
    if(active===n){titleInput.disabled=false;editor.disabled=false;if(isVisual())rich?.setEditable(true);}
  }
}
$("notes-delete-yes").addEventListener("click",()=>void deletePage());

async function refreshTrash(){
  if(!trashOpen||!dialog.open)return;
  const current=++trashSequence;
  const list=$("notes-trash-list");
  try{
    const {pages}=await request("/api/note-pages?trash=1");
    if(current!==trashSequence||!trashOpen||!dialog.open)return;
    list.replaceChildren();
    if(!pages.length){
      const empty=document.createElement("p");empty.className="muted";empty.textContent="废纸篓为空。";list.append(empty);
      return;
    }
    for(const page of pages){
      const row=document.createElement("div");row.className="notes-trash-row";
      const title=document.createElement("strong");title.textContent=displayTitle(page.title);
      const restore=document.createElement("button");restore.type="button";restore.className="small-button";
      restore.textContent="恢复";restore.setAttribute("aria-label","恢复 "+displayTitle(page.title));
      restore.addEventListener("click",async()=>{
        restore.disabled=true;
        try{
          const result=await pageMove(page,"PATCH");rememberSummary(result);
          if(dialog.open&&trashOpen){setStatus("页面已恢复。","saved");void refreshTrash();}
        }catch(error){
          if(dialog.open){setStatus(error.message,"error");void refreshTrash();}
        }finally{restore.disabled=false;}
      });
      row.append(title,restore);list.append(row);
    }
  }catch(error){if(trashOpen&&current===trashSequence)setStatus(error.message,"error");}
}
function enterTrash(){
  if(trashOpen)return;
  trashReturnId=active?.id || select.value;
  leaveActive();closeDelete();++opening;trashOpen=true;
  $("notes-empty").hidden=true;$("notes-workspace").hidden=true;
  $("notes-trash").hidden=false;$("notes-trash-toggle").setAttribute("aria-pressed","true");
  $("notes-trash-list").textContent="正在读取…";setStatus("");
  $("trash-back").focus();
  void refreshTrash();
}
function leaveTrash(){
  if(!trashOpen)return;
  hideTrash();
  const id=trashReturnId || rememberedPage();
  const entry=docs.get(id)?.local || pageList.has(id)?id:pageList.values().next().value?.id;
  if(entry)void openPage(entry);
  else{$("notes-empty").hidden=false;setStatus("");$("notes-new-page").focus();}
}
$("notes-trash-toggle").addEventListener("click",()=>{
  if(trashOpen)return;
  history.pushState({notebookTrash:true},"","#trash");
  enterTrash();
});
$("trash-back").addEventListener("click",()=>{
  if(history.state?.notebookTrash)history.back();
  else{history.replaceState(null,"",location.pathname+location.search);leaveTrash();}
});
window.addEventListener("popstate",()=>{
  if(location.hash==="#trash")enterTrash();else leaveTrash();
});

let folderEntries=[], fileSelection=0;
async function canWrite(handle){
  if(!handle)return false;
  try{return await handle.requestPermission({mode:"readwrite"})==="granted";}
  catch{return false;}
}
function highlightFile(n){
  for(const entry of folderEntries){
    if(entry.doc===n){
      entry.button.setAttribute("aria-current","page");
      for(let p=entry.button.parentElement;p?.tagName==="DETAILS";p=p.parentElement)p.open=true;
    }else entry.button.removeAttribute("aria-current");
  }
}
async function openLocal(file,handle,writable,entry,ticket=++fileSelection){
  let n=entry?.doc;
  if(!n && handle){
    for(const existing of docs.values()){
      if(existing.local?.handle && await handle.isSameEntry(existing.local.handle)){n=existing;break;}
    }
  }
  if(!n)n=await readLocalFile(file,handle);
  if(ticket!==fileSelection)return;
  n.local.writable=writable;
  if(entry)entry.doc=n;
  docs.set(n.id,n);
  renderPageList(n.id);
  await openPage(n.id);
}
async function mountFolder(name,entries,writable){
  if(!entries.length){setStatus("文件夹中没有 Markdown 文件");return;}
  entries.sort((a,b)=>a.path.localeCompare(b.path,"zh-CN",{numeric:true}));
  folderEntries=entries;
  const tree=$("folder-tree");
  const choose=async entry=>{
    const ticket=++fileSelection;
    try{
      const file=entry.handle?await entry.handle.getFile():entry.file;
      await openLocal(file,entry.handle,writable,entry,ticket);
    }catch(e){setStatus(e.message,"error");}
  };
  renderFileTree(tree,name,entries,choose);
  tree.hidden=false;panes.dataset.outline="show";
  $("note-outline-toggle").setAttribute("aria-expanded","true");
  await choose(entries[0]);
}
const folderPicker=$("local-folder");
$("open-folder").addEventListener("click",async()=>{
  try{
    if(!window.showDirectoryPicker){folderPicker.click();return;}
    const dir=await window.showDirectoryPicker({mode:"readwrite"});
    await mountFolder(dir.name,await listMarkdownFiles(dir),true);
  }catch(e){
    if(e.name==="SecurityError" || e.name==="NotAllowedError")folderPicker.click();
    else if(e.name!=="AbortError")setStatus(e.message,"error");
  }
});
folderPicker.addEventListener("change",async()=>{
  const files=[...folderPicker.files];folderPicker.value="";
  const entries=files.filter(f=>/\.(md|markdown|mdown)$/i.test(f.name)).map(file=>({
    file,path:file.webkitRelativePath.split("/").slice(1).join("/")||file.name
  }));
  if(files.length)await mountFolder(files[0].webkitRelativePath.split("/")[0],entries,false);
});
const localPicker=$("local-file");
$("open-local").disabled=true;
$("open-local").addEventListener("click",async()=>{
  try{
    if(!window.showOpenFilePicker){localPicker.click();return;}
    const [handle]=await window.showOpenFilePicker({types:[{description:"Markdown",accept:{"text/markdown":[".md",".markdown",".mdown"]}}]});
    const writable=await canWrite(handle);
    await openLocal(await handle.getFile(),handle,writable);
  }catch(e){
    if(e.name==="SecurityError")localPicker.click();
    else if(e.name!=="AbortError")setStatus(e.message,"error");
  }
});
localPicker.addEventListener("change",async()=>{
  const file=localPicker.files[0];localPicker.value="";
  if(file)try{await openLocal(file,null);}catch(e){setStatus(e.message,"error");}
});
window.addEventListener("beforeunload",e=>{
  if(active?.local)capture();
  if([...docs.values()].some(n=>n.local && dirty(n) && n.local.exported!==n.text)){
    e.preventDefault();e.returnValue="";
  }
});
async function startNotebook(){
  if(!await session()){location.replace("./login.html");return;}
  if("serviceWorker" in navigator){
    await navigator.serviceWorker.register("./image-worker.js",{type:"module",updateViaCache:"none"});
    await navigator.serviceWorker.ready;
  }
  setStatus("正在读取笔记…");
  await refreshPages({initial:true,ticket:++opening});
  $("open-local").disabled=false;$("open-folder").disabled=false;
}
void startNotebook().catch(()=>setStatus("笔记服务尚未连接，请稍后重试。","error"));
$("site-logout").addEventListener("click",async()=>{
  capture();
  if(active && !active.local){
    await save(active);
    if(dirty(active)){setStatus("请先保存当前修改再退出。","error");return;}
  }
  try{
    const saved=await session();
    const res=await authCall("logout",{},saved?.access_token);
    if(!res.ok && res.status!==401)throw Error();
    await session(null);location.replace("./login.html");
  }catch{setStatus("退出失败，请重试。","error");}
});
