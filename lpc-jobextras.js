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
root.LPCJob={isInspectionType:isInspectionType,types:types,fullName:fullName,askFor:askFor,recordsHref:recordsHref,captureHref:captureHref,quoteText:quoteText,
  boxName:boxName,boxOptions:boxOptions,getBoxes:getBoxes,setBoxes:setBoxes,saveNote:saveNote};
})(typeof window!=="undefined"?window:this);
