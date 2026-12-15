import {loadEnvConfig} from "@next/env";
import {getPrisma} from "@/lib/prisma";
import {bankBalance} from "@/lib/time-bank";
import {writeFileSync} from "node:fs";
loadEnvConfig(process.cwd());
async function main(){const db=getPrisma();try{
 const p=await db.user.findFirstOrThrow({where:{attendanceCode:"1021"},select:{id:true,name:true,departmentId:true,timeBankProfile:true}});
 const days=await db.attendanceDay.findMany({where:{userId:p.id},orderBy:{day:"asc"}});
 const moves=await db.timeBankMovement.findMany({where:{userId:p.id},orderBy:[{day:"asc"},{createdAt:"asc"}]});
 const events=await db.timeBankEvent.findMany({where:{userId:p.id,dayId:null},orderBy:{createdAt:"asc"}});
 const monthly=Object.entries(Object.groupBy(moves,m=>m.day.slice(0,7))).map(([month,rows])=>({month,day:rows!.filter(m=>m.kind==="DAY").reduce((n,m)=>n+m.minutes,0),payments:rows!.filter(m=>m.kind==="PAYMENT").reduce((n,m)=>n+m.minutes,0),other:rows!.filter(m=>!["DAY","PAYMENT"].includes(m.kind)).reduce((n,m)=>n+m.minutes,0)}));
 writeFileSync("outputs/itime-audit-20261214/celia-payment-audit.json",JSON.stringify({p,days,moves,events},null,2));
 console.log(JSON.stringify({p,balance:bankBalance(p.timeBankProfile,moves),firstDay:days[0]?.day,lastDay:days.at(-1)?.day,days:days.length,pending:days.filter(d=>d.status!=="APPROVED").map(d=>({day:d.day,status:d.status,proposal:d.proposedMinutes,approved:d.approvedMinutes})),monthly,payments:moves.filter(m=>m.kind==="PAYMENT"),profileEvents:events.map(e=>({action:e.action,reason:e.reason,before:e.before,after:e.after}))},null,2));
}finally{await db.$disconnect();}}
main().catch(e=>{console.error(e);process.exitCode=1;});
