/* lpc-hours.js (Mitch, 2026-12-03). The hours maths for Andrew's Hours page (hours.html), the Job Calendar and My Day. One copy, so they always agree.
   Plain functions, no page, no network. Data goes in as {sheets, off, hols}:
     sheets = rows of timesheets (staff_id, work_date, start_time, finish_time, break_min)
     off    = rows of time_off (staff_id, kind, date_from, date_to, start_time, end_time, status)
     hols   = rows of public_holidays (holiday_date, name)
   THE RULES (Mitch's answers, 2026-12-03):
     - A full week is 38 hours, a day is 7.6 hours. The week runs Monday to Sunday.
     - Hours worked = finish minus start minus the break he typed.
     - Holiday, sick, rain and NSW public holidays are paid: they count as hours worked (7.6 for a whole weekday, or the hours picked for part of a day).
     - A time in lieu day counts nothing, so that week comes up short and the shortfall comes out of his bank.
     - "Other" (unpaid) counts nothing but also takes that time off the 38, so it never touches the bank.
     - Time in lieu (the bank) is a DAILY running total from BANK_START to today (Mitch, 2026-12-07: "update daily"). Each filled day adds hours counted
       minus 7.6 on a weekday (less any unpaid time), or all the hours on a weekend. A day with nothing in it counts neither way until it is filled in
       (a day off has to go in as time off).
     - Full days off are added up by reason (daysOff). Part days are not days off: they come out of time in lieu unless another reason is picked
       (Mitch, 2026-12-08).
     - Only APPROVED time off counts. A request that is still waiting is shown but counts nothing.
     - Annual leave (Mitch, 2026-12-10: "his standard 4 weeks off per year ... if it's his days off add it all up"): 4 weeks a year (152 hours),
       built up day by day from the start date on his staff row (60_staff_start_date.sql), the way Fair Work's NES works. Every approved
       annual leave day (kind "holiday") comes off it: whole weekdays 7.6 hours (not public holidays), part days the hours picked.
       It can go below zero: that is leave taken in advance (fine if Mitch and Andrew agree, best in writing). No start date = no count.
     - Time in lieu can go below zero too: hours owed back to the business.
   Change the numbers here and every page follows. */
(function(root){
"use strict";
var WEEK_H=38,DAY_H=7.6;
var BANK_START="2026-11-30";      // the Monday Andrew started filling in his hours (Mitch, 2026-12-07)
var LEAVE_YEAR_H=WEEK_H*4;      // 4 weeks of annual leave a year = 152 hours, built up day by day from the start date
var KINDS={holiday:{label:"Holiday pay",pick:"Annual leave (holiday pay)",paid:true},lieu:{label:"Time in lieu",paid:false,bank:true},sick:{label:"Sick",paid:true},rain:{label:"Rain",paid:true},other:{label:"No pay",pick:"No pay (doesn't use holidays)",paid:false,unpaid:true}};
var KIND_ORDER=["holiday","lieu","sick","rain","other"];

function pad(n){return (n<10?"0":"")+n;}
function ymd(d){return d.getFullYear()+"-"+pad(d.getMonth()+1)+"-"+pad(d.getDate());}
function parseYmd(s){var p=String(s).slice(0,10).split("-");return new Date(+p[0],+p[1]-1,+p[2],12,0,0);}
function addDays(s,n){var d=parseYmd(s);d.setDate(d.getDate()+n);return ymd(d);}
function mondayOf(s){var d=parseYmd(s);d.setDate(d.getDate()-((d.getDay()+6)%7));return ymd(d);}
function isWeekday(s){var w=parseYmd(s).getDay();return w>=1&&w<=5;}
function tm(s){if(s==null||s==="")return null;var m=/^(\d{1,2}):(\d{2})/.exec(String(s));return m?(+m[1])*60+(+m[2]):null;}
function round2(x){return Math.round(x*100)/100;}

// hours worked on one timesheet row (null until both a start and a finish are in)
function workedHours(r){
  if(!r)return null;var a=tm(r.start_time),b=tm(r.finish_time);
  if(a==null||b==null||b<=a)return null;
  return Math.max(0,(b-a-(+r.break_min||0))/60);
}
function sheetFor(data,staffId,date){
  var rows=(data.sheets||[]);
  for(var i=0;i<rows.length;i++)if(rows[i].staff_id===staffId&&String(rows[i].work_date).slice(0,10)===date)return rows[i];
  return null;
}
function holidayOn(data,date){
  var rows=(data.hols||[]);
  for(var i=0;i<rows.length;i++)if(String(rows[i].holiday_date).slice(0,10)===date)return rows[i];
  return null;
}
// the time off rows that cover a date for one person (any status)
function offOn(data,staffId,date){
  var out=[];(data.off||[]).forEach(function(o){
    if(o.staff_id!==staffId)return;
    if(date>=String(o.date_from).slice(0,10)&&date<=String(o.date_to).slice(0,10))out.push(o);
  });
  return out;
}
// the hours one time off row is worth on one date (a whole day is DAY_H, part of a day is the time picked)
function offHours(o){
  var a=tm(o.start_time),b=tm(o.end_time);
  if(a!=null&&b!=null&&b>a)return (b-a)/60;
  return DAY_H;
}

// One day for one person: what was worked, what counts as paid leave, what is unpaid, what comes out of the bank, and what needs doing.
function daySummary(data,staffId,date,todayStr){
  var sh=sheetFor(data,staffId,date),worked=workedHours(sh),ph=holidayOn(data,date),wk=isWeekday(date);
  var paid=0,unpaid=0,lieu=0,pending=[],approved=[];
  if(ph&&wk)paid+=DAY_H;
  offOn(data,staffId,date).forEach(function(o){
    if(!wk&&offHours(o)===DAY_H&&!o.start_time)return;      // a whole-day request spanning a weekend does not count the Saturday or Sunday
    if(o.status==="requested"){pending.push(o);return;}
    if(o.status!=="approved")return;
    approved.push(o);
    var k=KINDS[o.kind]||KINDS.other,h=offHours(o);
    if(ph&&wk&&!o.start_time)return;      // already counted as a public holiday: no double credit
    if(k.paid)paid+=h;else if(k.unpaid)unpaid+=h;else lieu+=h;
  });
  var credited=(worked||0)+paid,fullLeave=(ph&&wk)||approved.some(function(o){return !o.start_time;});
  var past=todayStr?date<todayStr:false;
  return {date:date,weekday:wk,sheet:sh,worked:worked,paid:round2(paid),unpaid:round2(unpaid),lieu:round2(lieu),credited:round2(credited),
    holiday:ph,approved:approved,pending:pending,fullLeave:fullLeave,
    missing:wk&&past&&date>=BANK_START&&!fullLeave&&worked==null&&!(sh&&(sh.start_time||sh.finish_time)),      // a past weekday with no hours and no leave
    open:!!(sh&&sh.start_time&&!sh.finish_time)};      // started, no finish yet
}

// One Monday to Sunday week for one person
function weekSummary(data,staffId,monday,todayStr){
  var days=[],worked=0,paid=0,unpaid=0,lieu=0;
  for(var i=0;i<7;i++){
    var d=daySummary(data,staffId,addDays(monday,i),todayStr);days.push(d);
    worked+=d.worked||0;paid+=d.paid;unpaid+=d.unpaid;lieu+=d.lieu;
  }
  var total=round2(worked+paid),target=round2(Math.max(0,WEEK_H-unpaid));
  return {monday:monday,days:days,worked:round2(worked),paid:round2(paid),unpaid:round2(unpaid),lieu:round2(lieu),total:total,target:target,change:round2(total-target),
    finished:todayStr?addDays(monday,6)<todayStr:false};
}

// Time in lieu: day by day from BANK_START up to today. A day counts once it has a start and a finish, or is a whole day of approved leave or a public holiday.
// missing = past weekdays that don't count yet.
function bank(data,staffId,todayStr,startFrom){
  var sum=0,days=0,missing=[];
  for(var d=startFrom||BANK_START;d<=todayStr;d=addDays(d,1)){
    var s=daySummary(data,staffId,d,todayStr);
    if(s.worked!=null||s.fullLeave){sum+=(s.worked||0)+s.paid-(s.weekday?Math.max(0,DAY_H-s.unpaid):0);days++;}
    else if(s.weekday&&d<todayStr)missing.push(d);
  }
  return {hours:round2(sum),days:days,missing:missing};
}

// Full days off, added up (Mitch, 2026-12-08): approved whole-day time off on weekdays, by reason. Public holidays aren't counted, part days aren't days off.
// days and by = up to and including today, ahead = approved days still to come.
function daysOff(data,staffId,todayStr){
  var seen={},by={},done=0,ahead=0;
  (data.off||[]).forEach(function(o){
    if(o.staff_id!==staffId||o.status!=="approved"||o.start_time)return;
    for(var d=String(o.date_from).slice(0,10),end=String(o.date_to).slice(0,10);d<=end;d=addDays(d,1)){
      if(!isWeekday(d)||holidayOn(data,d)||seen[d])continue;
      seen[d]=1;
      if(d>todayStr){ahead++;continue;}
      var k=KINDS[o.kind]?o.kind:"other";done++;by[k]=(by[k]||0)+1;
    }
  });
  return {days:done,by:by,ahead:ahead};
}

// The days one time off row covers, with the hours each takes: whole days on weekdays that aren't public holidays (DAY_H), part days the hours picked.
// (The same days daySummary counts.)
function offDays(data,o){
  var out=[],f=String(o.date_from).slice(0,10),t=String(o.date_to).slice(0,10),part=tm(o.start_time)!=null&&tm(o.end_time)!=null;
  for(var d=f;d<=t;d=addDays(d,1)){
    if(!part&&(!isWeekday(d)||holidayOn(data,d)))continue;
    out.push({date:d,h:part?offHours(o):DAY_H});
  }
  return out;
}
function offTotal(data,o){var h=0;offDays(data,o).forEach(function(x){h+=x.h;});return round2(h);}
// annual leave hours built up from the start date to a date
function leaveBuilt(start,date){var n=Math.round((parseYmd(date)-parseYmd(start))/86400000);return Math.max(0,n)*LEAVE_YEAR_H/365;}

// Annual leave for one person (hours). null when there is no start date.
// built and taken = up to today, left = built minus taken, ahead = approved and still to come, waiting = requests not OK'd yet,
// end = what is left once everything booked has been taken (on endDate, the last booked day, or today), neg when that is below zero.
function annualLeave(data,staffId,startDate,todayStr){
  if(!startDate)return null;
  var start=String(startDate).slice(0,10),taken=0,ahead=0,waiting=0,last=null;
  (data.off||[]).forEach(function(o){
    if(o.staff_id!==staffId||o.kind!=="holiday"||(o.status!=="approved"&&o.status!=="requested"))return;
    offDays(data,o).forEach(function(x){
      if(x.date<start)return;
      if(o.status==="requested"){waiting+=x.h;return;}
      if(x.date<=todayStr)taken+=x.h;else{ahead+=x.h;if(!last||x.date>last)last=x.date;}
    });
  });
  var built=leaveBuilt(start,todayStr),endDate=last||todayStr,end=leaveBuilt(start,endDate)-taken-ahead;
  return {start:start,built:round2(built),taken:round2(taken),left:round2(built-taken),ahead:round2(ahead),waiting:round2(waiting),
    endDate:endDate,end:round2(end),neg:end<-0.001};
}

// approved time in lieu still to come (not in the bank yet), leaving one row out
function lieuAhead(data,staffId,todayStr,skip){
  var h=0;(data.off||[]).forEach(function(o){
    if(o===skip||(skip&&skip.id&&o.id===skip.id)||o.staff_id!==staffId||o.kind!=="lieu"||o.status!=="approved")return;
    offDays(data,o).forEach(function(x){if(x.date>todayStr)h+=x.h;});
  });
  return round2(h);
}

// What one time off row (being booked, or waiting for an OK) does to annual leave or time in lieu, in words. {text, neg}
function offEffect(data,staffId,startDate,o,todayStr){
  var others=(data.off||[]).filter(function(x){return x!==o&&!(o.id&&x.id===o.id);}),used=offTotal(data,o);
  if(o.kind==="holiday"){
    if(!startDate)return {text:"",neg:false};
    var row={};for(var k in o)row[k]=o[k];row.status="approved";
    var now=annualLeave({sheets:data.sheets,off:others,hols:data.hols},staffId,startDate,todayStr),
        after=annualLeave({sheets:data.sheets,off:others.concat([row]),hols:data.hols},staffId,startDate,todayStr);
    return {neg:after.neg,text:"Annual leave left now: "+fmtDays(now.left)+". This uses "+fmtDays(used)+". After it"+(after.endDate>todayStr?" (by "+niceD(after.endDate)+")":"")+
      ": "+fmtDays(after.end)+(after.neg?", taken in advance":"")+"."};
  }
  if(o.kind==="lieu"){
    var b=bank(data,staffId,todayStr).hours,ah=lieuAhead(data,staffId,todayStr,o),end=round2(b-ah-used);
    return {neg:end<-0.001,text:"Time in lieu now: "+fmtSigned(b)+". This uses about "+fmtH(used)+". After it"+(ah>0.001?" and the "+fmtH(ah)+" already booked":"")+": "+fmtSigned(end)+
      (end<-0.001?", owed back to the business":"")+"."};
  }
  if(o.kind==="other")return {neg:false,text:"Unpaid. Doesn't touch annual leave or time in lieu."};
  return {neg:false,text:"Paid, like a normal day. Doesn't touch annual leave or time in lieu."};
}

// What to draw over a person's lane on one day: whole-day or timed blocks, for approved and waiting time off and for public holidays.
// {allDay, s, e (minutes, when part of a day), label, status: "approved"|"requested"|"holiday", id}
function leaveBlocks(data,staffId,date){
  var out=[],ph=holidayOn(data,date);
  if(ph&&isWeekday(date))out.push({allDay:true,label:"Public holiday: "+ph.name,status:"holiday",id:"ph-"+date});
  offOn(data,staffId,date).forEach(function(o){
    if(o.status==="declined")return;
    var k=KINDS[o.kind]||KINDS.other,a=tm(o.start_time),b=tm(o.end_time),part=a!=null&&b!=null;
    if(!part&&!isWeekday(date))return;
    if(!part&&ph)return;      // the public holiday block is already there
    out.push({allDay:!part,s:part?a:null,e:part?b:null,label:(o.status==="requested"?"Requested: ":"")+k.label,status:o.status,id:o.id,kind:o.kind});
  });
  return out;
}

// display
function fmtH(h){
  if(h==null||isNaN(h))return "";
  var neg=h<0,m=Math.round(Math.abs(h)*60),hh=Math.floor(m/60),mm=m%60;
  return (neg?"-":"")+hh+"h"+(mm?" "+mm+"m":"");
}
function fmtDays(h){      // hours as days of 7.6 hours, to one decimal place: "3.1 days", "1 day", "-2.6 days"
  if(h==null||isNaN(h))return "";
  var d=Math.round(h/DAY_H*10)/10,a=Math.abs(d);if(a<0.05)return "0 days";
  return (d<0?"-":"")+(a%1?a.toFixed(1):String(a))+(a===1?" day":" days");
}
function niceD(s){var d=parseYmd(s);return ["Sun","Mon","Tue","Wed","Thu","Fri","Sat"][d.getDay()]+" "+d.getDate()+" "+["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"][d.getMonth()];}
function fmtSigned(h){var s=fmtH(Math.abs(h));return h>0.0001?"+"+s:h<-0.0001?"-"+s:"0h";}

root.LPCHours={WEEK_H:WEEK_H,DAY_H:DAY_H,BANK_START:BANK_START,KINDS:KINDS,KIND_ORDER:KIND_ORDER,
  ymd:ymd,parseYmd:parseYmd,addDays:addDays,mondayOf:mondayOf,isWeekday:isWeekday,tm:tm,
  workedHours:workedHours,sheetFor:sheetFor,holidayOn:holidayOn,offOn:offOn,offHours:offHours,
  daySummary:daySummary,weekSummary:weekSummary,bank:bank,daysOff:daysOff,leaveBlocks:leaveBlocks,fmtH:fmtH,fmtSigned:fmtSigned,
  LEAVE_YEAR_H:LEAVE_YEAR_H,offDays:offDays,offTotal:offTotal,annualLeave:annualLeave,lieuAhead:lieuAhead,offEffect:offEffect,fmtDays:fmtDays,niceD:niceD};
})(typeof window!=="undefined"?window:this);
