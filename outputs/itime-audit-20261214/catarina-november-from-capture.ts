import {loadEnvConfig} from "@next/env";
import assert from "node:assert/strict";
import {readFileSync,writeFileSync,existsSync} from "node:fs";
import {createHash} from "node:crypto";
import {getPrisma} from "@/lib/prisma";
import {bankManageScope,configureBankSchedule,reviewBankDay} from "@/lib/time-bank-service";
import {calculateBankDay,readIntervals,readWorkSchedules,bankBalance} from "@/lib/time-bank";

loadEnvConfig(process.cwd());
const out="outputs/itime-audit-20261214",batch="catarina1030-november-capture-20261215";
const source="C:/Users/OAS-MA~1/AppData/Local/Temp/codex-clipboard-6d226edf-b079-4606-9656-78d5aa8a73b1.png";
const sha=createHash("sha256").update(readFileSync(source)).digest("hex");
const punches:Record<string,[string,string,string,string]>={
 "03":["08:30","12:00","12:30","17:00"],
 "04":["08:23","12:00","12:27","17:01"],
 "06":["08:19","12:00","12:23","17:00"],
 "09":["08:23","12:00","12:49","17:36"],
 "10":["08:30","12:01","12:27","17:01"],
 "12":["08:23","11:59","12:23","17:00"],
 "13":["08:25","12:01","12:26","17:01"],
 "16":["08:24","12:00","12:25","17:00"],
 "17":["08:23","12:01","12:27","17:00"],
 "18":["08:24","12:01","12:25","17:00"],
 "19":["08:21","12:00","12:25","17:00"],
 "20":["08:23","12:01","12:27","17:00"],
 "23":["08:25","12:00","12:27","17:01"],
 "24":["08:27","12:00","12:26","17:00"],
 "25":["08:22","12:00","12:26","17:01"],
 "26":["08:24","12:00","12:25","17:01"],
 "27":["07:53","12:02","12:27","17:01"],
 "30":["08:22","12:01","12:26","16:30"],
};
assert.equal(Object.keys(punches).length,18);
const specs=Array.from({length:30},(_,i)=>String(i+1).padStart(2,"0")).filter(d=>d!=="02").map(d=>{
 const day=`2026-11-${d}`,p=punches[d],weekend=[0,6].includes(new Date(day+"T12:00Z").getUTCDay());
 assert(p||weekend||d==="05"||d==="11");
 const intervals=p?[{start:p[0],end:p[1],returned:false},{start:p[2],end:p[3],returned:false}]:[];
 const kind=p?"NORMAL":d==="05"?"EXEMPT":d==="11"?"HOLIDAY":"REST";
 const note=p?`Picagens completadas conforme captura fornecida pelo administrador: ${p.join(" / ")}.`:d==="05"?"Captura indica 08:00 na coluna FALTAS JUST.; ausência justificada de dia completo.":d==="11"?"Captura identifica Feriado nas observações.":"Fim de semana sem picagens; descanso conforme regra existente.";
 const calc=calculateBankDay({day,kind,intervals,morningOnly:false,justifiedMinutes:kind==="EXEMPT"?480:null,lunchMinutes:30,lunchAfter:p?0:null,scheduleStart:"08:30",scheduleEnd:"17:00"});
 if(p&&d!=="09"&&d!=="30")assert.equal(calc.delta,0,day);
 return {day,kind,intervals,justifiedMinutes:kind==="EXEMPT"?480:null,lunchAfter:p?0:null,note,proposed:calc.delta};
});
assert.equal(specs.find(s=>s.day==="2026-11-09")!.proposed,17);
assert.equal(specs.find(s=>s.day==="2026-11-30")!.proposed,-30);
const json=(v:unknown)=>JSON.parse(JSON.stringify(v));
async function main(){const db=getPrisma();try{
 const actor=await db.user.findFirstOrThrow({where:{id:"cmq0q7etd0000usv3c8qps25y",role:"ADMIN",active:true,productionCoordinator:false},select:{id:true,name:true,role:true,productionCoordinator:true}});
 const person=await db.user.findFirstOrThrow({where:{attendanceCode:"1030",name:"Catarina Moreira",...bankManageScope(actor)},select:{id:true,name:true,attendanceCode:true,departmentId:true,timeBankProfile:true}});assert(person.timeBankProfile);assert.equal(person.timeBankProfile.lunchMinutes,30);
 const existingMarker=await db.timeBankEvent.findFirst({where:{userId:person.id,action:"Novembro corrigido conforme captura fornecida",reason:{contains:batch}}});
 if(existingMarker){console.log(JSON.stringify({mode:"already-applied",result:existingMarker.after},null,2));return;}
 const beforeDays=await db.attendanceDay.findMany({where:{userId:person.id},orderBy:{id:"asc"}}),beforeMoves=await db.timeBankMovement.findMany({where:{userId:person.id},orderBy:{id:"asc"}});
 const schedules=readWorkSchedules(person.timeBankProfile.workSchedules);
 assert(!schedules.some(s=>s.from==="2026-11-01"&&(s.start!=="08:30"||s.end!=="17:00")),"Há um horário diferente definido para novembro");
 assert.equal(beforeDays.filter(d=>d.day>="2026-11-01"&&d.day<="2026-11-30").length,30);
 for(const s of specs){const row=beforeDays.find(d=>d.day===s.day);assert(row);if(!row.notes.includes(batch)){assert.equal(readIntervals(row.intervals).length,0,"Já há picagens revistas; conferir antes de substituir");assert.equal(row.approvedMinutes,0,"Já há valor aprovado neste dia");}}
 if(!process.argv.includes("--apply")){
  writeFileSync(`${out}/catarina-november-capture-preview.json`,JSON.stringify({at:new Date(),person,source,sha,specs},null,2));
  console.log(JSON.stringify({mode:"preview",name:person.name,workedDays:Object.keys(punches).length,calendarDays:specs.length,unknownDay:"2026-11-02",proposals:specs.filter(s=>s.proposed!==0).map(s=>({day:s.day,minutes:s.proposed})),profile:person.timeBankProfile},null,2));return;
 }
 assert(process.argv.includes("--user-capture-for-1030"));
 const baselineFile=`${out}/catarina-november-capture-baseline.json`;
 if(!existsSync(baselineFile))writeFileSync(baselineFile,JSON.stringify({at:new Date(),source,sha,person,beforeDays,beforeMoves,specs},null,2));
 const reason=`${batch}; Pedido do administrador para acertar as picagens e horário da Catarina Moreira, iTIME 1030, conforme captura de novembro. Fonte ${source}; SHA256 ${sha}. Preservar originais, outubro e valores anteriores; 02/11 não contém dados.`;
 if(!schedules.some(s=>s.from==="2026-11-01"&&s.start==="08:30"&&s.end==="17:00"))await configureBankSchedule(actor,person.id,person.timeBankProfile.revision,{from:"2026-11-01",start:"08:30",end:"17:00",applyExisting:false,reason});
 for(const spec of specs){
  const row=await db.attendanceDay.findUniqueOrThrow({where:{userId_day:{userId:person.id,day:spec.day}}});
  if(row.notes.includes(batch)){assert.deepEqual(row.intervals,spec.intervals);assert.equal(row.kind,spec.kind);assert.equal(row.proposedMinutes,spec.proposed);continue;}
  const prior=beforeDays.find(d=>d.id===row.id)!;assert.deepEqual(json(row),json(prior),"Dia alterado noutra janela");
  const notes=[row.notes,`${batch}: ${spec.note} Fonte da captura SHA256 ${sha}. Horário previsto 08:30-17:00; pausa prevista 30 minutos.`].filter(Boolean).join("\n");assert(notes.length<=2000);
  await reviewBankDay(actor,row.id,row.revision,{intervals:spec.intervals,kind:spec.kind,morningOnly:false,justifiedMinutes:spec.justifiedMinutes,lunchMinutes:30,lunchAfter:spec.lunchAfter,notes,reason,scheduleOverride:false});
 }
 const afterDays=await db.attendanceDay.findMany({where:{userId:person.id},orderBy:{id:"asc"}}),afterMoves=await db.timeBankMovement.findMany({where:{userId:person.id},orderBy:{id:"asc"}}),afterProfile=await db.timeBankProfile.findUniqueOrThrow({where:{userId:person.id}});
 const baseline=JSON.parse(readFileSync(baselineFile,"utf8")) as {person:{timeBankProfile:{openingMinutes:number|null;openingThrough:string|null}};beforeDays:unknown[];beforeMoves:{id:string}[]};
 for(const old of beforeDays){const current=afterDays.find(d=>d.id===old.id)!;assert(current);assert.deepEqual(current.raw,old.raw);assert.equal(current.rawHash,old.rawHash);if(!specs.some(s=>s.day===old.day))assert.deepEqual(current,old);}
 for(const m of beforeMoves)assert.deepEqual(afterMoves.find(s=>s.id===m.id),m);
 assert.equal(afterProfile.openingMinutes,baseline.person.timeBankProfile.openingMinutes);assert.equal(afterProfile.openingThrough,baseline.person.timeBankProfile.openingThrough);assert.equal(afterProfile.lunchMinutes,30);
 for(const s of specs){const row=afterDays.find(d=>d.day===s.day)!;assert.deepEqual(row.intervals,s.intervals);assert.equal(row.proposedMinutes,s.proposed);assert.equal(row.kind,s.kind);assert.equal(row.scheduleStart,"08:30");assert.equal(row.scheduleEnd,"17:00");}
 const deficit=afterDays.find(d=>d.day==="2026-11-30")!;assert.equal(deficit.status,"READY");assert.equal(deficit.approvedMinutes,0);
 const positive=afterDays.find(d=>d.day==="2026-11-09")!;assert.equal(positive.status,"APPROVED");assert.equal(positive.approvedMinutes,17);
 const november=afterDays.filter(d=>d.day>="2026-11-01"&&d.day<="2026-11-30");
 const result={at:new Date().toISOString(),name:person.name,code:person.attendanceCode,source,sha,workedDays:Object.keys(punches).length,reviewedDays:specs.length,novemberApproved:november.filter(d=>d.status==="APPROVED").length,novemberPending:november.filter(d=>d.status!=="APPROVED").map(d=>({day:d.day,status:d.status,proposed:d.proposedMinutes})),available:bankBalance(afterProfile,afterMoves).available,days:november.map(d=>({day:d.day,kind:d.kind,status:d.status,intervals:d.intervals,proposed:d.proposedMinutes,approved:d.approvedMinutes}))};
 await db.timeBankEvent.create({data:{userId:person.id,action:"Novembro corrigido conforme captura fornecida",reason,actorId:actor.id,actorName:actor.name,before:{baselineFile},after:json(result)}});
 writeFileSync(`${out}/catarina-november-capture-applied.json`,JSON.stringify(result,null,2));console.log(JSON.stringify({...result,days:undefined},null,2));
}finally{await db.$disconnect();}}
main().catch(e=>{console.error(e);process.exitCode=1;});
