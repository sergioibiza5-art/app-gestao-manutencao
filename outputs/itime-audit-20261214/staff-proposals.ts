import {loadEnvConfig} from "@next/env";
import {readFileSync,readdirSync,writeFileSync} from "node:fs";
import {join} from "node:path";
import * as XLSX from "xlsx";
import {getPrisma} from "@/lib/prisma";
import {parseAttendance} from "@/lib/attendance-import";
import {readIntervals,readWorkSchedules,bankBalance} from "@/lib/time-bank";

loadEnvConfig(process.cwd());
const root="C:/OneDrive/OneDrive - Oasipor - Medicalwear/9. Produção/4. RH/Ponto iTime",out="outputs/itime-audit-20261214";
const minutes=(s:string)=>{if(!/^\d\d:[0-5]\d$/.test(s))return null;const [h,m]=s.split(":").map(Number);return h*60+m;};
const clock=(m:number)=>`${String(Math.floor(m/60)).padStart(2,"0")}:${String(m%60).padStart(2,"0")}`;
const stamp=(v:unknown)=>{if(typeof v==="number"&&v>45000&&v<47000){const d=XLSX.SSF.parse_date_code(v);return d?`${d.y}-${String(d.m).padStart(2,"0")}-${String(d.d).padStart(2,"0")}`:null;}if(typeof v==="string"){const m=/^(\d\d)\/(\d\d)\/(2026)$/.exec(v);return m?`${m[3]}-${m[2]}-${m[1]}`:null;}return null;};
async function main(){
 const all: ReturnType<typeof parseAttendance> = [];
 for(const dir of readdirSync(root,{withFileTypes:true}).filter(d=>d.isDirectory()&&d.name!=="Obsoleto"))for(const file of readdirSync(join(root,dir.name)).filter(n=>/\.(htm|xlsx)$/.test(n)))all.push(...parseAttendance(readFileSync(join(root,dir.name,file)),file));
 const db=getPrisma();try{
  const people=await db.user.findMany({where:{attendanceCode:{in:[...new Set(all.map(r=>r.code))]},departmentId:{not:null}},select:{id:true,name:true,attendanceCode:true,department:{select:{name:true}},timeBankProfile:true},orderBy:{name:"asc"}});
  const days=await db.attendanceDay.findMany({where:{userId:{in:people.map(p=>p.id)},day:{gte:"2026-01-01",lte:"2026-11-30"}},orderBy:{day:"asc"}}),movements=await db.timeBankMovement.findMany({where:{userId:{in:people.map(p=>p.id)}},select:{userId:true,dayId:true,day:true,kind:true,minutes:true,reason:true}});
  const summaries=people.map(p=>{
   const rows=all.filter(r=>r.code===p.attendanceCode),months=[...new Set(rows.map(r=>r.day.slice(0,7)))].sort();
   const monthly=months.map(month=>{
    const lunch=month==="2026-01"?60:p.timeBankProfile?.lunchMinutes;
    const regular=rows.filter(r=>r.day.startsWith(month)&&r.kind==="NORMAL"&&r.intervals.length===2&&r.intervals.every(i=>minutes(i.start)!==null&&minutes(i.end)!==null)).filter(r=>{const gap=minutes(r.intervals[1].start)!-minutes(r.intervals[0].end)!;return gap>=0&&gap<=120&&minutes(r.intervals[0].end)!>=630&&minutes(r.intervals[0].end)!<=870;});
    const fits=[];
    if(lunch)for(let start=270;start<=660;start+=15){const end=start+480+lunch;let startHits=0,endHits=0,joint=0;for(const row of regular){const a=Math.abs(minutes(row.intervals[0].start)!-start)<=9,b=Math.abs(minutes(row.intervals[1].end)!-end)<=9;if(a)startHits++;if(b)endHits++;if(a&&b)joint++;}fits.push({start:clock(start),end:clock(end),startHits,endHits,joint,score:joint*4+startHits+endHits});}
    fits.sort((a,b)=>b.score-a.score);const best=fits[0],runner=fits[1];
    const supported=!!best&&regular.length>=3&&best.joint>=Math.max(3,regular.length*.35);
    return {month,samples:regular.length,lunch,best:best??null,runnerUp:runner??null,supported,confidence:supported&&best.joint/regular.length>=.65&&best.score>(runner?.score??0)?"forte":"a rever"};
   });
   const periods:{from:string;to:string;start:string|null;end:string|null;samples:number;joint:number;state:string}[]=[];
   for(const m of monthly){const start=m.supported?m.best!.start:null,end=m.supported?m.best!.end:null,last=periods.at(-1),to=new Date(Date.UTC(Number(m.month.slice(0,4)),Number(m.month.slice(5,7)),0)).toISOString().slice(0,10);if(last&&last.start===start&&last.end===end&&last.state===m.confidence){last.to=to;last.samples+=m.samples;last.joint+=m.best?.joint??0;}else periods.push({from:m.month+"-01",to,start,end,samples:m.samples,joint:m.best?.joint??0,state:m.confidence});}
   const own=days.filter(d=>d.userId===p.id),pending=own.filter(d=>d.status!=="APPROVED"),balances=bankBalance(p.timeBankProfile,movements.filter(m=>m.userId===p.id));
   return {id:p.id,name:p.name,code:p.attendanceCode,department:p.department?.name,sourceFrom:rows.map(r=>r.day).sort()[0],firstPunch:rows.filter(r=>r.intervals.length).map(r=>r.day).sort()[0]??null,lunch:p.timeBankProfile?.lunchMinutes??null,confirmedSchedules:readWorkSchedules(p.timeBankProfile?.workSchedules),proposal:periods,monthly,openingMinutes:p.timeBankProfile?.openingMinutes??null,openingThrough:p.timeBankProfile?.openingThrough??null,available:balances.available,sourceRows:rows.length,imported:own.length,pending:pending.length,pendingReasons:pending.map(d=>({day:d.day,kind:d.kind,status:d.status,notes:d.notes,raw:d.raw,intervals:d.intervals,approved:d.approvedMinutes,proposed:d.proposedMinutes,calculation:d.calculation})),weekdayRest:own.filter(d=>d.kind==="REST"&&![0,6].includes(new Date(d.day+"T12:00Z").getUTCDay())).map(d=>({day:d.day,raw:d.raw,intervals:d.intervals,approved:d.approvedMinutes}))};
  });
  const bookfile="C:/OneDrive/OneDrive - Oasipor - Medicalwear/9. Produção/4. RH/2. Horas extra/Horas extra-Compensação Produção 2026..xlsx",book=XLSX.read(readFileSync(bookfile),{type:"buffer"});
  const mapping:{[key:string]:string}={"Ana Maria":"1001","Ermelinda":"60","Eugénia ":"1005","Ezequiel":"67","Marta":"65","Susana":"1002","Mafalda":"50"};
  const declared: {code:string;name:string;sheet:string;cell:string;kind:string;day:string;minutes:number;window:string;storedKind:string|null;storedStatus:string|null;approved:number|null;proposed:number|null;storedIntervals:unknown}[]=[];
  for(const [sheet,code] of Object.entries(mapping)){
   const person=people.find(p=>p.attendanceCode===code);if(!person)continue;
   const grid=XLSX.utils.sheet_to_json<unknown[]>(book.Sheets[sheet],{header:1,defval:null});
   for(let r=2;r<grid.length;r++)for(const [dateCol,timeCol,hoursCol,kind] of [[0,1,2,"debit"],[4,5,6,"extra"]] as const){const row=grid[r],day=stamp(row[dateCol]),duration=row[hoursCol];if(!day||day<"2026-01-01"||day>"2026-11-30"||typeof duration!=="number")continue;const amount=Math.round(duration*1440);if(!amount)continue;const stored=days.find(d=>d.userId===person.id&&d.day===day);declared.push({code,name:person.name,sheet,cell:XLSX.utils.encode_cell({r,c:hoursCol}),kind,day,minutes:amount,window:String(row[timeCol]??""),storedKind:stored?.kind??null,storedStatus:stored?.status??null,approved:stored?.approvedMinutes??null,proposed:stored?.proposedMinutes??null,storedIntervals:stored?.intervals??null});}
  }
  const report={createdAt:new Date().toISOString(),readOnly:true,people:summaries,manualSource:bookfile,declared,summary:{people:people.length,imported:days.length,pending:days.filter(d=>d.status!=="APPROVED").length,missingOpenings:summaries.filter(p=>p.openingMinutes===null).map(p=>p.name),missingSchedules:summaries.filter(p=>!p.confirmedSchedules.length).map(p=>p.name)}};
  writeFileSync(join(out,"staff-reconciliation-proposals.json"),JSON.stringify(report,null,2));
  console.log(JSON.stringify({summary:report.summary,people:summaries.map(p=>({name:p.name,code:p.code,opening:p.openingMinutes,pending:p.pending,confirmed:p.confirmedSchedules.length>0,proposal:p.proposal})),declaredDebits:declared.filter(d=>d.kind==="debit")},null,2));
 }finally{await db.$disconnect();}
}
main().catch(e=>{console.error(e);process.exitCode=1;});
