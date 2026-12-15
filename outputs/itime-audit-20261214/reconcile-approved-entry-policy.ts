import {loadEnvConfig} from "@next/env";
import assert from "node:assert/strict";
import {readFileSync,writeFileSync,existsSync} from "node:fs";
import {createHash} from "node:crypto";
import {Prisma} from "@prisma/client";
import {getPrisma} from "@/lib/prisma";
import {bankManageScope} from "@/lib/time-bank-service";
import {assessBankDay,readIntervals,readWorkSchedules,workScheduleForDate,bankBalance,isJanuaryBankLunch} from "@/lib/time-bank";

loadEnvConfig(process.cwd());
const out="outputs/itime-audit-20261214",batch="approved-entry-policy-v3-20261215",from="2026-01-01",through="2026-12-15";
const previewFile=`${out}/approved-entry-policy-preview.json`;
const json=(v:unknown)=>JSON.parse(JSON.stringify(v)) as Prisma.InputJsonValue;
const hash=(v:unknown)=>createHash("sha256").update(JSON.stringify(v)).digest("hex");
const requestId=(id:string)=>{const h=hash(`${batch}:${id}`).slice(0,32);return `${h.slice(0,8)}-${h.slice(8,12)}-${h.slice(12,16)}-${h.slice(16,20)}-${h.slice(20)}`;};
const reason="Regra de entrada alterada e reaplicada aos dias já aprovados por pedido expresso do administrador em 15/12/2026: antes da entrada prevista não há crédito normal; atraso até 9 minutos não desconta; a partir de 10 minutos conta o atraso completo. Saída, almoço, extras separados, fins de semana e feriados mantêm as regras. Picagens, pagamentos, compensações, ajustes e saldo anterior preservados.";
async function snapshot(db:ReturnType<typeof getPrisma>){
 return db.$transaction(async tx=>{
  await tx.$executeRawUnsafe("SET TRANSACTION READ ONLY");
  const actor=await tx.user.findFirstOrThrow({where:{id:"cmq0q7etd0000usv3c8qps25y",role:"ADMIN",active:true,productionCoordinator:false},select:{id:true,name:true,role:true,productionCoordinator:true}});
  const users=await tx.user.findMany({where:{...bankManageScope(actor),attendanceCode:{not:null},NOT:{attendanceCode:{startsWith:"QA"}},attendanceDays:{some:{status:"APPROVED",day:{gte:from,lte:through}}}},select:{id:true,name:true,attendanceCode:true,departmentId:true,timeBankProfile:true},orderBy:{id:"asc"}});
  const ids=users.map(p=>p.id);
  const days=await tx.attendanceDay.findMany({where:{userId:{in:ids}},orderBy:{id:"asc"}});
  const movements=await tx.timeBankMovement.findMany({where:{userId:{in:ids}},orderBy:{id:"asc"}});
  return {actor,users,days,movements};
 },{isolationLevel:"RepeatableRead",timeout:30000});
}
type Snapshot=Awaited<ReturnType<typeof snapshot>>;
type User=Snapshot["users"][number];
type Day=Snapshot["days"][number];
function planPerson(user:User,allDays:Day[]){
 const rows=allDays.filter(d=>d.userId===user.id&&d.status==="APPROVED"&&d.day>=from&&d.day<=through);
 const excluded:{day:string;reason:string}[]=[];
 const updates:{row:Day;scheduleStart:string;scheduleEnd:string;calculation:Prisma.InputJsonValue;amount:number;difference:number}[]=[];
 let checked=0,unchanged=0;
 const schedules=readWorkSchedules(user.timeBankProfile?.workSchedules);
 for(const row of rows){
  if(user.timeBankProfile?.openingThrough&&row.day<=user.timeBankProfile.openingThrough){excluded.push({day:row.day,reason:"Incluído no saldo anterior; não reabrir"});continue;}
  const habitual=workScheduleForDate(schedules,row.day);
  if(!row.scheduleOverride&&habitual&&row.scheduleStart&&row.scheduleEnd&&(row.scheduleStart!==habitual.start||row.scheduleEnd!==habitual.end)){excluded.push({day:row.day,reason:"Horário do dia difere do histórico atual; confirmar antes de recalcular"});continue;}
  const start=row.scheduleStart??(!row.scheduleOverride?habitual?.start:null),end=row.scheduleEnd??(!row.scheduleOverride?habitual?.end:null);
  if(!start||!end){excluded.push({day:row.day,reason:"Sem horário previsto confirmado"});continue;}
  const old=row.calculation as {delta?:number}|null;
  if(old?.delta!==row.approvedMinutes||row.proposedMinutes!==row.approvedMinutes){excluded.push({day:row.day,reason:"Aprovação anterior diverge do cálculo guardado"});continue;}
  if(isJanuaryBankLunch(row.day)&&row.lunchMinutes!==60){excluded.push({day:row.day,reason:"Pausa de janeiro por confirmar"});continue;}
  const next=assessBankDay({...row,intervals:readIntervals(row.intervals),scheduleStart:start,scheduleEnd:end});
  if("error" in next.calculation||next.calculation.reviewReason||next.proposedMinutes===null){excluded.push({day:row.day,reason:"error" in next.calculation?next.calculation.error:next.calculation.reviewReason??"Cálculo por confirmar"});continue;}
  checked++;
  const difference=next.proposedMinutes-row.approvedMinutes;
  if(!difference&&hash(row.calculation)===hash(next.calculation)&&row.scheduleStart===start&&row.scheduleEnd===end){unchanged++;continue;}
  updates.push({row,scheduleStart:start,scheduleEnd:end,calculation:json(next.calculation),amount:next.proposedMinutes,difference});
 }
 return {user,checked,unchanged,excluded,updates,delta:updates.reduce((n,u)=>n+u.difference,0),moneyDays:updates.filter(u=>u.difference!==0).length};
}
async function main(){
 const db=getPrisma();try{
  const apply=process.argv.includes("--apply");
  if(!apply){
   const before=await snapshot(db),plans=before.users.map(u=>planPerson(u,before.days));
   const people=plans.map(p=>({id:p.user.id,name:p.user.name,code:p.user.attendanceCode,checked:p.checked,updated:p.updates.length,unchanged:p.unchanged,moneyDays:p.moneyDays,difference:p.delta,excluded:p.excluded,planHash:hash(p.updates.map(u=>({id:u.row.id,revision:u.row.revision,amount:u.amount,start:u.scheduleStart,end:u.scheduleEnd,calculation:u.calculation})))}));
   writeFileSync(previewFile,JSON.stringify({batch,at:new Date(),from,through,before,people},null,2));
   console.log(JSON.stringify({mode:"preview",people:people.map(p=>({...p,excluded:p.excluded.length})),totals:{people:people.length,checked:plans.reduce((n,p)=>n+p.checked,0),changedMoneyDays:plans.reduce((n,p)=>n+p.moneyDays,0),difference:plans.reduce((n,p)=>n+p.delta,0),excluded:plans.reduce((n,p)=>n+p.excluded.length,0)}},null,2));return;
  }
  assert(process.argv.includes("--approved-retroactive-entry-rule"));
  const preview=JSON.parse(readFileSync(previewFile,"utf8")) as {batch:string;before:Snapshot;people:{id:string;planHash:string}[]};assert.equal(preview.batch,batch);
  const results:unknown[]=[];
  for(const entry of preview.before.users){
   const result=await db.$transaction(async tx=>{
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('department-configuration'))`;
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('time-bank-person'),hashtext(${entry.id}))`;
    const actor=await tx.user.findFirstOrThrow({where:{id:"cmq0q7etd0000usv3c8qps25y",role:"ADMIN",active:true,productionCoordinator:false},select:{id:true,name:true,role:true,productionCoordinator:true}});
    const user=await tx.user.findFirstOrThrow({where:{id:entry.id,...bankManageScope(actor)},select:{id:true,name:true,attendanceCode:true,departmentId:true,timeBankProfile:true}});
    const marker=await tx.timeBankEvent.findFirst({where:{userId:user.id,action:"Dias aprovados reapurados pela regra de entrada",reason:{contains:batch}}});
    if(marker){assert(marker.after&&typeof marker.after==="object"&&!Array.isArray(marker.after));return {...marker.after,mode:"already-applied"};}
    assert.deepEqual(json(user),entry,"Configuração alterada depois da pré-visualização");
    const days=await tx.attendanceDay.findMany({where:{userId:user.id},orderBy:{id:"asc"}}),moves=await tx.timeBankMovement.findMany({where:{userId:user.id},orderBy:{id:"asc"}});
    assert.deepEqual(json(days),preview.before.days.filter(d=>d.userId===user.id),"Dias alterados depois da pré-visualização");assert.deepEqual(json(moves),preview.before.movements.filter(m=>m.userId===user.id),"Movimentos alterados depois da pré-visualização");
    const plan=planPerson(user,days);
    assert.equal(hash(plan.updates.map(u=>({id:u.row.id,revision:u.row.revision,amount:u.amount,start:u.scheduleStart,end:u.scheduleEnd,calculation:u.calculation}))),preview.people.find(p=>p.id===user.id)!.planHash);
    for(const u of plan.updates)assert.equal(moves.filter(m=>m.dayId===u.row.id&&m.kind==="DAY").reduce((n,m)=>n+m.minutes,0),u.row.approvedMinutes);
    if(plan.updates.length){
     const now=new Date().toISOString();
     const data=plan.updates.map(u=>({id:u.row.id,revision:u.row.revision,start:u.scheduleStart,end:u.scheduleEnd,calculation:u.calculation,amount:u.amount,approvedAt:u.difference?now:u.row.approvedAt?.toISOString()??null,approvedById:u.difference?actor.id:u.row.approvedById,approvedByName:u.difference?actor.name:u.row.approvedByName}));
     const payload=JSON.stringify(data);
     const count=await tx.$executeRaw`WITH input AS (SELECT * FROM jsonb_to_recordset(${payload}::jsonb) AS x(id text,revision integer,start text,"end" text,calculation jsonb,amount integer,"approvedAt" text,"approvedById" text,"approvedByName" text))
      UPDATE "AttendanceDay" d SET "scheduleStart"=x.start,"scheduleEnd"=x."end",calculation=x.calculation,"proposedMinutes"=x.amount,"approvedMinutes"=x.amount,"approvedAt"=x."approvedAt"::timestamptz,"approvedById"=x."approvedById","approvedByName"=x."approvedByName",revision=d.revision+1,"updatedAt"=now()
      FROM input x WHERE d.id=x.id AND d.revision=x.revision AND d."userId"=${user.id} AND d.status='APPROVED'`;
     assert.equal(count,plan.updates.length);
     const records=plan.updates.filter(u=>u.difference!==0).map(u=>({requestId:requestId(u.row.id),userId:user.id,dayId:u.row.id,day:u.row.day,minutes:u.difference,kind:"DAY",reason:`${reason} Lote ${batch}.`,actorId:actor.id,actorName:actor.name}));
     if(records.length)await tx.timeBankMovement.createMany({data:records});
    }
    const afterDays=await tx.attendanceDay.findMany({where:{userId:user.id},orderBy:{id:"asc"}}),afterMoves=await tx.timeBankMovement.findMany({where:{userId:user.id},orderBy:{id:"asc"}});
    const events:Prisma.TimeBankEventCreateManyInput[]=plan.updates.map(u=>({userId:user.id,dayId:u.row.id,action:"Dia aprovado retificado pela nova regra de entrada",reason:`${reason} Lote ${batch}.`,actorId:actor.id,actorName:actor.name,before:json(u.row),after:json(afterDays.find(d=>d.id===u.row.id))}));
    for(let i=0;i<events.length;i+=100)await tx.timeBankEvent.createMany({data:events.slice(i,i+100)});
    for(const old of days){const current=afterDays.find(d=>d.id===old.id);assert(current);for(const key of ["raw","rawHash","intervals","kind","morningOnly","justifiedMinutes","lunchMinutes","lunchAfter","scheduleOverride","notes","sourceName","importId","status"] as const)assert.deepEqual(current[key],old[key]);if(!plan.updates.some(u=>u.row.id===old.id))assert.deepEqual(current,old);assert.equal(afterMoves.filter(m=>m.dayId===old.id&&m.kind==="DAY").reduce((n,m)=>n+m.minutes,0),current.approvedMinutes);}
    for(const old of moves)assert.deepEqual(afterMoves.find(m=>m.id===old.id),old);
    assert.deepEqual(await tx.timeBankProfile.findUnique({where:{userId:user.id}}),user.timeBankProfile);
    const beforeBalance=bankBalance(user.timeBankProfile,moves),afterBalance=bankBalance(user.timeBankProfile,afterMoves);
    assert.equal(afterBalance.approved-beforeBalance.approved,plan.delta);if(beforeBalance.available!==null)assert.equal(afterBalance.available,beforeBalance.available+plan.delta);
    const result={mode:"applied",name:user.name,code:user.attendanceCode,checked:plan.checked,updated:plan.updates.length,changedMoneyDays:plan.moneyDays,difference:plan.delta,beforeAvailable:beforeBalance.available,afterAvailable:afterBalance.available,afterApprovedMovements:afterBalance.approved,excluded:plan.excluded,protectedPayments:moves.filter(m=>m.kind==="PAYMENT").length};
    await tx.timeBankEvent.create({data:{userId:user.id,action:"Dias aprovados reapurados pela regra de entrada",reason:`${batch}; ${reason}`,actorId:actor.id,actorName:actor.name,before:json({preview:previewFile}),after:json(result)}});
    return result;
   },{timeout:60000});
   results.push(result);writeFileSync(`${out}/approved-entry-policy-progress.json`,JSON.stringify({batch,at:new Date(),results},null,2));console.log(JSON.stringify({...result,excluded:"excluded" in result&&Array.isArray(result.excluded)?result.excluded.length:undefined}));
  }
  writeFileSync(`${out}/approved-entry-policy-applied.json`,JSON.stringify({batch,at:new Date(),from,through,results},null,2));
 }finally{await db.$disconnect();}
}
main().catch(e=>{console.error(e);process.exitCode=1;});
