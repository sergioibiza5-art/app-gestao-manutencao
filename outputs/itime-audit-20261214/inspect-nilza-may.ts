import {loadEnvConfig} from "@next/env";
import {writeFileSync} from "node:fs";
import {getPrisma} from "@/lib/prisma";
import {readIntervals} from "@/lib/time-bank";
loadEnvConfig(process.cwd());
async function main(){const db=getPrisma();try{
 const person=await db.user.findFirstOrThrow({where:{attendanceCode:"1016",name:"Nilza Cruz"},select:{id:true,name:true,attendanceCode:true,departmentId:true,timeBankProfile:true}});
 const days=await db.attendanceDay.findMany({where:{userId:person.id,day:{gte:"2026-05-01",lte:"2026-05-31"}},orderBy:{day:"asc"}});
 const events=await db.timeBankEvent.findMany({where:{userId:person.id,OR:[{dayId:days.find(d=>d.day==="2026-05-13")!.id},{dayId:null}]},orderBy:{createdAt:"desc"},take:10});
 const report={at:new Date(),person,days,events};writeFileSync("outputs/itime-audit-20261214/nilza-may-before-correction.json",JSON.stringify(report,null,2));
 console.log(JSON.stringify({person,days:days.map(d=>({day:d.day,status:d.status,kind:d.kind,intervals:readIntervals(d.intervals),schedule:[d.scheduleStart,d.scheduleEnd],override:d.scheduleOverride,approved:d.approvedMinutes,proposed:d.proposedMinutes,approvedBy:d.approvedByName,approvedAt:d.approvedAt})),events:events.map(e=>({id:e.id,dayId:e.dayId,action:e.action,reason:e.reason,at:e.createdAt}))},null,2));
}finally{await db.$disconnect();}}
main().catch(e=>{console.error(e);process.exitCode=1;});
