import {loadEnvConfig} from "@next/env";
import {writeFileSync} from "node:fs";
import {getPrisma} from "@/lib/prisma";
loadEnvConfig(process.cwd());
async function main(){const db=getPrisma();try{
 const people=await db.user.findMany({where:{OR:[{attendanceCode:"17"},{name:{contains:"Mauro",mode:"insensitive"}}]},select:{id:true,name:true,attendanceCode:true,department:{select:{name:true}},timeBankProfile:true}});
 const events=await db.timeBankEvent.findMany({where:{userId:{in:people.map(p=>p.id)}},orderBy:[{createdAt:"desc"},{id:"desc"}],take:15});
 const movements=await db.timeBankMovement.findMany({where:{userId:{in:people.map(p=>p.id)}},orderBy:{createdAt:"desc"},take:10});
 const report={at:new Date(),people,events,movements};writeFileSync("outputs/itime-audit-20261214/jose-bank-before-undo.json",JSON.stringify(report,null,2));console.log(JSON.stringify(report,null,2));
}finally{await db.$disconnect();}}
main().catch(e=>{console.error(e);process.exitCode=1;});
