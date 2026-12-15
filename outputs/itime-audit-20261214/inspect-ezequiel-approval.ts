import {loadEnvConfig} from "@next/env";
import {getPrisma} from "@/lib/prisma";
import {calculateBankDay,readIntervals} from "@/lib/time-bank";
import {writeFileSync} from "node:fs";
loadEnvConfig(process.cwd());
async function main(){const db=getPrisma();try{
 const p=await db.user.findFirstOrThrow({where:{attendanceCode:"67"},select:{id:true,name:true}});
 const days=await db.attendanceDay.findMany({where:{userId:p.id,OR:[{status:"READY"},{day:"2026-11-27"}]}});
 const report=days.map(d=>{let calc:unknown;try{calc=calculateBankDay({...d,intervals:readIntervals(d.intervals)});}catch(e){calc={error:String(e)};}return {row:d,recalculated:calc};});
 writeFileSync("outputs/itime-audit-20261214/ezequiel-approval-after.json",JSON.stringify(report,null,2));
 const target=days.find(d=>d.day==="2026-11-27")!;
 const moves=await db.timeBankMovement.findMany({where:{dayId:target.id},select:{minutes:true,kind:true}});
 console.log(JSON.stringify({person:p,days:report.map(r=>({day:r.row.day,status:r.row.status,proposed:r.row.proposedMinutes,approved:r.row.approvedMinutes,recalculated:(r.recalculated as {delta:number}).delta})),targetMovements:moves},null,2));
}finally{await db.$disconnect();}}
main().catch(e=>{console.error(e);process.exitCode=1;});
