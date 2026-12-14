import { loadEnvConfig } from "@next/env";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { createHash } from "node:crypto";
import * as XLSX from "xlsx";
import { Prisma } from "@prisma/client";
import { getPrisma } from "@/lib/prisma";
import { bankManageScope } from "@/lib/time-bank-service";
import { assessBankDay, readIntervals, readWorkSchedules, workScheduleForDate, bankBalance, bankTime, automaticBankActorId } from "@/lib/time-bank";

loadEnvConfig(process.cwd());
const out="outputs/itime-audit-20261214";
const source="C:/Users/OAS-MANUTENCAO1/Desktop/Horas extra-Compensação Produção 2026..xlsx";
const bytes=readFileSync(source),sha=createHash("sha256").update(bytes).digest("hex");
const book=XLSX.read(bytes,{type:"buffer"});
const json=(v:unknown)=>JSON.parse(JSON.stringify(v)) as Prisma.InputJsonValue;
const hash=(v:unknown)=>createHash("sha256").update(JSON.stringify(v)).digest("hex");
const normal=(s:string)=>s.normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLowerCase().trim().replace(/\s+/g," ");
const scopeReport=JSON.parse(readFileSync(`${out}/staff-confirmed-shifts-verification.json`,"utf8")) as {people:{name:string;code:string}[]};
type Component={sheet:string;dateCell:string;hoursCell:string;label:unknown;minutes:number;side:"extra"|"debit"};
const named:{sheet:string;name:string;code:string;components:Component[];minutes:number}[]=[];
const ignored:string[]=[];
function is2025(v:unknown){
 if(typeof v==="string"&&/^2025\b/.test(v.trim()))return true;
 if(v===2025)return true;
 if(typeof v==="number"&&v>40000&&v<50000)return XLSX.SSF.parse_date_code(v)?.y===2025;
 if(typeof v==="string"&&/^\d{1,2}\/\d{1,2}\/2025$/.test(v.trim()))return true;
 return false;
}
for(const sheet of book.SheetNames){
 const match=/^(.+?)\s*-\s*(\d+)\s*$/.exec(sheet);
 if(!match){ignored.push(sheet);continue;}
 const rows=XLSX.utils.sheet_to_json<unknown[]>(book.Sheets[sheet],{header:1,defval:null});
 assert.match(String(rows[0]?.[0]),/Horas em Falta/);assert.match(String(rows[0]?.[4]),/Horas Extra/);
 const components:Component[]=[];
 for(let r=2;r<rows.length;r++)for(const [dateCol,hoursCol,side] of [[0,2,"debit"],[4,6,"extra"]] as const){
  if(!is2025(rows[r][dateCol]))continue;
  const value=rows[r][hoursCol];assert.equal(typeof value,"number",`${sheet} linha ${r+1}: saldo inválido`);
  const precise=Number(value)*1440,minutes=Math.round(precise);assert(Math.abs(precise-minutes)<.00001,"Saldo com fração de minuto");
  const hoursCell=XLSX.utils.encode_cell({r,c:hoursCol});assert(!book.Sheets[sheet][hoursCell]?.f,"Não usar somatório/formula como saldo");
  components.push({sheet,dateCell:XLSX.utils.encode_cell({r,c:dateCol}),hoursCell,label:rows[r][dateCol],minutes:side==="debit"?-minutes:minutes,side});
 }
 named.push({sheet,name:match[1].trim(),code:match[2],components,minutes:components.reduce((s,c)=>s+c.minutes,0)});
}
assert.equal(named.length,7);assert.equal(new Set(named.map(p=>p.code)).size,named.length);
async function main(){
 const db=getPrisma(),apply=process.argv.includes("--apply");
 try{
  const before=await db.$transaction(async tx=>{
   await tx.$executeRawUnsafe("SET TRANSACTION READ ONLY");
   const actor=await tx.user.findFirstOrThrow({where:{id:"cmq0q7etd0000usv3c8qps25y",role:"ADMIN",active:true,productionCoordinator:false},select:{id:true,name:true,role:true,productionCoordinator:true}});
   const users=await tx.user.findMany({where:{attendanceCode:{in:[...new Set([...scopeReport.people.map(p=>p.code),...named.map(p=>p.code)])]},...bankManageScope(actor)},select:{id:true,name:true,attendanceCode:true,departmentId:true,timeBankProfile:true},orderBy:{id:"asc"}});
   assert.equal(users.length,17);
   const days=await tx.attendanceDay.findMany({where:{userId:{in:users.map(p=>p.id)}},orderBy:{id:"asc"}});
   const movements=await tx.timeBankMovement.findMany({where:{userId:{in:users.map(p=>p.id)}},orderBy:{id:"asc"}});
   return {actor,users,days,movements};
  },{isolationLevel:"RepeatableRead",timeout:30000});
  for(const n of named){const u=before.users.find(p=>p.attendanceCode===n.code);assert(u,`Sem utilizador associado: ${n.sheet}`);assert(normal(u.name).startsWith(normal(n.name)),`Nome/número não correspondem: ${n.sheet}`);}
  const targets=before.users.map(u=>{
   const tab=named.find(p=>p.code===u.attendanceCode),minutes=tab?.components.length?tab.minutes:0;
   assert(u.timeBankProfile);
   return {userId:u.id,name:u.name,code:u.attendanceCode,minutes,through:"2025-12-31",sheet:tab?.sheet??null,components:tab?.components??[],previous:u.timeBankProfile,changed:u.timeBankProfile.openingMinutes!==minutes||u.timeBankProfile.openingThrough!=="2025-12-31"};
  });
  const summary=targets.map(t=>({name:t.name,code:t.code,sheet:t.sheet,minutes:t.minutes,text:bankTime(t.minutes),previousMinutes:t.previous.openingMinutes,previousThrough:t.previous.openingThrough,changed:t.changed,components:t.components}));
  const baselineFile=`${out}/openings-2025-baseline.json`;
  if(!apply){writeFileSync(`${out}/openings-2025-preview.json`,JSON.stringify({createdAt:new Date(),source,sha,ignored,summary,beforeHash:hash(before)},null,2));console.log(JSON.stringify({mode:"preview",source,sha,summary},null,2));return;}
  assert(process.argv.includes("--named-numbered-2025-else-zero"));
  const preview=JSON.parse(readFileSync(`${out}/openings-2025-preview.json`,"utf8")) as {sha:string;beforeHash:string};assert.equal(preview.sha,sha);
  if(targets.every(t=>!t.changed)){console.log("Already applied: all 17 opening balances match the source/rule.");return;}
  assert.equal(preview.beforeHash,hash(before),"Dados alterados depois da conferência");
  if(!existsSync(baselineFile))writeFileSync(baselineFile,JSON.stringify({createdAt:new Date(),source,sha,before,targets},null,2));
  const result=await db.$transaction(async tx=>{
   await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('department-configuration'))`;
   for(const u of before.users)await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('time-bank-person'),hashtext(${u.id}))`;
   const actor=await tx.user.findFirstOrThrow({where:{id:before.actor.id,role:"ADMIN",active:true,productionCoordinator:false},select:{id:true,name:true,role:true,productionCoordinator:true}});
   const ids=before.users.map(u=>u.id);
   const current=await tx.user.findMany({where:{id:{in:ids},...bankManageScope(actor)},select:{id:true,name:true,attendanceCode:true,departmentId:true,timeBankProfile:true},orderBy:{id:"asc"}});
   assert.deepEqual(current,before.users);
   const daysBefore=await tx.attendanceDay.findMany({where:{userId:{in:ids}},orderBy:{id:"asc"}});
   const movesBefore=await tx.timeBankMovement.findMany({where:{userId:{in:ids}},orderBy:{id:"asc"}});
   assert.deepEqual(daysBefore,before.days);assert.deepEqual(movesBefore,before.movements);
   for(const t of targets.filter(t=>t.changed)){
    const reason=t.components.length?`Saldo inicial de 2026 obtido apenas de 2025 nas células ${t.components.map(c=>`${c.sheet}!${c.hoursCell}`).join(', ')}; ${source}; SHA256 ${sha}. Abas apenas com nome foram excluídas. Sem duplicar movimentos de 2026.`:`Saldo inicial zero em 01/01/2026, conforme instrução expressa: sem saldo de 2025 em aba com nome e número e utilizador correspondente. Origem ${source}; SHA256 ${sha}.`;
    const updated=await tx.timeBankProfile.update({where:{userId:t.userId,revision:t.previous.revision},data:{openingMinutes:t.minutes,openingThrough:t.through,revision:{increment:1}}});
    await tx.timeBankEvent.create({data:{userId:t.userId,action:"Saldo inicial de 2026 conferido",reason,actorId:actor.id,actorName:actor.name,before:json(t.previous),after:json(updated)}});
   }
   // A previous 2026 cutoff must not keep earlier 2026 days frozen after moving the opening to 2025.
   const reopened=targets.filter(t=>t.changed&&t.previous.openingThrough&&t.previous.openingThrough>"2025-12-31");
   let recalculated=0,corrected=0,delta=0;
   for(const t of reopened){
    const schedules=readWorkSchedules(t.previous.workSchedules);
    const rows=daysBefore.filter(d=>d.userId===t.userId&&d.day>"2025-12-31"&&d.day<=t.previous.openingThrough!&&d.status!=="REJECTED");
    for(const row of rows){
     if(row.scheduleOverride)continue;
     const schedule=workScheduleForDate(schedules,row.day);if(!schedule)continue;
     const assessment=assessBankDay({...row,intervals:readIntervals(row.intervals),scheduleStart:schedule.start,scheduleEnd:schedule.end});
     const certain=!("error" in assessment.calculation)&&!assessment.calculation.reviewReason;
     const automatic=certain&&assessment.automatic&&(!row.approvedAt||row.approvedById===automaticBankActorId);
     const approved=certain&&(row.status==="APPROVED"||automatic);
     const approvedMinutes=approved?assessment.proposedMinutes!:row.approvedMinutes;
     const difference=approvedMinutes-row.approvedMinutes;
     const why="Reaplicação do horário histórico já autorizado a outubro da Ana Esteves: o saldo inicial passou de 0h até 31/10/2026 para 0h até 31/12/2025, pela regra expressa de ausência de saldo 2025. Picagens e pagamentos preservados.";
     const saved=await tx.attendanceDay.update({where:{id:row.id,revision:row.revision},data:{scheduleStart:schedule.start,scheduleEnd:schedule.end,calculation:json(assessment.calculation),proposedMinutes:assessment.proposedMinutes,approvedMinutes,status:approved?"APPROVED":assessment.configurationRequired?"NEEDS_CONFIG":"PENDING",...(difference?{approvedAt:new Date(),approvedById:actor.id,approvedByName:actor.name}:{}),revision:{increment:1}}});
     if(difference){
      const h=hash(`opening-2025:${sha}:${row.id}`).slice(0,32);const requestId=`${h.slice(0,8)}-${h.slice(8,12)}-${h.slice(12,16)}-${h.slice(16,20)}-${h.slice(20)}`;
      await tx.timeBankMovement.create({data:{requestId,userId:row.userId,dayId:row.id,day:row.day,minutes:difference,kind:"DAY",reason:why,actorId:actor.id,actorName:actor.name}});corrected++;delta+=difference;
     }
     await tx.timeBankEvent.create({data:{userId:row.userId,dayId:row.id,action:"Dia de 2026 fora do saldo inicial reapurado",reason:why,actorId:actor.id,actorName:actor.name,before:json(row),after:json(saved)}});recalculated++;
    }
   }
   const afterDays=await tx.attendanceDay.findMany({where:{userId:{in:ids}},orderBy:{id:"asc"}});
   const afterMoves=await tx.timeBankMovement.findMany({where:{userId:{in:ids}},orderBy:{id:"asc"}});
   const profiles=await tx.timeBankProfile.findMany({where:{userId:{in:ids}}});
   for(const old of movesBefore)assert.deepEqual(afterMoves.find(m=>m.id===old.id),old);
   for(const old of daysBefore){const after=afterDays.find(d=>d.id===old.id);assert(after);for(const key of ["raw","rawHash","intervals","lunchMinutes","lunchAfter","kind","morningOnly","justifiedMinutes"] as const)assert.deepEqual(after[key],old[key]);if(!reopened.some(t=>t.userId===old.userId&&old.day>"2025-12-31"&&old.day<=t.previous.openingThrough!))assert.deepEqual(after,old);assert.equal(afterMoves.filter(m=>m.dayId===old.id&&m.kind==="DAY").reduce((n,m)=>n+m.minutes,0),after.approvedMinutes);}
   const people=targets.map(t=>{const profile=profiles.find(p=>p.userId===t.userId)!;assert.equal(profile.openingMinutes,t.minutes);assert.equal(profile.openingThrough,t.through);assert.equal(profile.lunchMinutes,t.previous.lunchMinutes);assert.deepEqual(profile.workSchedules,t.previous.workSchedules);return {name:t.name,code:t.code,sheet:t.sheet,opening:t.minutes,openingText:bankTime(t.minutes),changed:t.changed,available:bankBalance(profile,afterMoves.filter(m=>m.userId===t.userId)).available};});
   return {at:new Date().toISOString(),source,sha,changed:targets.filter(t=>t.changed).length,matchedWith2025:targets.filter(t=>t.components.length).length,zero:targets.filter(t=>!t.components.length).length,ignoredTabs:ignored,protectedPayments:movesBefore.filter(m=>m.kind==="PAYMENT").length,reopened2026:{people:reopened.map(t=>t.name),recalculated,corrected,difference:delta},people};
  },{timeout:60000});
  writeFileSync(`${out}/openings-2025-applied.json`,JSON.stringify(result,null,2));console.log(JSON.stringify(result,null,2));
 }finally{await db.$disconnect();}
}
main().catch(e=>{console.error(e);process.exitCode=1;});
