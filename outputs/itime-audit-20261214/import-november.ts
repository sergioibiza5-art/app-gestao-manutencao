import { loadEnvConfig } from "@next/env";
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { createHash } from "node:crypto";
import assert from "node:assert/strict";
import { getPrisma } from "@/lib/prisma";
import { confirmAttendance } from "@/lib/time-bank-service";
import { parseAttendance } from "@/lib/attendance-import";
import { bankBalance, bankTime } from "@/lib/time-bank";

loadEnvConfig(process.cwd());
const dir="outputs/itime-audit-20261214";
const filename="iTIMEweb_20261211T091019677Z.xlsx";
const file=`C:/OneDrive/OneDrive - Oasipor - Medicalwear/9. Produção/4. RH/Ponto iTime/Ponto_Nov2026/${filename}`;
async function main(){
  const db=getPrisma();
  try{
    const bytes=readFileSync(file),sha=createHash("sha256").update(bytes).digest("hex"),source=parseAttendance(bytes,filename);
    const actor=await db.user.findFirstOrThrow({where:{id:"cmq0q7etd0000usv3c8qps25y",role:"ADMIN",active:true,productionCoordinator:false},select:{id:true,name:true,role:true,productionCoordinator:true}});
    const upload=await db.attendanceUpload.findFirstOrThrow({where:{id:"cmxn1syjl0000twv353sq62wi",actorId:actor.id,status:{in:["PREVIEW","IMPORTED"]}}});
    const summary=upload.summary as {count:number;from:string;to:string;people:{code:string;name:string}[];files:{sha256:string}[]};
    assert.equal(summary.count,510);assert.equal(summary.from,"2026-11-01");assert.equal(summary.to,"2026-11-30");assert.equal(summary.people.length,17);assert.equal(summary.files[0].sha256,sha);
    const codes=summary.people.map(p=>p.code);
    const before=await db.$transaction(async tx=>{
      await tx.$executeRawUnsafe("SET TRANSACTION READ ONLY");
      const people=await tx.user.findMany({where:{attendanceCode:{in:codes},departmentId:{not:null}},select:{id:true,name:true,attendanceCode:true,timeBankProfile:true}});assert.equal(people.length,17);
      const ids=people.map(p=>p.id),days=await tx.attendanceDay.findMany({where:{userId:{in:ids}},orderBy:{id:"asc"}}),movements=await tx.timeBankMovement.findMany({where:{userId:{in:ids}},orderBy:{id:"asc"}});
      return {people,days,movements};
    },{isolationLevel:"RepeatableRead"});
    const apply=process.argv.includes("--apply");
    if(!apply){console.log(JSON.stringify({mode:"checked",people:before.people.length,sourceRows:source.length,eligibleRows:source.filter(r=>codes.includes(r.code)).length,ignoredRows:source.filter(r=>!codes.includes(r.code)).length,existingNovember:before.days.filter(d=>d.day>="2026-11-01"&&d.day<="2026-11-30").length}));return;}
    assert(process.argv.includes("--all-created-associated-users"),"Falta confirmar o âmbito");
    if(!existsSync(`${dir}/november-import-baseline.json`))writeFileSync(`${dir}/november-import-baseline.json`,JSON.stringify({createdAt:new Date(),sha256:sha,...before},null,2));
    const result=await confirmAttendance(actor,upload.id);
    const ids=before.people.map(p=>p.id),afterDays=await db.attendanceDay.findMany({where:{userId:{in:ids}},orderBy:{id:"asc"}}),afterMovements=await db.timeBankMovement.findMany({where:{userId:{in:ids}},orderBy:{id:"asc"}});
    for(const old of before.days)assert.deepEqual(afterDays.find(d=>d.id===old.id),old,"Um dia já existente foi alterado");
    for(const old of before.movements)assert.deepEqual(afterMovements.find(m=>m.id===old.id),old,"Um movimento anterior foi alterado");
    const november=afterDays.filter(d=>d.day>="2026-11-01"&&d.day<="2026-11-30");assert.equal(november.length,510);
    for(const row of november){const p=before.people.find(p=>p.id===row.userId)!;const src=source.find(s=>s.code===p.attendanceCode && s.day===row.day);assert(src);assert.equal(row.rawHash,src.rawHash);assert.deepEqual((row.raw as {punches:string[]}).punches,src.raw.punches);if(src.intervals.length>2 && !["REST","HOLIDAY"].includes(src.kind)){assert.equal(row.lunchAfter,null);assert.notEqual(row.status,"APPROVED");}}
    const profiles=await db.timeBankProfile.findMany({where:{userId:{in:ids}}});for(const p of before.people)assert.deepEqual(profiles.find(s=>s.userId===p.id)??null,p.timeBankProfile);
    const people=before.people.map(p=>{const rows=november.filter(d=>d.userId===p.id),m=afterMovements.filter(x=>x.userId===p.id),balance=bankBalance(p.timeBankProfile,m);return {name:p.name,code:p.attendanceCode,days:rows.length,approved:rows.filter(r=>r.status==="APPROVED").length,pending:rows.filter(r=>r.status!=="APPROVED").length,available:balance.available,availableText:balance.available==null?null:bankTime(balance.available)};});
    const saved={createdAt:new Date().toISOString(),mode:result.changed?"imported":"already-imported",result,people,protectedPayments:before.movements.filter(m=>m.kind==="PAYMENT").length,protectedAdjustments:before.movements.filter(m=>m.kind==="ADJUSTMENT").length,sourceSha256:sha};
    writeFileSync(`${dir}/november-import-result.json`,JSON.stringify(saved,null,2));console.log(JSON.stringify(saved,null,2));
  }finally{await db.$disconnect();}
}
main().catch(e=>{console.error(e);process.exitCode=1;});
