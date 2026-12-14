import { loadEnvConfig } from "@next/env";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, basename } from "node:path";
import { getPrisma } from "@/lib/prisma";
import { parseAttendance, type ImportedDay } from "@/lib/attendance-import";
import { assessBankDay, calculateBankDay, readIntervals, readWorkSchedules, workScheduleForDate, bankBalance, type BankDayInput } from "@/lib/time-bank";

loadEnvConfig(process.cwd());
const root = "C:/OneDrive/OneDrive - Oasipor - Medicalwear/9. Produção/4. RH/Ponto iTime";
const out = "outputs/itime-audit-20261214";
const clock = (s: string) => { if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(s)) throw Error("Picagem incompleta"); const [h,m] = s.split(":").map(Number); return h*60+m; };
const hhmm = (m: number) => `${String(Math.floor(m/60)).padStart(2,"0")}:${String(m%60).padStart(2,"0")}`;
const median = (a: number[]) => a.length ? [...a].sort((a,b)=>a-b)[Math.floor(a.length/2)] : null;
const groupCounts = (items: string[]) => Object.fromEntries([...new Set(items)].sort().map(k=>[k,items.filter(x=>x===k).length]));
function independent(i: BankDayInput) {
  const intervals = i.intervals.filter(x=>x.start || x.end).map(x=>({start:clock(x.start),end:clock(x.end),returned:x.returned}));
  if (intervals.some((x,n)=>x.end<=x.start || n>0 && x.start<intervals[n-1].end)) throw Error("Ordem das picagens inválida");
  const total = intervals.reduce((n,x)=>n+x.end-x.start,0), returns = intervals.filter(x=>x.returned).reduce((n,x)=>n+x.end-x.start,0);
  if ([0,6].includes(new Date(i.day+"T12:00Z").getUTCDay()) || ["REST","HOLIDAY"].includes(i.kind)) return { worked:total,effective:total,credit:total,debit:0,delta:total };
  const normal=intervals.filter(x=>!x.returned), justified=i.kind==="EXEMPT" ? i.justifiedMinutes ?? 480 : 0;
  if (!normal.length && (i.kind==="NORMAL" || i.kind==="EXEMPT" && justified<480)) throw Error("Sem picagens normais");
  if (normal.length && i.scheduleStart && i.scheduleEnd) {
    const plannedStart=clock(i.scheduleStart),plannedEnd=clock(i.scheduleEnd),first=normal[0],last=normal.at(-1)!;
    if (Math.abs(first.start-plannedStart)<=9 && first.end>plannedStart) first.start=plannedStart;
    if (Math.abs(last.end-plannedEnd)<=9 && last.start<plannedEnd) last.end=plannedEnd;
  }
  let deduction=0;
  if (normal.length && !i.morningOnly) {
    if (![30,60].includes(i.lunchMinutes??-1)) throw Error("Pausa não definida");
    let gap=0;
    if (normal.length>1) {
      if (i.lunchAfter===null || i.lunchAfter<0 || i.lunchAfter>=normal.length-1) throw Error("Pausa ambígua");
      gap=normal[i.lunchAfter+1].start-normal[i.lunchAfter].end;
    }
    deduction=Math.max(0,i.lunchMinutes!-gap);
  }
  const effectiveNormal=Math.max(0,normal.reduce((n,x)=>n+x.end-x.start,0)-deduction);
  const surplus=Math.max(0,effectiveNormal-480),credit=(surplus>=10?surplus:0)+returns,debit=Math.max(0,480-effectiveNormal-justified);
  return {worked:total,effective:effectiveNormal+returns,credit,debit,delta:credit-debit};
}
async function main() {
  const sources: {file:string; rows:ImportedDay[]}[] = [];
  for (const dir of readdirSync(root,{withFileTypes:true}).filter(d=>d.isDirectory() && d.name!=="Obsoleto")) {
    for (const file of readdirSync(join(root,dir.name)).filter(n=>/\.(htm|xlsx)$/i.test(n))) sources.push({file:join(root,dir.name,file),rows:parseAttendance(readFileSync(join(root,dir.name,file)),file)});
  }
  const all=sources.flatMap(s=>s.rows.map(r=>({...r,file:s.file}))), codes=[...new Set(all.map(r=>r.code))];
  writeFileSync(join(out,"source-punches.json"),JSON.stringify(all.map(r=>({code:r.code,day:r.day,punches:r.raw.punches}))));
  const db=getPrisma();
  try {
    const snapshot=await db.$transaction(async tx=>{
      await tx.$executeRawUnsafe("SET TRANSACTION READ ONLY");
      const people=await tx.user.findMany({where:{attendanceCode:{in:codes},departmentId:{not:null}},select:{id:true,name:true,active:true,attendanceCode:true,department:{select:{name:true}},timeBankProfile:true}});
      const ids=people.map(p=>p.id);
      const days=await tx.attendanceDay.findMany({where:{userId:{in:ids},day:{gte:"2026-01-01",lte:"2026-11-30"}},orderBy:[{userId:"asc"},{day:"asc"}]});
      const movements=await tx.timeBankMovement.findMany({where:{userId:{in:ids}},select:{userId:true,dayId:true,day:true,kind:true,minutes:true}});
      const reviews=await tx.timeBankEvent.findMany({where:{userId:{in:ids},action:"Dia revisto"},select:{dayId:true}});
      return {people,days,movements,reviews};
    },{isolationLevel:"RepeatableRead",timeout:30000});
    const byCode=new Map(snapshot.people.map(p=>[p.attendanceCode,p])), byKey=new Map(snapshot.days.map(d=>[d.userId+":"+d.day,d]));
    const reviewIds=new Set(snapshot.reviews.map(e=>e.dayId)), eligible=all.filter(r=>byCode.has(r.code));
    const duplicateKeys=groupCounts(all.map(r=>r.code+":"+r.day)), duplicates=Object.entries(duplicateKeys).filter(([,n])=>n>1);
    const matches: typeof all=[], missing:{name:string;code:string;day:string;file:string}[]=[], sourceDifferences=[], reviewedIntervals=[], engineDifferences=[], proposedDrift=[], approvedDrift=[], ledgerDrift=[], scheduleMissing=[], scheduleStale=[], lunchMissing=[], lunchMismatch=[], ambiguousLunch=[], returnCandidates=[], morningCandidates=[];
    const calculationErrors: Record<string,number>={};
    for (const src of eligible) {
      const p=byCode.get(src.code)!,row=byKey.get(p.id+":"+src.day);
      if(!row){missing.push({name:p.name,code:src.code,day:src.day,file:src.file});continue;}
      matches.push(src);
      const raw=row.raw as {punches?:string[];observation?:string};
      if(JSON.stringify(raw.punches)!==JSON.stringify(src.raw.punches)) sourceDifferences.push({name:p.name,day:src.day,file:src.file,source:src.raw.punches,stored:raw.punches,reviewed:reviewIds.has(row.id)});
      if(JSON.stringify(readIntervals(row.intervals))!==JSON.stringify(src.intervals)) reviewedIntervals.push({name:p.name,day:src.day,reviewed:reviewIds.has(row.id),source:src.intervals,stored:row.intervals});
    }
    for(const row of snapshot.days) {
      const p=snapshot.people.find(p=>p.id===row.userId)!,intervals=readIntervals(row.intervals),normal=intervals.filter(i=>!i.returned);
      const input={...row,intervals};
      let calc:ReturnType<typeof calculateBankDay>;
      try {calc=calculateBankDay(input);const control=independent(input);for(const field of ["worked","effective","credit","debit","delta"] as const) if(calc[field]!==control[field]) engineDifferences.push({name:p.name,day:row.day,field,app:calc[field],control:control[field]});}
      catch(e){const error=(e as Error).message;calculationErrors[error]=(calculationErrors[error]??0)+1;continue;}
      if(row.proposedMinutes!==calc.delta) proposedDrift.push({name:p.name,day:row.day,status:row.status,stored:row.proposedMinutes,computed:calc.delta});
      if(row.status==="APPROVED" && row.approvedMinutes!==calc.delta) approvedDrift.push({name:p.name,day:row.day,approved:row.approvedMinutes,computed:calc.delta});
      const posted=snapshot.movements.filter(m=>m.dayId===row.id && m.kind==="DAY").reduce((n,m)=>n+m.minutes,0);
      if(posted!==row.approvedMinutes)ledgerDrift.push({name:p.name,day:row.day,approved:row.approvedMinutes,posted});
      const weekday=![0,6].includes(new Date(row.day+"T12:00Z").getUTCDay()) && !["REST","HOLIDAY"].includes(row.kind);
      const schedule=workScheduleForDate(readWorkSchedules(p.timeBankProfile?.workSchedules),row.day);
      if(weekday && normal.length && !schedule && !row.scheduleOverride) scheduleMissing.push({name:p.name,day:row.day});
      if(weekday && normal.length && schedule && !row.scheduleOverride && (row.scheduleStart!==schedule.start || row.scheduleEnd!==schedule.end)) {
        const newCalc=assessBankDay({...input,scheduleStart:schedule.start,scheduleEnd:schedule.end});
        scheduleStale.push({name:p.name,day:row.day,status:row.status,stored:row.approvedMinutes,proposed:newCalc.proposedMinutes,difference:newCalc.proposedMinutes==null?null:newCalc.proposedMinutes-row.approvedMinutes});
      }
      const expectedLunch=row.day<="2026-01-31" ? 60 : p.timeBankProfile?.lunchMinutes;
      if(weekday && normal.length && !row.morningOnly && row.lunchMinutes!==expectedLunch)lunchMismatch.push({name:p.name,day:row.day,stored:row.lunchMinutes,profile:expectedLunch,status:row.status});
      if(weekday && normal.length>2 && row.lunchAfter!==null) {
        const gaps=normal.slice(0,-1).map((x,n)=>({index:n,from:x.end,to:normal[n+1].start,minutes:clock(normal[n+1].start)-clock(x.end)}));
        const midday=gaps.filter(g=>clock(g.from)>=690 && clock(g.from)<=870 && clock(g.to)<=930);
        if(midday.length===1 && midday[0].index!==row.lunchAfter) {
          const alt=calculateBankDay({...input,lunchAfter:midday[0].index});
          ambiguousLunch.push({name:p.name,day:row.day,status:row.status,selected:row.lunchAfter,candidate:midday[0].index,gaps,current:calc.delta,candidateDelta:alt.delta,reviewed:reviewIds.has(row.id)});
        }
      }
      if(weekday && normal.length>2 && !intervals.some(i=>i.returned)) {
        for(let i=1;i<normal.length;i++) if(clock(normal[i].start)-clock(normal[i-1].end)>=60 && clock(normal[i].start)>=1020) returnCandidates.push({name:p.name,day:row.day,status:row.status,intervals});
      }
      if(weekday && normal.length===1 && clock(normal[0].end)<=840 && !row.morningOnly)morningCandidates.push({name:p.name,day:row.day,kind:row.kind,status:row.status,intervals});
    }
    for(const row of snapshot.days){const p=snapshot.people.find(p=>p.id===row.userId)!;if(row.status==="NEEDS_CONFIG")lunchMissing.push({name:p.name,day:row.day});}
    const ana=all.filter(r=>r.code==="1001");
    const anaMonths=[...new Set(ana.map(r=>r.day.slice(0,7)))].sort().map(month=>{
      const rows=ana.filter(r=>r.day.startsWith(month)&&r.kind==="NORMAL"&&r.intervals.length===2&&r.intervals.every(i=>/^\d\d:\d\d$/.test(i.start)&&/^\d\d:\d\d$/.test(i.end)));
      const regular=rows.filter(r=>clock(r.intervals[0].start)>=420&&clock(r.intervals[0].start)<=600&&clock(r.intervals[1].end)>=990&&clock(r.intervals[1].end)<=1110);
      const starts=regular.map(r=>clock(r.intervals[0].start)),ends=regular.map(r=>clock(r.intervals[1].end)),gaps=regular.map(r=>clock(r.intervals[1].start)-clock(r.intervals[0].end));
      const rounded=(a:number[])=>groupCounts(a.map(m=>hhmm(Math.round(m/30)*30)));
      return {month,days:rows.length,regularDays:regular.length,medianStart:median(starts)==null?null:hhmm(median(starts)!),medianEnd:median(ends)==null?null:hhmm(median(ends)!),medianLunch:median(gaps),halfHourStartClusters:rounded(starts),halfHourEndClusters:rounded(ends),examples:regular.slice(0,2).map(r=>({day:r.day,punches:r.raw.punches,effective:r.raw.effective}))};
    });
    const report={timestamp:new Date().toISOString(),readOnly:true,root,files:sources.map(s=>({path:s.file,rows:s.rows.length,codes:new Set(s.rows.map(r=>r.code)).size,from:s.rows.map(r=>r.day).sort()[0],to:s.rows.map(r=>r.day).sort().at(-1)})),counts:{sourceRows:all.length,sourceCodes:codes.length,mappedPeople:snapshot.people.length,mappedSourceRows:eligible.length,matched:matches.length,missing:missing.length,ignoredRows:all.length-eligible.length,storedDays:snapshot.days.length},months:[...new Set(all.map(r=>r.day.slice(0,7)))].sort().map(month=>({month,source:all.filter(r=>r.day.startsWith(month)).length,mapped:eligible.filter(r=>r.day.startsWith(month)).length,matched:matches.filter(r=>r.day.startsWith(month)).length,missing:missing.filter(r=>r.day.startsWith(month)).length})),people:snapshot.people.map(p=>({name:p.name,code:p.attendanceCode,active:p.active,department:p.department?.name,lunch:p.timeBankProfile?.lunchMinutes??null,schedules:readWorkSchedules(p.timeBankProfile?.workSchedules),days:snapshot.days.filter(d=>d.userId===p.id).length,statuses:groupCounts(snapshot.days.filter(d=>d.userId===p.id).map(d=>d.status)),available:bankBalance(p.timeBankProfile,snapshot.movements.filter(m=>m.userId===p.id)).available})),ignoredCodes:codes.filter(c=>!byCode.has(c)),duplicates,sourceDifferences,reviewedIntervals,engineDifferences,proposedDrift,approvedDrift,ledgerDrift,calculationErrors,scheduleMissing:groupCounts(scheduleMissing.map(r=>r.name)),scheduleStale,lunchMissing:groupCounts(lunchMissing.map(r=>r.name)),lunchMismatch,ambiguousLunch,returnCandidates,morningCandidates,anaMonths};
    writeFileSync(join(out,"audit.json"),JSON.stringify(report,null,2));
    console.log(JSON.stringify({...report,files:report.files.map(f=>({...f,path:basename(f.path)})),scheduleStale:{count:scheduleStale.length,changed:scheduleStale.filter(r=>r.difference!==0&&r.difference!==null).length,impact:scheduleStale.reduce((n,r)=>n+(r.difference??0),0)},missing:missing.slice(0,5),sourceDifferences:sourceDifferences.slice(0,5),reviewedIntervals:reviewedIntervals.slice(0,5),ambiguousLunch:ambiguousLunch.slice(0,8),returnCandidates:returnCandidates.slice(0,8),morningCandidates:{count:morningCandidates.length,sample:morningCandidates.slice(0,5)}},null,2));
  }finally{await db.$disconnect();}
}
main().catch(e=>{console.error(e);process.exitCode=1;});
