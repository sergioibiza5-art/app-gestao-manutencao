import {loadEnvConfig} from "@next/env";
import {getPrisma} from "@/lib/prisma";
loadEnvConfig(process.cwd());
async function main(){const db=getPrisma();try{
 const events=await db.timeBankEvent.findMany({where:{action:"Dia reaberto para validar regra de entrada",reason:{contains:"reopen-entry-exclusions-20261215"}},select:{dayId:true,createdAt:true}});
 const days=await db.attendanceDay.findMany({where:{id:{in:events.flatMap(e=>e.dayId?[e.dayId]:[])}},include:{user:{select:{name:true}}},orderBy:[{userId:"asc"},{day:"asc"}]});
 const edits=await db.timeBankEvent.findMany({where:{dayId:{in:days.map(d=>d.id)},action:{not:"Dia reaberto para validar regra de entrada"}},orderBy:{createdAt:"desc"},select:{dayId:true,createdAt:true,action:true}});
 console.log(JSON.stringify(days.map(d=>({name:d.user.name,day:d.day,status:d.status,schedule:[d.scheduleStart,d.scheduleEnd],override:d.scheduleOverride,approved:d.approvedMinutes,proposed:d.proposedMinutes,changesAfterReopening:edits.filter(e=>e.dayId===d.id&&e.createdAt>events.find(x=>x.dayId===d.id)!.createdAt).map(e=>({action:e.action,at:e.createdAt}))})),null,2));
}finally{await db.$disconnect();}}
main().catch(e=>{console.error(e);process.exitCode=1;});
