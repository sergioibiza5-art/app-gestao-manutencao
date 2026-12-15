import {loadEnvConfig} from "@next/env";
import assert from "node:assert/strict";
import {readFileSync,writeFileSync,existsSync} from "node:fs";
import {Prisma} from "@prisma/client";
import {getPrisma} from "@/lib/prisma";
import {bankManageScope} from "@/lib/time-bank-service";
import {bankBalance} from "@/lib/time-bank";

loadEnvConfig(process.cwd());
const out="outputs/itime-audit-20261214",batch="reopen-entry-exclusions-20261215";
const source=JSON.parse(readFileSync(`${out}/approved-entry-policy-applied.json`,"utf8")) as {results:{name:string;code:string;excluded:{day:string;reason:string}[]}[]};
const cases=source.results.flatMap(p=>p.excluded.map(e=>({name:p.name,code:p.code,...e})));
assert.equal(cases.length,81);assert.equal(new Set(cases.map(c=>`${c.code}:${c.day}`)).size,81);
const json=(v:unknown)=>JSON.parse(JSON.stringify(v)) as Prisma.InputJsonValue;
async function main(){const db=getPrisma();try{
 const result=await db.$transaction(async tx=>{
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('department-configuration'))`;
  const actor=await tx.user.findFirstOrThrow({where:{id:"cmq0q7etd0000usv3c8qps25y",role:"ADMIN",active:true,productionCoordinator:false},select:{id:true,name:true,role:true,productionCoordinator:true}});
  const users=await tx.user.findMany({where:{attendanceCode:{in:[...new Set(cases.map(c=>c.code))]},...bankManageScope(actor)},select:{id:true,name:true,attendanceCode:true,timeBankProfile:true},orderBy:{id:"asc"}});
  assert.equal(users.length,new Set(cases.map(c=>c.code)).size);
  for(const u of users)await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('time-bank-person'),hashtext(${u.id}))`;
  const ids=users.map(u=>u.id);
  const beforeDays=await tx.attendanceDay.findMany({where:{userId:{in:ids}},orderBy:{id:"asc"}});
  const beforeMoves=await tx.timeBankMovement.findMany({where:{userId:{in:ids}},orderBy:{id:"asc"}});
  const targets=cases.map(c=>{const u=users.find(u=>u.attendanceCode===c.code);assert(u);assert.equal(u.name,c.name);const row=beforeDays.find(d=>d.userId===u.id&&d.day===c.day);assert(row);return {...c,row};});
  const previous=await tx.timeBankEvent.findMany({where:{dayId:{in:targets.map(t=>t.row.id)},action:"Dia reaberto para validar regra de entrada",reason:{contains:batch}},select:{dayId:true}});
  const pendingOrReady=targets.filter(t=>["PENDING","READY"].includes(t.row.status));
  const changed=targets.filter(t=>!previous.some(e=>e.dayId===t.row.id)&&t.row.status==="APPROVED");
  for(const t of targets)assert(["APPROVED","PENDING","READY"].includes(t.row.status),`Estado alterado inesperadamente: ${t.name} ${t.day}`);
  const baseline=`${out}/reopen-entry-exclusions-baseline.json`;
  if(!existsSync(baseline))writeFileSync(baseline,JSON.stringify({batch,at:new Date(),users,targets,beforeDays,beforeMoves},null,2));
  const updates=changed.map(t=>{
   const review=`Reaberto para revisão da regra de entrada. Motivo: ${t.reason}. O valor anteriormente aprovado mantém-se até nova aprovação.`;
   const calc=t.row.calculation&&typeof t.row.calculation==="object"&&!Array.isArray(t.row.calculation)?t.row.calculation:{};
   const priorReason=typeof calc.reviewReason==="string"?calc.reviewReason:"";
   const calculation={...calc,reviewReason:[priorReason,review].filter(Boolean).join(" ")};
   const note=`Revisão pendente da regra de entrada: ${t.reason}. Valor aprovado anterior mantido até nova validação.`;
   const combined=[t.row.notes,note].filter(Boolean).join("\n");
   return {id:t.row.id,userId:t.row.userId,revision:t.row.revision,calculation,notes:combined.length<=2000?combined:t.row.notes,reason:`${batch}; Pedido expresso do administrador para reabrir os 81 registos excluídos do recálculo. ${review}`};
  });
  if(updates.length){
   const payload=JSON.stringify(updates);
   const count=await tx.$executeRaw`WITH input AS (SELECT * FROM jsonb_to_recordset(${payload}::jsonb) AS x(id text,"userId" text,revision integer,calculation jsonb,notes text))
    UPDATE "AttendanceDay" d SET status='PENDING',calculation=x.calculation,notes=x.notes,revision=d.revision+1,"updatedAt"=now()
    FROM input x WHERE d.id=x.id AND d."userId"=x."userId" AND d.revision=x.revision AND d.status='APPROVED'`;
   assert.equal(count,updates.length);
  }
  const afterDays=await tx.attendanceDay.findMany({where:{userId:{in:ids}},orderBy:{id:"asc"}});
  const afterMoves=await tx.timeBankMovement.findMany({where:{userId:{in:ids}},orderBy:{id:"asc"}});
  assert.deepEqual(afterMoves,beforeMoves,"Os movimentos financeiros não podem mudar ao reabrir");
  const profiles=await tx.timeBankProfile.findMany({where:{userId:{in:ids}}});for(const u of users)assert.deepEqual(profiles.find(p=>p.userId===u.id)??null,u.timeBankProfile);
  const allowed=new Set(["status","calculation","notes","revision","updatedAt"]);
  for(const old of beforeDays){const current=afterDays.find(d=>d.id===old.id);assert(current);if(!updates.some(u=>u.id===old.id))assert.deepEqual(current,old);else{assert.equal(current.status,"PENDING");for(const key of Object.keys(old) as (keyof typeof old)[])if(!allowed.has(key))assert.deepEqual(current[key],old[key]);}}
  if(updates.length)await tx.timeBankEvent.createMany({data:updates.map(u=>({userId:u.userId,dayId:u.id,action:"Dia reaberto para validar regra de entrada",reason:u.reason,actorId:actor.id,actorName:actor.name,before:json(beforeDays.find(d=>d.id===u.id)),after:json(afterDays.find(d=>d.id===u.id))}))});
  const people=users.map(u=>{
   const own=targets.filter(t=>t.row.userId===u.id),beforeBalance=bankBalance(u.timeBankProfile,beforeMoves.filter(m=>m.userId===u.id)),afterBalance=bankBalance(u.timeBankProfile,afterMoves.filter(m=>m.userId===u.id));assert.deepEqual(afterBalance,beforeBalance);
   return {name:u.name,code:u.attendanceCode,targetDays:own.length,reopened:updates.filter(t=>t.userId===u.id).length,pendingNow:own.filter(t=>["PENDING","READY"].includes(afterDays.find(d=>d.id===t.row.id)!.status)).length,balanceUnchanged:afterBalance.available};
  });
  return {batch,at:new Date().toISOString(),targetCount:81,reopened:updates.length,alreadyPending:pendingOrReady.length,previouslyReopened:previous.length,pendingNow:people.reduce((n,p)=>n+p.pendingNow,0),moneyMovementChanges:0,people};
 },{timeout:60000});
 writeFileSync(`${out}/reopen-entry-exclusions-result.json`,JSON.stringify(result,null,2));console.log(JSON.stringify(result,null,2));
}finally{await db.$disconnect();}}
main().catch(e=>{console.error(e);process.exitCode=1;});
