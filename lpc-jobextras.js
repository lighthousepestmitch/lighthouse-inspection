/* lpc-jobextras.js (Mitch, 2026-12-07). What a job card needs on My Day and the Week Book, matching the Job Calendar:
   the Service record and Start inspection report links, and the "needs a quote" words. Plain functions, no page, no network.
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
root.LPCJob={isInspectionType:isInspectionType,types:types,recordsHref:recordsHref,captureHref:captureHref,quoteText:quoteText};
})(typeof window!=="undefined"?window:this);
