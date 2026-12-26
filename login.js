import {authCall,storeLogin} from "./session.js";
const form=document.getElementById("login");
const fields=form.elements;
const get=id=>document.getElementById(id);
let challenge;
let mode="send", busy=false, register=false;
function render(){
  const verify=mode==="verify", password=mode==="password";
  get("setup").hidden=!register;
  get("register").hidden=verify||password;
  get("register").textContent=register?"返回登录":"首次使用？验证邮箱注册";
  get("verification").hidden=!verify;
  fields.code.required=verify;
  fields.code.disabled=fields.newPassword.disabled=!verify;
  fields.email.readOnly=verify||busy;
  get("password-field").hidden=!password;
  fields.password.disabled=!password;
  fields.password.required=password;
  get("submit").textContent=mode==="send"?(register?"发送注册验证码":"发送验证码"):(register?"注册并进入笔记":"登录");
  get("switch").textContent=password?"用邮箱验证码登录":"用密码登录";
  get("resend").hidden=get("change-email").hidden=!verify;
  for(const button of form.querySelectorAll("button"))button.disabled=busy;
}
function reset(next){
  mode=next;fields.code.value=fields.newPassword.value=fields.password.value="";
  get("setup").open=false;get("status").textContent="";render();
}
get("register").onclick=()=>{register=!register;reset("send");};
get("switch").onclick=()=>{register=false;reset(mode==="password"?"send":"password");};
get("change-email").onclick=()=>{reset("send");fields.email.focus();};
get("setup").ontoggle=()=>{if(!get("setup").open)fields.newPassword.value="";};
async function submit(action){
  if(busy)return;
  busy=true;render();
  const body={email:fields.email.value,register};
  if(action==="verify"){body.code=fields.code.value;if(get("setup").open && fields.newPassword.value)body.password=fields.newPassword.value;}
  if(action==="password")body.password=fields.password.value;
  try{
    async function call(action,values){
      const res=await authCall(action,values);
      const data=await res.json();
      if(!res.ok || data.error)throw Error(data.error_description||"请求失败，请重试。");
      return data;
    }
    const email=body.email.trim().toLowerCase();
    if(action==="send"){
      challenge=await call("verification",{email,target:register?"ANY":"USER"});
      if(register && challenge.is_user)throw Error("此邮箱已注册，请直接登录。");
      mode="verify";fields.code.value="";get("status").textContent="验证码已发送，请查看邮箱。";render();fields.code.focus();
    }else{
      let data;
      if(action==="password")data=await call("signin",{username:email,password:body.password});
      else{
        const verified=await call("verification/verify",{verification_id:challenge.verification_id,verification_code:body.code});
        const credentials={email,verification_token:verified.verification_token};
        if(register && body.password)credentials.password=body.password;
        data=await call(register?"signup":"signin",credentials);
      }
      await storeLogin(data);location.replace("./");
    }
  }catch(error){get("status").textContent=error.message;}
  finally{busy=false;render();}
}
form.onsubmit=e=>{e.preventDefault();void submit(mode);};
get("resend").onclick=()=>submit("send");
render();
