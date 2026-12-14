import { loadEnvConfig } from "@next/env";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { createHash } from "node:crypto";
import { Prisma } from "@prisma/client";
import { getPrisma } from "@/lib/prisma";
import { bankManageScope } from "@/lib/time-bank-service";
import { assessBankDay, readIntervals, readWorkSchedules, workScheduleForDate, bankBalance, bankTime, automaticBankActorId } from "@/lib/time-bank";

loadEnvConfig(process.cwd());
const out="outputs/itime-audit-20261214";
const file=`${out}/staff-confirmed-shifts-preview.json`;
const batch="staff-confirmed-20261214-susana-photos-v1";
const hash=(v:unknown)=>createHash("sha256").update(JSON.stringify(v)).digest("hex");
const json=(v:unknown)=>JSON.parse(JSON.stringify(v)) as Prisma.InputJsonValue;
const uuid=(s:string)=>{const h=hash(s).slice(0,32);return `${h.slice(0,8)}-${h.slice(8,12)}-${h.slice(12,16)}-${h.slice(16,20)}-${h.slice(20)}`;};
const proposal=JSON.parse(readFileSync(`${out}/shift-proposal-review.json`,"utf8")) as {people:{name:string;code:string;periods:{from:string;to:string;start:string;end:string}[]}[]};
const imageFolder="C:/Users/OAS-MANUTENCAO1/Downloads/WhatsApp Unknown 2026-12-14 at 10.00.53/";
const images=["WhatsApp Image 2026-12-14 at 10.00.39.jpeg","WhatsApp Image 2026-12-14 at 10.00.39 (1).jpeg","WhatsApp Image 2026-12-14 at 10.00.39 (2).jpeg"].map(name=>({path:imageFolder+name,sha256:createHash("sha256").update(readFileSync(imageFolder+name)).digest("hex")}));
const susanaHistory=[
 {from:"2026-01-01",start:"08:30",end:"17:30"},
 {from:"2026-02-01",start:"09:00",end:"17:30"},
 {from:"2026-05-04",start:"08:30",end:"17:00"},
 {from:"2026-05-18",start:"09:00",end:"17:30"},
 {from:"2026-05-19",start:"08:00",end:"16:30"},
 {from:"2026-05-25",start:"09:00",end:"17:30"},
 {from:"2026-06-01",start:"08:30",end:"17:00"},
 {from:"2026-07-01",start:"08:00",end:"16:30"},
 {from:"2026-08-01",start:"08:30",end:"17:00"},
];
const susanaOverrides=[
 {day:"2026-05-06",start:"09:00",end:"17:30"},
 ...["15","17","22","24","26","29","30"].map(d=>({day:`2026-06-${d}`,start:"07:00",end:"15:30"})),
 {day:"2026-06-18",start:"08:00",end:"16:30"},
 ...["01","21","27","29"].map(d=>({day:`2026-07-${d}`,start:"07:00",end:"15:30"})),
 ...["02","06","23","24","28","30"].map(d=>({day:`2026-07-${d}`,start:"08:30",end:"17:00"})),
];
assert.equal(susanaOverrides.length,19);
const reason="Horários históricos até 30/11/2026 autorizados expressamente pelo administrador na conversa: proposta pelas picagens aprovada para os restantes funcionários; Susana conforme as três fotografias fornecidas em 14/12/2026. Apenas horários/cálculos alterados; picagens, pausas, pagamentos, compensações e saldos anteriores preservados. 02/07 da Susana fica por validar, conforme anotação na fotografia.";

async function snapshot(db:ReturnType<typeof getPrisma>){
 return db.$transaction(async tx=>{
  await tx.$executeRawUnsafe("SET TRANSACTION READ ONLY");
  const actor=await tx.user.findFirstOrThrow({where:{id:"cmq0q7etd0000usv3c8qps25y",role:"ADMIN",active:true,productionCoordinator:false},select:{id:true,name:true,role:true,productionCoordinator:true}});
  const users=await tx.user.findMany({where:{attendanceCode:{in:proposal.people.map(p=>p.code)},...bankManageScope(actor)},select:{id:true,name:true,attendanceCode:true,departmentId:true,timeBankProfile:true},orderBy:{id:"asc"}});
  assert.equal(users.length,17);
  const ids=users.map(p=>p.id);
  const days=await tx.attendanceDay.findMany({where:{userId:{in:ids}},orderBy:{id:"asc"}});
  const movements=await tx.timeBankMovement.findMany({where:{userId:{in:ids}},orderBy:{id:"asc"}});
  return {actor,users,days,movements};
 },{isolationLevel:"RepeatableRead",timeout:30000});
}
type Snapshot=Awaited<ReturnType<typeof snapshot>>;
type User=Snapshot["users"][number];
type Day=Snapshot["days"][number];
function planPerson(user:User,allDays:Day[],actor:Snapshot["actor"]){
 const spec=proposal.people.find(p=>p.code===user.attendanceCode)!;
 if(["1001","1030"].includes(user.attendanceCode!))return null;
 const profile=user.timeBankProfile;assert(profile);
 const existing=readWorkSchedules(profile.workSchedules);
 const confirmed=user.attendanceCode==="1002"?susanaHistory:spec.periods.map(p=>({from:p.from,start:p.start,end:p.end}));
 assert(confirmed.length>0);
 for(const s of existing.filter(s=>s.from<"2026-12-01"))assert(confirmed.some(c=>c.from===s.from&&c.start===s.start&&c.end===s.end),`Histórico alterado desde a proposta: ${user.name}`);
 const schedules=readWorkSchedules([...confirmed,...existing.filter(s=>s.from>="2026-12-01")]);
 const days=allDays.filter(d=>d.userId===user.id&&d.day>="2026-01-01"&&d.day<="2026-11-30"&&d.status!=="REJECTED"&&(!profile.openingThrough||d.day>profile.openingThrough));
 const now=new Date().toISOString();
 const updates=days.flatMap(old=>{
  const specific=user.attendanceCode==="1002"?susanaOverrides.find(s=>s.day===old.day):undefined;
  if(old.scheduleOverride&&(!specific||old.scheduleStart!==specific.start||old.scheduleEnd!==specific.end))return [];
  const schedule=specific??workScheduleForDate(schedules,old.day);if(!schedule)return [];
  const held=user.attendanceCode==="1002"&&old.day==="2026-07-02";
  const scheduleOverride=old.scheduleOverride||!!specific;
  const outcome=assessBankDay({...old,intervals:readIntervals(old.intervals),scheduleStart:schedule.start,scheduleEnd:schedule.end});
  const uncertain="error" in outcome.calculation||!!outcome.calculation.reviewReason||held;
  const authorizedApproval=old.status==="APPROVED"&&!uncertain;
  const automatic=!uncertain&&outcome.automatic&&(!old.approvedAt||old.approvedById===automaticBankActorId);
  const approved=authorizedApproval||automatic;
  const proposed=outcome.proposedMinutes;
  const status=approved?"APPROVED":outcome.configurationRequired?"NEEDS_CONFIG":old.status==="READY"&&!uncertain?"READY":"PENDING";
  const note="02/07/2026: fotografia indica horário 08:30-17:00 e entrada às 10:31; validar. Picagens originais preservadas.";
  const notes=held&&!old.notes.includes(note)?[old.notes,note].filter(Boolean).join("\n"):old.notes;
  const calculation={...outcome.calculation,...(held?{reviewReason:note}:{})};
  const amount=approved?proposed!:old.approvedMinutes;
  const difference=amount-old.approvedMinutes;
  const amountChanged=approved&&(old.status!=="APPROVED"||difference!==0);
  const data={id:old.id,revision:old.revision,scheduleStart:schedule.start,scheduleEnd:schedule.end,scheduleOverride,notes,kind:outcome.kind,status,calculation,proposedMinutes:proposed,approvedMinutes:amount,approvedAt:amountChanged?now:old.approvedAt?.toISOString()??null,approvedById:amountChanged?(authorizedApproval?actor.id:automaticBankActorId):old.approvedById,approvedByName:amountChanged?(authorizedApproval?actor.name:"Automático"):old.approvedByName};
  const comparable={scheduleStart:old.scheduleStart,scheduleEnd:old.scheduleEnd,scheduleOverride:old.scheduleOverride,notes:old.notes,kind:old.kind,status:old.status,proposedMinutes:old.proposedMinutes,approvedMinutes:old.approvedMinutes};
  const nextComparable={scheduleStart:data.scheduleStart,scheduleEnd:data.scheduleEnd,scheduleOverride:data.scheduleOverride,notes:data.notes,kind:data.kind,status:data.status,proposedMinutes:data.proposedMinutes,approvedMinutes:data.approvedMinutes};
  const sameCalc=hash(json(old.calculation))===hash(json(calculation));
  if(hash(comparable)===hash(nextComparable)&&sameCalc)return [];
  return [{old,data,difference,held,automatic:automatic&&!authorizedApproval,uncertain}];
 });
 return {user,profile,schedules,updates,profileChanged:hash(existing)!==hash(schedules)};
}
async function main(){
 const db=getPrisma();
 try{
  const apply=process.argv.includes("--apply");
  if(!apply){
   const before=await snapshot(db);
   const people=before.users.map(u=>planPerson(u,before.days,before.actor)).filter((p):p is NonNullable<typeof p>=>!!p);
   assert.equal(people.length,15);
   const saved={batch,createdAt:new Date().toISOString(),images,proposalHash:hash(proposal),snapshot:before,snapshotHash:hash(before),summary:people.map(p=>({id:p.user.id,name:p.user.name,code:p.user.attendanceCode,profileChanged:p.profileChanged,schedules:p.schedules,days:p.updates.length,approvedChanged:p.updates.filter(d=>d.old.status==="APPROVED"&&d.difference!==0).length,newAutomatic:p.updates.filter(d=>d.old.status!=="APPROVED"&&d.data.status==="APPROVED").length,minutes:p.updates.reduce((s,d)=>s+d.difference,0),held:p.updates.filter(d=>d.held).map(d=>({day:d.old.day,raw:d.old.raw,intervals:d.old.intervals,calculation:d.data.calculation}))}))};
   writeFileSync(file,JSON.stringify(saved,null,2));
   console.log(JSON.stringify({mode:"preview",snapshotHash:saved.snapshotHash,people:saved.summary},null,2));return;
  }
  assert(process.argv.includes("--user-approved-staff-and-susana-photos"));
  assert(existsSync(file));
  const preview=JSON.parse(readFileSync(file,"utf8")) as {batch:string;images:typeof images;proposalHash:string;snapshot:unknown;snapshotHash:string};
  assert.equal(preview.batch,batch);assert.equal(preview.proposalHash,hash(proposal));assert.deepEqual(preview.images,images);
  const baseline=JSON.parse(JSON.stringify(preview.snapshot)) as {users:{id:string}[]};
  const completed:unknown[]=[];
  for(const entry of baseline.users){
   const result=await db.$transaction(async tx=>{
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('department-configuration'))`;
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('time-bank-person'),hashtext(${entry.id}))`;
    const actor=await tx.user.findFirstOrThrow({where:{id:"cmq0q7etd0000usv3c8qps25y",role:"ADMIN",active:true,productionCoordinator:false},select:{id:true,name:true,role:true,productionCoordinator:true}});
    const user=await tx.user.findFirstOrThrow({where:{id:entry.id,...bankManageScope(actor)},select:{id:true,name:true,attendanceCode:true,departmentId:true,timeBankProfile:true}});
    if(["1001","1030"].includes(user.attendanceCode!))return {name:user.name,mode:"preserved"};
    const marker=await tx.timeBankEvent.findFirst({where:{userId:user.id,action:"Acerto histórico de horários concluído",reason:{contains:batch}}});
    if(marker){assert(marker.after&&typeof marker.after==="object"&&!Array.isArray(marker.after));return {...marker.after,mode:"already-applied"};}
    const oldSnapshot=preview.snapshot as {users:unknown[];days:unknown[];movements:unknown[]};
    const expectedUser=oldSnapshot.users.find(u=>(u as {id:string}).id===entry.id);
    assert.deepEqual(json(user),expectedUser,`O perfil mudou depois da proposta: ${user.name}`);
    const days=await tx.attendanceDay.findMany({where:{userId:user.id},orderBy:{id:"asc"}});
    const movements=await tx.timeBankMovement.findMany({where:{userId:user.id},orderBy:{id:"asc"}});
    assert.deepEqual(json(days),oldSnapshot.days.filter(d=>(d as {userId:string}).userId===user.id),`Dias alterados: ${user.name}`);
    assert.deepEqual(json(movements),oldSnapshot.movements.filter(m=>(m as {userId:string}).userId===user.id),`Movimentos alterados: ${user.name}`);
    const plan=planPerson(user,days,actor);assert(plan);
    for(const u of plan.updates){
     const posted=movements.filter(m=>m.dayId===u.old.id&&m.kind==="DAY").reduce((s,m)=>s+m.minutes,0);assert.equal(posted,u.old.approvedMinutes);
     if(u.difference)assert(!plan.profile.openingThrough||u.old.day>plan.profile.openingThrough,"Dia incluído no saldo anterior");
    }
    if(plan.profileChanged){
     const updated=await tx.timeBankProfile.update({where:{userId:user.id,revision:plan.profile.revision},data:{workSchedules:json(plan.schedules),revision:{increment:1}}});
     await tx.timeBankEvent.create({data:{userId:user.id,action:"Histórico de horários confirmado",reason:`${reason} Lote ${batch}.`,actorId:actor.id,actorName:actor.name,before:json(plan.profile),after:json(updated)}});
    }
    if(plan.updates.length){
     const payload=JSON.stringify(plan.updates.map(u=>u.data));
     const changed=await tx.$executeRaw`
      WITH input AS (SELECT * FROM jsonb_to_recordset(${payload}::jsonb) AS x(id text,revision integer,"scheduleStart" text,"scheduleEnd" text,"scheduleOverride" boolean,notes text,kind text,status text,calculation jsonb,"proposedMinutes" integer,"approvedMinutes" integer,"approvedAt" text,"approvedById" text,"approvedByName" text))
      UPDATE "AttendanceDay" d SET "scheduleStart"=x."scheduleStart","scheduleEnd"=x."scheduleEnd","scheduleOverride"=x."scheduleOverride",notes=x.notes,kind=x.kind,status=x.status,calculation=x.calculation,"proposedMinutes"=x."proposedMinutes","approvedMinutes"=x."approvedMinutes","approvedAt"=x."approvedAt"::timestamptz,"approvedById"=x."approvedById","approvedByName"=x."approvedByName",revision=d.revision+1,"updatedAt"=now()
      FROM input x WHERE d.id=x.id AND d.revision=x.revision AND d."userId"=${user.id}`;
     assert.equal(changed,plan.updates.length);
     const postings=plan.updates.filter(u=>u.difference!==0).map(u=>({requestId:uuid(`${batch}:${u.old.id}`),userId:user.id,dayId:u.old.id,day:u.old.day,minutes:u.difference,kind:"DAY",reason:`${reason} Lote ${batch}.`,actorId:u.automatic?automaticBankActorId:actor.id,actorName:u.automatic?"Automático":actor.name}));
     if(postings.length)await tx.timeBankMovement.createMany({data:postings});
    }
    const afterDays=await tx.attendanceDay.findMany({where:{userId:user.id},orderBy:{id:"asc"}});
    const afterMoves=await tx.timeBankMovement.findMany({where:{userId:user.id},orderBy:{id:"asc"}});
    const events:Prisma.TimeBankEventCreateManyInput[]=plan.updates.map(u=>({userId:user.id,dayId:u.old.id,action:u.held?"Horário documentado; entrada por validar":"Horário histórico aplicado e dia recalculado",reason:`${reason} Lote ${batch}.`,actorId:actor.id,actorName:actor.name,before:json(u.old),after:json(afterDays.find(d=>d.id===u.old.id))}));
    for(let i=0;i<events.length;i+=100)await tx.timeBankEvent.createMany({data:events.slice(i,i+100)});
    for(const old of days){
     const after=afterDays.find(d=>d.id===old.id);assert(after);
     for(const key of ["raw","rawHash","intervals","lunchMinutes","lunchAfter","morningOnly","justifiedMinutes","sourceName","importId","kind"] as const)assert.deepEqual(after[key],old[key],`${key} alterado indevidamente`);
     if(!plan.updates.some(u=>u.old.id===old.id))assert.deepEqual(after,old);
     assert.equal(afterMoves.filter(m=>m.dayId===old.id&&m.kind==="DAY").reduce((s,m)=>s+m.minutes,0),after.approvedMinutes);
    }
    for(const old of movements)assert.deepEqual(afterMoves.find(m=>m.id===old.id),old);
    const afterProfile=await tx.timeBankProfile.findUniqueOrThrow({where:{userId:user.id}});
    assert.equal(afterProfile.lunchMinutes,plan.profile.lunchMinutes);assert.equal(afterProfile.openingMinutes,plan.profile.openingMinutes);assert.equal(afterProfile.openingThrough,plan.profile.openingThrough);
    const difference=plan.updates.reduce((s,u)=>s+u.difference,0);
    const beforeBalance=bankBalance(plan.profile,movements),afterBalance=bankBalance(afterProfile,afterMoves);
    if(beforeBalance.available!==null)assert.equal(afterBalance.available,beforeBalance.available+difference);
    const result={name:user.name,code:user.attendanceCode,mode:"applied",days:plan.updates.length,approvedChanged:plan.updates.filter(u=>u.old.status==="APPROVED"&&u.difference!==0).length,newAutomatic:plan.updates.filter(u=>u.old.status!=="APPROVED"&&u.data.status==="APPROVED").length,difference,available:afterBalance.available,availableText:afterBalance.available===null?null:bankTime(afterBalance.available),pending:afterDays.filter(d=>d.day<="2026-11-30"&&d.status!=="APPROVED").length,held:plan.updates.filter(u=>u.held).map(u=>u.old.day)};
    await tx.timeBankEvent.create({data:{userId:user.id,action:"Acerto histórico de horários concluído",reason:`${batch}; ${reason}`,actorId:actor.id,actorName:actor.name,before:json({previewHash:preview.snapshotHash,profileRevision:plan.profile.revision}),after:json(result)}});
    return result;
   },{timeout:60000});
   completed.push(result);writeFileSync(`${out}/staff-confirmed-shifts-progress.json`,JSON.stringify({batch,createdAt:new Date(),completed},null,2));console.log(JSON.stringify(result));
  }
  writeFileSync(`${out}/staff-confirmed-shifts-applied.json`,JSON.stringify({batch,createdAt:new Date(),images,completed},null,2));
 }finally{await db.$disconnect();}
}
main().catch(e=>{console.error(e);process.exitCode=1;});
