/* lpc-jobextras.js (Mitch, 2026-12-07). What a job card needs on My Day and the Week Book, matching the Job Calendar:
   the Service record and Start inspection report links, and the "needs a quote" words. Plain functions, no page of its own.
   The inspection list and the link shapes MUST match INSPECTION_TYPES, recordsHref and updateLinks in calendar.html: change them together.
   from = "cal" | "day" | "week": Capture and Service record use it for their Back button. */
(function(root){
"use strict";
var INSPECTION=["termite inspection","pre-purchase inspection"];
function t(s){return String(s==null?"":s).trim();}
function isInspectionType(n){return INSPECTION.indexOf(t(n).toLowerCase())>=0;}
// the job's service names, from services [{type}] or the older service_type "A + B"
function types(j){
  var out=[];
  if(j&&Array.isArray(j.services)&&j.services.length)j.services.forEach(function(e){if(e&&t(e.type))out.push(t(e.type));});
  else if(j&&t(j.service_type))out=t(j.service_type).split(/\s*\+\s*/);
  return out.filter(function(n,i,a){return a.indexOf(n)===i;});
}
function recordsHref(j,from){
  var e=encodeURIComponent,rec=types(j).filter(function(n){return !isInspectionType(n);});
  return "records.html?job="+e(j.id)+"&client="+e(t(j.client&&j.client.name))+"&addr="+e(t(j.address))+"&service="+e(rec.join(" + "))+"&date="+e(j.job_date||"")+"&from="+e(from||"");
}
// "" when the job has no inspection on it
function captureHref(j,from){
  if(!types(j).some(isInspectionType))return "";
  var e=encodeURIComponent;
  return "index.html?job="+e(j.id)+"&client="+e(t(j.client&&j.client.name))+"&addr="+e(t(j.address))+"&from="+e(from||"");
}
// "Barrier", "Baiting", "Barrier + Baiting", or "" (a cancelled job has nothing to quote)
function quoteText(j){
  if(!j||j.status==="cancelled")return "";
  var b=!!j.proposal_barrier,bt=!!j.proposal_baiting;
  return b&&bt?"Barrier + Baiting":b?"Barrier":bt?"Baiting":"";
}
// What is still to ask a client for: "full name and email", "full name", "email" or "" (Mitch, 2026-12-08, for Andrew's calendar).
// A full name is two names or more. A bracket is not a surname ("Liz (Lennox Head)"), and neither is a second first name ("Sam & Kate").
// c = null means the job has no client: then an email already typed into the job notes counts as done. A client copy with no email field at all
// (the offline copy never keeps emails) is not asked for one.
var HAS_EMAIL=/[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+/;
function fullName(n){
  var bare=t(n).replace(/\([^)]*\)?/g," ").trim();
  var w=bare.split(/\s+/).filter(function(x){return x&&!/^(&|and|\+|mr|mrs|ms|miss|dr)\.?$/i.test(x);});
  return w.length>=(/\s(&|and|\+)\s/i.test(bare)?3:2);
}
function askFor(c,notes){
  if(!c)return HAS_EMAIL.test(t(notes))?"":"full name and email";
  var name=!fullName(c.name),mail=("email" in c)&&!HAS_EMAIL.test(t(c.email));
  return name&&mail?"full name and email":name?"full name":mail?"email":"";
}
/* ----- "What's needed" note and the rodent bait box wheel (55_job_extras.sql). The page passes its own Supabase client in. -----
   Both save straight away. The bait box count lives on the job's price line, which only Mitch can read, so it is read and written through two database functions
   that give back the number and never a price. Before the 55 update is run, every call answers {missing:true} and the page just hides the box. */
var BOX_ID="rodent-boxes-supply",BOX_NAME="Rodent Boxes (supply)",BOX_MAX=30;
function boxName(list){var x=(list||[]).filter(function(s){return s&&s.id===BOX_ID;})[0];return x&&t(x.name)?t(x.name):BOX_NAME;}
function boxOptions(cur){
  var n=Math.max(0,+cur||0),h="",i,found=false;
  for(i=0;i<=BOX_MAX;i++){if(i===n)found=true;h+='<option value="'+i+'"'+(i===n?" selected":"")+'>'+i+'</option>';}
  if(!found)h+='<option value="'+n+'" selected>'+n+'</option>';      // (a bigger or part number typed on the price line)
  return h;
}
function missingDb(e){
  var c=e&&e.code,m=String((e&&e.message)||"");
  return c==="PGRST202"||c==="PGRST204"||c==="42703"||c==="42883"||/(proposal_note|bait_boxes)/i.test(m)&&/(not find|does not exist|schema cache)/i.test(m);
}
async function call(run){
  var r;try{r=await run();}catch(e){r={error:e};}
  if(r.error){if(missingDb(r.error))return {missing:true};throw r.error;}
  return {data:r.data};
}
async function getBoxes(sb,id){var r=await call(function(){return sb.rpc("get_bait_boxes",{p_job:id});});return r.missing?r:{qty:+r.data||0};}
async function setBoxes(sb,id,qty){var r=await call(function(){return sb.rpc("set_bait_boxes",{p_job:id,p_qty:qty});});return r.missing?r:r.data;}
async function saveNote(sb,id,text){
  var r=await call(function(){return sb.from("jobs").update({proposal_note:t(text)||null}).eq("id",id).select("id");});
  if(r.missing)return r;
  if(!r.data||!r.data.length)throw new Error("That job could not be changed. It may have been moved or deleted.");
  return {note:t(text)||null};
}
/* ----- Mud map and photos for a quote (Mitch, 2026-12-08). Ticking "Needs barrier quote" or "Needs baiting quote" opens this, on the calendar, My Day and the
   Week Book. The pictures go on the job like any job photo (private job-photos bucket + a job_photos row), captioned "For quote: ..." so they can be shown with
   the quote. They are kept on the device first, in the same queue as the Job Calendar's photos, and only forgotten once they have gone up. */
var QCAP="For quote",PQ_DB="lpc-cal-photos-v1",PQ_STORE="pendingPhotos",mem=[],going={},popEl=null,flushing=false;
function isQuotePhoto(p){return String((p&&p.caption)||"").indexOf(QCAP)===0;}
function pqRun(mode,fn){
  return new Promise(function(res,rej){
    if(!root.indexedDB){rej(new Error("no storage"));return;}
    var rq=root.indexedDB.open(PQ_DB,1);
    rq.onupgradeneeded=function(){var d=rq.result;if(!d.objectStoreNames.contains(PQ_STORE))d.createObjectStore(PQ_STORE,{keyPath:"id"});};
    rq.onerror=function(){rej(rq.error);};
    rq.onsuccess=function(){
      var db=rq.result,out=null;
      try{
        var tx=db.transaction(PQ_STORE,mode);out=fn(tx.objectStore(PQ_STORE));
        tx.oncomplete=function(){var v=out?out.result:undefined;db.close();res(v);};
        tx.onerror=tx.onabort=function(){db.close();rej(tx.error);};
      }catch(e){db.close();rej(e);}
    };
  });
}
async function pqPut(it){try{await pqRun("readwrite",function(s){return s.put(it);});}catch(e){mem.push(it);}}
async function pqDel(id){mem=mem.filter(function(x){return x.id!==id;});try{await pqRun("readwrite",function(s){return s.delete(id);});}catch(e){}}
async function pqAll(){var out=mem.slice();try{out=out.concat((await pqRun("readonly",function(s){return s.getAll();}))||[]);}catch(e){}return out;}
function uuid(){
  if(root.crypto&&root.crypto.randomUUID)return root.crypto.randomUUID();
  return "xxxxxxxx-xxxx-4xxx-8xxx-xxxxxxxxxxxx".replace(/x/g,function(){return Math.floor(Math.random()*16).toString(16);});
}
async function toJpeg(file){
  var src=null;
  try{if(root.createImageBitmap)src=await root.createImageBitmap(file,{imageOrientation:"from-image"});}catch(e){src=null;}
  if(!src)src=await new Promise(function(res,rej){
    var u=URL.createObjectURL(file),im=new Image();
    im.onload=function(){URL.revokeObjectURL(u);res(im);};im.onerror=function(){URL.revokeObjectURL(u);rej(new Error("Couldn't read that photo."));};im.src=u;
  });
  var w=src.width||src.naturalWidth,h=src.height||src.naturalHeight;if(!w||!h)throw new Error("Couldn't read that photo.");
  var k=Math.min(1,1600/Math.max(w,h)),cv=root.document.createElement("canvas");cv.width=Math.max(1,Math.round(w*k));cv.height=Math.max(1,Math.round(h*k));
  var cx=cv.getContext("2d");cx.fillStyle="#fff";cx.fillRect(0,0,cv.width,cv.height);cx.drawImage(src,0,0,cv.width,cv.height);
  if(src.close){try{src.close();}catch(e){}}
  var blob=await new Promise(function(res){cv.toBlob(res,"image/jpeg",0.82);});
  if(!blob)throw new Error("Couldn't shrink that photo.");
  return blob;
}
// one kept photo: send the file, add its row, then forget the kept copy. The path comes from the kept id, so a second go never doubles it up.
async function uploadOne(sb,it){
  if(going[it.id])return;
  going[it.id]=1;
  try{
    var path=it.jobId+"/"+it.id+".jpg",up=await sb.storage.from("job-photos").upload(path,it.blob,{contentType:"image/jpeg",upsert:false});
    if(up.error){
      if(!(String(up.error.statusCode||up.error.status||"")==="409"||/already exists|duplicate/i.test(String(up.error.message||""))))throw up.error;
      var ex=await sb.from("job_photos").select("id").eq("job_id",it.jobId).eq("path",path).limit(1);
      if(ex.error)throw ex.error;
      if(ex.data&&ex.data.length){await pqDel(it.id);return;}
    }
    var ins=await sb.from("job_photos").insert({job_id:it.jobId,path:path,caption:it.caption});
    if(ins.error)throw ins.error;
    await pqDel(it.id);
  }finally{delete going[it.id];}
}
// send any quote photos still kept on this device. Quiet: whatever fails stays kept for next time.
async function flushPhotos(sb){
  if(flushing||!sb)return;
  flushing=true;
  try{
    var all=(await pqAll()).filter(function(x){return x.quote;});
    for(var i=0;i<all.length;i++){try{await uploadOne(sb,all[i]);}catch(e){}}
  }catch(e){}
  flushing=false;
}
var QCSS='.lpcq{position:fixed;top:0;right:0;bottom:0;left:0;z-index:300;background:rgba(10,20,18,.55);display:flex;align-items:flex-end;justify-content:center}'+
  '.lpcq .p{box-sizing:border-box;width:100%;max-width:480px;max-height:92vh;overflow:auto;background:var(--surface,#fff);color:var(--ink,#14201E);border-radius:18px 18px 0 0;padding:18px 16px calc(18px + env(safe-area-inset-bottom))}'+
  '@media(min-width:720px){.lpcq{align-items:center}.lpcq .p{border-radius:16px}}'+
  '.lpcq h3{margin:0 0 4px;font-size:21px}.lpcq p{margin:0 0 14px;font-size:16px;line-height:1.4}'+
  '.lpcq .r{display:flex;gap:10px}'+
  '.lpcq .b{position:relative;flex:1 1 0;box-sizing:border-box;display:flex;align-items:center;justify-content:center;min-height:56px;margin:0;padding:8px;border:2px solid var(--deep,#0E4F54);border-radius:12px;background:var(--deep,#0E4F54);color:var(--deepInk,#fff);font-family:inherit;font-size:17px;font-weight:700;text-align:center;cursor:pointer}'+
  '.lpcq .b input{position:absolute;left:0;top:0;width:1px;height:1px;opacity:0}'+
  '.lpcq .s{margin:10px 0 0;font-size:15px;font-weight:600}'+
  '.lpcq .g{display:grid;grid-template-columns:repeat(3,1fr);gap:8px;margin:10px 0 0}.lpcq .g img{display:block;width:100%;height:96px;object-fit:cover;border-radius:10px;border:1px solid var(--line,#DCE1DD)}'+
  '.lpcq .done{width:100%;margin-top:12px;background:transparent;color:var(--ink,#14201E);border-color:var(--line,#DCE1DD)}';
// The pop-up. sb = the page's Supabase client, job = the job (id and its two quote ticks), onClose = redraw the page behind if it needs to.
function photoPop(sb,job,onClose){
  var d=root.document;
  if(popEl||!d||!sb||!job||!job.id)return;
  var what=quoteText(job)||"Quote",jobId=job.id,busy=false,have=0;
  if(!d.getElementById("lpcq-css")){var st=d.createElement("style");st.id="lpcq-css";st.textContent=QCSS;d.head.appendChild(st);}
  var el=d.createElement("div");el.className="lpcq";el.setAttribute("role","dialog");el.setAttribute("aria-modal","true");el.setAttribute("aria-label",what+" quote photos");
  el.innerHTML='<div class="p"><h3></h3><p>Add your mud map and any photos for the quote.</p>'+
    '<div class="r"><label class="b">Take photo<input type="file" data-q="cam" accept="image/*" capture="environment" multiple></label><label class="b">Choose photos<input type="file" data-q="lib" accept="image/*" multiple></label></div>'+
    '<div class="s" role="status"></div><div class="g"></div><button type="button" class="b done">Not now</button></div>';
  el.querySelector("h3").textContent=what+" quote";
  var stat=el.querySelector(".s"),grid=el.querySelector(".g"),done=el.querySelector(".done");
  async function show(){
    try{
      var r=await sb.from("job_photos").select("id,path,caption,created_at").eq("job_id",jobId).order("created_at",{ascending:true});
      if(r.error)throw r.error;
      var mine=(r.data||[]).filter(isQuotePhoto),urls={};
      if(mine.length){var s=await sb.storage.from("job-photos").createSignedUrls(mine.map(function(p){return p.path;}),3600);if(!s.error)(s.data||[]).forEach(function(x){if(x&&x.signedUrl)urls[x.path]=x.signedUrl;});}
      have=mine.length;grid.textContent="";
      mine.forEach(function(p){
        if(!urls[p.path])return;
        var a=d.createElement("a"),im=d.createElement("img");a.href=urls[p.path];a.target="_blank";a.rel="noopener";im.src=urls[p.path];im.alt="Quote photo";a.appendChild(im);grid.appendChild(a);
      });
      if(have)done.textContent="Done";
    }catch(e){}
  }
  async function add(input){
    var list=Array.prototype.slice.call(input.files||[]);input.value="";
    if(busy||!list.length)return;
    busy=true;done.textContent="Done";
    var ok=0,wait=0,bad=0;
    for(var i=0;i<list.length;i++){
      stat.textContent="Adding photo "+(i+1)+" of "+list.length+"...";
      var it=null;
      try{it={id:uuid(),jobId:jobId,caption:QCAP+": "+what,blob:await toJpeg(list[i]),ts:Date.now(),quote:true};await pqPut(it);}catch(e){bad++;continue;}
      try{await uploadOne(sb,it);ok++;}catch(e){wait++;}
    }
    await show();
    var m=[];
    if(ok)m.push(ok+(ok===1?" photo added.":" photos added."));
    if(wait)m.push(wait+" didn't send. Kept on this device, and sent next time you open this with signal.");
    if(bad)m.push(bad+" couldn't be read.");
    stat.textContent=m.join(" ");busy=false;
  }
  Array.prototype.forEach.call(el.querySelectorAll("input[type=file]"),function(i){i.addEventListener("change",function(){add(i);});});
  done.addEventListener("click",function(){el.remove();popEl=null;if(onClose)onClose();});
  // the page underneath must not react to taps and typing in here
  ["click","change","input","keydown","touchstart","touchmove","touchend","pointerdown"].forEach(function(n){el.addEventListener(n,function(ev){ev.stopPropagation();},{passive:true});});
  popEl=el;d.body.appendChild(el);
  flushPhotos(sb).then(show);
}
root.LPCJob={isInspectionType:isInspectionType,types:types,fullName:fullName,askFor:askFor,photoPop:photoPop,flushPhotos:flushPhotos,isQuotePhoto:isQuotePhoto,recordsHref:recordsHref,captureHref:captureHref,quoteText:quoteText,
  boxName:boxName,boxOptions:boxOptions,getBoxes:getBoxes,setBoxes:setBoxes,saveNote:saveNote};
})(typeof window!=="undefined"?window:this);
