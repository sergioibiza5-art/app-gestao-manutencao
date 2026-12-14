import { loadEnvConfig } from "@next/env";
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { getPrisma } from "@/lib/prisma";
import { configureBankSchedule, bankManageScope } from "@/lib/time-bank-service";
import { assessBankDay, calculateBankDay, readIntervals, readWorkSchedules, workScheduleForDate, bankBalance, bankTime } from "@/lib/time-bank";

loadEnvConfig(process.cwd());
const confirmed = [
  {from:"2026-01-01",start:"08:30",end:"17:30"},
  {from:"2026-02-01",start:"09:00",end:"17:30"},
  {from:"2026-06-01",start:"08:30",end:"17:00"},
];
const why = "Histórico da Ana Maria confirmado expressamente pelo responsável: janeiro 08:30-17:30/almoço 60 min; fevereiro-maio 09:00-17:30/almoço 30 min; junho-novembro 08:30-17:00/almoço 30 min. Aprovações anteriores preservadas, diferenças sujeitas a pré-visualização e confirmação.";
const json = (v:unknown)=>JSON.parse(JSON.stringify(v));
async function main(){
  const db=getPrisma();
  try{
    const actor=await db.user.findFirstOrThrow({where:{id:"cmq0q7etd0000usv3c8qps25y",role:"ADMIN",active:true,productionCoordinator:false},select:{id:true,name:true,role:true,productionCoordinator:true}});
    const person=await db.user.findFirstOrThrow({where:{attendanceCode:"1001",...bankManageScope(actor)},select:{id:true,name:true,departmentId:true,timeBankProfile:true}});
    assert.equal(person.name,"Ana Maria Sousa"); assert(person.timeBankProfile); assert.equal(person.timeBankProfile.lunchMinutes,30);
    const original=person.timeBankProfile;
    const existing=readWorkSchedules(original.workSchedules);
    assert(existing.filter(s=>s.from<"2026-12-01").every(s=>confirmed.some(c=>c.from===s.from)),"Há datas de horário não revistas no histórico. Não alterar automaticamente.");
    const schedules=readWorkSchedules([...existing.filter(s=>!confirmed.some(c=>c.from===s.from)),...confirmed]);
    const beforeDays=await db.attendanceDay.findMany({where:{userId:person.id},orderBy:{id:"asc"}});
    const beforeMovements=await db.timeBankMovement.findMany({where:{userId:person.id},orderBy:{id:"asc"}});
    const beforeApproved=beforeDays.filter(d=>d.status==="APPROVED");
    const changedProfile=JSON.stringify(existing)!==JSON.stringify(schedules);
    let recalculated:{changed:number;automatic:number}|null=null;
    if(process.argv.includes("--apply")){
      assert(process.argv.includes("--confirmed-ana-history"),"Falta a confirmação explícita do histórico.");
      writeFileSync("outputs/itime-audit-20261214/ana-before-confirmed-history.json",JSON.stringify({createdAt:new Date(),person,days:beforeDays,movements:beforeMovements},null,2));
      const saved=await db.$transaction(async tx=>{
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('department-configuration'))`;
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('time-bank-person'),hashtext(${person.id}))`;
        const current=await tx.user.findFirstOrThrow({where:{id:person.id,...bankManageScope(actor)},select:{departmentId:true,timeBankProfile:true}});
        assert.equal(current.departmentId,person.departmentId); assert.equal(current.timeBankProfile?.revision,original.revision,"Configuração alterada noutra janela");
        if(!changedProfile)return current.timeBankProfile!;
        const result=await tx.timeBankProfile.update({where:{userId:person.id},data:{workSchedules:json(schedules),revision:{increment:1}}});
        await tx.timeBankEvent.create({data:{userId:person.id,action:"Histórico de horário confirmado",reason:why,actorId:actor.id,actorName:actor.name,before:json(original),after:json(result)}});
        return result;
      });
      recalculated=await configureBankSchedule(actor,person.id,saved.revision,{...confirmed[0],applyExisting:true,reason:why});
      const finalApproved=await db.attendanceDay.findMany({where:{id:{in:beforeApproved.map(d=>d.id)}},orderBy:{id:"asc"}});
      assert.deepEqual(finalApproved,beforeApproved,"Uma aprovação anterior foi alterada");
      const finalDays=await db.attendanceDay.findMany({where:{id:{in:beforeDays.map(d=>d.id)}},orderBy:{id:"asc"}});
      for(const row of finalDays){const old=beforeDays.find(d=>d.id===row.id)!;assert.deepEqual(row.intervals,old.intervals);assert.deepEqual(row.raw,old.raw);assert.equal(row.rawHash,old.rawHash);}
      const retained=await db.timeBankMovement.findMany({where:{id:{in:beforeMovements.map(m=>m.id)}},orderBy:{id:"asc"}}); assert.deepEqual(retained,beforeMovements,"Movimentos anteriores alterados");
      const profile=await db.timeBankProfile.findUniqueOrThrow({where:{userId:person.id}});assert.equal(profile.lunchMinutes,original.lunchMinutes);assert.equal(profile.openingMinutes,original.openingMinutes);assert.equal(profile.openingThrough,original.openingThrough);
      assert.deepEqual(readWorkSchedules(profile.workSchedules),schedules);
    }
    const preview=await db.$transaction(async tx=>{
      await tx.$executeRawUnsafe("SET TRANSACTION READ ONLY");
      const profile=await tx.timeBankProfile.findUniqueOrThrow({where:{userId:person.id}});
      const approved=await tx.attendanceDay.findMany({where:{userId:person.id,status:"APPROVED",day:{gte:"2026-01-01",lte:"2026-11-30"}},orderBy:{day:"asc"}});
      const movements=await tx.timeBankMovement.findMany({where:{userId:person.id},orderBy:{id:"asc"}});
      const changes:unknown[]=[],excluded:unknown[]=[];let difference=0,unchanged=0;
      for(const row of approved){
        const schedule=workScheduleForDate(schedules,row.day);
        if(!schedule||row.scheduleOverride){excluded.push({day:row.day,reason:"Sem horário habitual ou com horário específico"});continue;}
        const inputs={...row,intervals:readIntervals(row.intervals)};
        try{
          const prior=calculateBankDay(inputs);assert.equal(prior.delta,row.approvedMinutes,"Aprovação anterior difere do cálculo guardado");
          const posted=movements.filter(m=>m.dayId===row.id&&m.kind==="DAY").reduce((n,m)=>n+m.minutes,0);assert.equal(posted,row.approvedMinutes,"Movimentos divergentes");
          const next=assessBankDay({...inputs,scheduleStart:schedule.start,scheduleEnd:schedule.end});
          if("error" in next.calculation||next.calculation.reviewReason){excluded.push({day:row.day,reason:"error" in next.calculation?next.calculation.error:next.calculation.reviewReason});continue;}
          const delta=next.proposedMinutes!-row.approvedMinutes;if(!delta){unchanged++;continue;}
          if(!profile.openingThrough||row.day>profile.openingThrough)difference+=delta;
          changes.push({id:row.id,day:row.day,revision:row.revision,before:row.approvedMinutes,after:next.proposedMinutes,difference:delta,schedule,intervals:row.intervals,calculation:next.calculation});
        }catch(e){excluded.push({day:row.day,reason:e instanceof Error?e.message:String(e)});}
      }
      const balance=bankBalance(profile,movements);
      const pending=await tx.attendanceDay.count({where:{userId:person.id,status:{in:["PENDING","READY","NEEDS_CONFIG"]}}});
      const months=await tx.attendanceDay.groupBy({by:["day"],where:{userId:person.id,day:{gte:"2026-11-01",lte:"2026-11-30"}},_count:{_all:true}});
      return {createdAt:new Date().toISOString(),mode:process.argv.includes("--apply")?"history-saved-approved-days-preview-only":"dry-run",userId:person.id,name:person.name,profileRevision:profile.revision,schedules,approvedDays:approved.length,unchanged,changes,excluded,current:balance.available,proposed:balance.available==null?null:balance.available+difference,difference,currentText:balance.available==null?null:bankTime(balance.available),proposedText:balance.available==null?null:bankTime(balance.available+difference),differenceText:bankTime(difference),pendingDays:pending,novemberDays:months.length,recalculated,paymentsPreserved:movements.filter(m=>m.kind==="PAYMENT").length,snapshotHash:createHash("sha256").update(JSON.stringify({profile,approved,movements})).digest("hex")};
    },{isolationLevel:"RepeatableRead",timeout:30000});
    writeFileSync("outputs/itime-audit-20261214/ana-confirmed-history-preview.json",JSON.stringify(preview,null,2));
    console.log(JSON.stringify({...preview,changes:{count:preview.changes.length,sample:preview.changes.slice(0,3)}}));
  }finally{await db.$disconnect();}
}
main().catch(e=>{console.error(e);process.exitCode=1;});
