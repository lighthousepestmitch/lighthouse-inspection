/* The bait station check card (2026-12-07): one card for the Bait Tracker and for the Job Calendar's Mark done, so both record the same thing.
   One line per station, plus notes. Saving goes through bait_save_check (56_bait_shared.sql); if that isn't in the database yet it falls back to the old
   direct save, so Mark done never stops working. The database decides about the client text, never this file. No customer data in here. */
(function(root){
"use strict";
var KINDS=[["ok","OK"],["replaced","Replaced"],["active","Active"],["missed","Missed"]];
var KIND_LONG={ok:"Nothing needed",replaced:"Bait replaced",active:"Active termites, baited",missed:"Missed or damaged"};
var EXTRA=[["live","Live termites seen"],["eaten","Bait eaten"],["decayed","Decayed or mouldy bait replaced"],["monitors","Monitors replaced"],["stations","Stations replaced"],["lids","Lids replaced"],["follow_up","Follow-up needed"]];
var TICKS={baited_active:"Active termites baited",live:"Live termites seen",eaten:"Bait eaten",added:"Bait added",decayed:"Decayed or mouldy bait replaced",monitors:"Monitors replaced",stations:"Stations replaced",lids:"Lids replaced",damaged:"Station missing or damaged",missed:"Some stations not reached",follow_up:"Follow-up needed"};
var RES={not_active:"Not active",active:"Active",no_access:"Couldn't get in"};
var MAX=60;
function esc(v){return String(v==null?"":v).replace(/[&<>"']/g,function(c){return {"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c];});}
function today(){var d=new Date();return d.getFullYear()+"-"+String(d.getMonth()+1).padStart(2,"0")+"-"+String(d.getDate()).padStart(2,"0");}
function missing(e){var c=e&&e.code,m=String((e&&e.message)||"");return c==="PGRST202"||c==="PGRST204"||c==="42883"||c==="42703"||/could not find the function|schema cache/i.test(m);}
function friendly(e){var m=String((e&&e.message)||e||"");if(root.navigator&&root.navigator.onLine===false||/fetch|network|load failed|timeout/i.test(m))return "No signal right now. Nothing was saved.";return m.slice(0,160);}
function results(c){return c&&Array.isArray(c.station_results)?c.station_results:[];}
function counts(c){var o={total:0,ok:0,replaced:0,active:0,missed:0};results(c).forEach(function(x){if(x&&o[x.r]!=null){o[x.r]++;o.total++;}});return o;}
// "2 replaced, 1 active" ("" when nothing was needed)
function baitWords(c){var n=counts(c),a=[];if(n.replaced)a.push(n.replaced+" replaced");if(n.active)a.push(n.active+" active");if(n.missed)a.push(n.missed+" missed");return a.join(", ");}
// which stations, in words: "Replaced at station 2. Active at stations 3, 5." ("" when nothing was needed)
function stationLine(c){
  var L={replaced:"Replaced",active:"Active",missed:"Missed"};
  return ["replaced","active","missed"].map(function(k){var n=results(c).filter(function(x){return x&&x.r===k;}).map(function(x){return x.n;});return n.length?L[k]+" at station"+(n.length===1?" ":"s ")+n.join(", ")+".":"";}).filter(Boolean).join(" ");
}
function savedMsg(status,mode){
  if(status==="queued")return mode==="live"?"Check saved. The client text goes about 10 minutes after the job is done.":mode==="paused"?"Check saved. Texts are paused, so nothing goes.":mode==="practice"?"Check saved. Texts are in practice mode, so nothing is sent.":"Check saved.";
  if(status==="held")return "Check saved. No text: this one needs a phone call.";
  if(status==="no_mobile")return "Check saved. No good mobile, so no text.";
  if(status==="sent")return "Check saved. The client has already been texted.";
  return "Check saved. No text goes for this one.";
}
function modeLine(mode,hasBooking){
  if(!hasBooking)return "No booking for this visit, so no text goes by itself.";
  return mode==="live"?"A clean check texts the client about 10 minutes after the job is done.":mode==="practice"?"Texts are in practice mode: nothing is sent to the client.":mode==="paused"?"Texts are paused.":"";
}
async function textMode(sb){try{var r=await sb.rpc("bait_text_mode");return r.error?"":String(r.data||"");}catch(e){return "";}}

var CSS='.lpcb{position:fixed;inset:0;z-index:300;background:rgba(10,20,18,.55);display:flex;align-items:flex-end;justify-content:center}'+
  '.lpcb *{box-sizing:border-box}.lpcb [hidden]{display:none!important}'+
  '.lpcb-box{background:var(--surface,#fff);color:var(--ink,#14201E);width:100%;max-width:560px;max-height:94%;overflow:auto;-webkit-overflow-scrolling:touch;border-radius:16px 16px 0 0;padding:16px 14px calc(16px + env(safe-area-inset-bottom));font-size:15px;text-align:left}'+
  '.lpcb h2{margin:0 0 8px;font-size:18px}.lpcb h3{margin:14px 0 6px;font-size:14px}.lpcb p{margin:6px 0;font-size:13px;opacity:.8}'+
  '.lpcb button,.lpcb input,.lpcb textarea{font:inherit;color:inherit}'+
  '.lpcb-btn{min-height:46px;padding:0 12px;border:1.5px solid var(--line,#DCE1DD);border-radius:12px;background:var(--surface,#fff);font-weight:700;cursor:pointer}'+
  '.lpcb-btn.on,.lpcb-btn.pri{background:#0E4F54;border-color:#0E4F54;color:#fff!important}'+
  '.lpcb-st{display:grid;grid-template-columns:34px repeat(4,1fr);gap:4px;align-items:center;margin-bottom:5px}'+
  '.lpcb-st b{font-size:15px}.lpcb-st button{min-height:42px;padding:0 2px;border:1.5px solid var(--line,#DCE1DD);border-radius:9px;background:var(--surface,#fff);font-size:12.5px;font-weight:700;cursor:pointer}'+
  '.lpcb-st button.on{background:#0E4F54;border-color:#0E4F54;color:#fff}.lpcb-st button.on[data-k=replaced]{background:#8C6314;border-color:#8C6314}'+
  '.lpcb-st button.on[data-k=active]{background:#C62828;border-color:#C62828}.lpcb-st button.on[data-k=missed]{background:#5B4A8A;border-color:#5B4A8A}'+
  '.lpcb label.t{display:flex;gap:10px;align-items:center;min-height:40px;border-bottom:1px solid var(--line,#DCE1DD)}.lpcb label.t input{width:22px;height:22px}'+
  '.lpcb input.f,.lpcb textarea{width:100%;min-height:44px;font-size:16px;padding:8px 10px;border:1px solid var(--line,#DCE1DD);border-radius:10px;background:var(--surface,#fff)}.lpcb textarea{min-height:80px}'+
  '.lpcb-err{color:#C62828;margin-top:8px;font-weight:700}.lpcb-acts{display:flex;gap:8px;margin-top:12px}';
function style(){if(root.document.getElementById("lpcb-css"))return;var s=root.document.createElement("style");s.id="lpcb-css";s.textContent=CSS;root.document.head.appendChild(s);}

/* o: {sb, site:{id,address,stations,auto_text}, check: the saved row or null, jobId, date (yyyy-mm-dd), markDone, mode}
   Resolves null (cancelled) or {check_id, job_id, text_status, text_mode, result, bait (count), msg} */
async function open(o){
  var site=o.site||{},old=o.check||null,doc=root.document;
  var mode=o.mode||await textMode(o.sb);
  style();
  var had=old&&Array.isArray(old.ticks)?old.ticks:[],was=results(old);
  var picks={};was.forEach(function(x){if(x&&x.n)picks[x.n]=x.r;});
  var count=Math.min(MAX,Math.max(+site.stations||0,was.reduce(function(m,x){return Math.max(m,+x.n||0);},0)));
  var noAccess=!!(old&&old.result==="no_access");
  var ov=doc.createElement("div");ov.className="lpcb";
  ov.innerHTML='<div class="lpcb-box" role="dialog" aria-modal="true" aria-label="Bait check"><h2>Bait check'+(site.address?": "+esc(String(site.address).split(",")[0]):"")+'</h2>'+
    '<button type="button" class="lpcb-btn" data-b="noaccess" aria-pressed="false" style="width:100%">Couldn\'t get in</button>'+
    '<div data-f="main">'+
      '<div data-f="howmany"'+(+site.stations?" hidden":"")+'><h3>How many stations?</h3><input class="f" data-f="count" type="number" inputmode="numeric" min="1" max="'+MAX+'" value="'+(count||"")+'"></div>'+
      '<h3>Stations</h3><p>OK = nothing needed. Replaced = new bait in. Active = termites, baited. Missed = not reached or damaged.</p><div data-f="list"></div>'+
      '<details'+(EXTRA.some(function(t){return had.indexOf(t[0])>=0;})?" open":"")+'><summary style="min-height:40px;display:flex;align-items:center;font-weight:700;cursor:pointer">+ Other things to tick</summary>'+
        EXTRA.map(function(t){return '<label class="t"><input type="checkbox" value="'+t[0]+'"'+(had.indexOf(t[0])>=0?" checked":"")+'><span>'+t[1]+'</span></label>';}).join("")+'</details>'+
    '</div>'+
    '<h3>Notes</h3><textarea data-f="notes"></textarea>'+
    '<p>'+esc(site.auto_text===false?"This client isn't set to get texts.":modeLine(mode,!!o.jobId))+'</p>'+
    '<div class="lpcb-err" data-f="err" role="alert"></div>'+
    '<div class="lpcb-acts"><button type="button" class="lpcb-btn" style="flex:1" data-b="cancel">Cancel</button><button type="button" class="lpcb-btn pri" style="flex:2" data-b="save">'+esc(o.saveLabel||(o.markDone&&o.jobId?"Save and mark done":"Save check"))+'</button></div></div>';
  var q=function(s){return ov.querySelector(s);};
  q('[data-f="notes"]').value=(old&&old.notes)||"";
  function paintList(){
    var h="";
    for(var n=1;n<=count;n++){
      var k=picks[n]||"ok";
      h+='<div class="lpcb-st" data-n="'+n+'"><b>'+n+'</b>'+KINDS.map(function(x){return '<button type="button" data-k="'+x[0]+'" class="'+(k===x[0]?"on":"")+'" aria-pressed="'+(k===x[0])+'" aria-label="Station '+n+': '+KIND_LONG[x[0]]+'">'+x[1]+'</button>';}).join("")+'</div>';
    }
    q('[data-f="list"]').innerHTML=h||"<p>Type how many stations there are.</p>";
  }
  function paintAccess(){var b=q('[data-b="noaccess"]');b.classList.toggle("on",noAccess);b.setAttribute("aria-pressed",noAccess?"true":"false");q('[data-f="main"]').hidden=noAccess;}
  paintList();paintAccess();doc.body.appendChild(ov);
  return new Promise(function(done){
    function close(v){ov.remove();done(v);}
    ov.addEventListener("input",function(ev){
      if(ev.target.getAttribute("data-f")==="count"){count=Math.max(0,Math.min(MAX,Math.floor(+ev.target.value||0)));paintList();q('[data-f="err"]').textContent="";}
    });
    ov.addEventListener("click",async function(ev){
      var b=ev.target.closest("button");if(!b)return;
      var k=b.getAttribute("data-k"),act=b.getAttribute("data-b");
      if(k){var row=b.parentNode,n=+row.getAttribute("data-n");picks[n]=k;Array.prototype.forEach.call(row.querySelectorAll("button"),function(x){var on=x===b;x.classList.toggle("on",on);x.setAttribute("aria-pressed",on?"true":"false");});return;}
      if(act==="noaccess"){noAccess=!noAccess;q('[data-f="err"]').textContent="";paintAccess();return;}
      if(act==="cancel"){close(null);return;}
      if(act!=="save")return;
      if(!noAccess&&!count){q('[data-f="err"]').textContent="Type how many stations there are, or tap Couldn't get in.";return;}
      b.disabled=true;
      var stations=[],which=[],ticks=[];
      if(!noAccess){
        for(var i=1;i<=count;i++){var r=picks[i]||"ok";stations.push({n:i,r:r});if(r!=="ok")which.push(i+" "+r);}
        ticks=Array.prototype.slice.call(ov.querySelectorAll("input[type=checkbox]:checked")).map(function(c){return c.value;});
        var has=function(r){return stations.some(function(x){return x.r===r;});};
        if(has("replaced"))ticks.push("added");
        if(has("active"))ticks.push("baited_active");
        if(has("missed"))ticks.push("missed");
        // a check saved before station lines existed keeps its old ticks
        if(old&&old.result&&!was.length)["added","baited_active","missed","damaged"].forEach(function(t){if(had.indexOf(t)>=0&&ticks.indexOf(t)<0)ticks.push(t);});
      }
      var result=noAccess?"no_access":(stations.some(function(x){return x.r==="active";})||ticks.indexOf("live")>=0||ticks.indexOf("baited_active")>=0)?"active":"not_active";
      var td=today(),date=o.date&&o.date<td?o.date:td;
      var notes=q('[data-f="notes"]').value.trim()||null,words=which.join(", ")||null;
      try{
        var u=await o.sb.rpc("bait_save_check",{p_site:site.id,p_job:o.jobId||null,p_date:date,p_result:result,p_ticks:ticks,p_station_results:stations,p_which:words,p_notes:notes,p_mark_done:!!o.markDone});
        var out;
        if(u.error){
          if(!missing(u.error)||!old||!old.id)throw u.error;
          var f=await o.sb.from("bait_checks").update({result:result,ticks:ticks,which_stations:words,notes:notes,check_date:date,done_at:new Date().toISOString()}).eq("id",old.id).select("text_status").maybeSingle();
          if(f.error)throw f.error;
          if(!f.data)throw new Error("The check didn't save.");
          out={check_id:old.id,job_id:o.jobId||null,text_status:f.data.text_status,text_mode:mode};
        }else out=u.data||{};
        if(!+site.stations&&count&&!noAccess){try{await o.sb.from("bait_sites").update({stations:count}).eq("id",site.id).is("stations",null);}catch(e){}}
        var bait=stations.filter(function(x){return x.r==="replaced"||x.r==="active";}).length;
        out.result=result;out.bait=bait;
        out.msg=savedMsg(out.text_status,out.text_mode||mode)+(bait?" Fill in the Service record for the bait you put in.":"");
        close(out);
      }catch(e){q('[data-f="err"]').textContent=friendly(e);b.disabled=false;}
    });
  });
}
root.LPCBait={open:open,counts:counts,baitWords:baitWords,stationLine:stationLine,textMode:textMode,TICKS:TICKS,RES:RES,KIND_LONG:KIND_LONG};
})(typeof window!=="undefined"?window:this);
