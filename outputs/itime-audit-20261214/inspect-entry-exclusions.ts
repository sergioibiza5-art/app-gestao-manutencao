import {loadEnvConfig} from "@next/env";
import {readFileSync} from "node:fs";
import {getPrisma} from "@/lib/prisma";
import {readIntervals} from "@/lib/time-bank";
loadEnvConfig(process.cwd());
const out="outputs/itime-audit-20261214";
const report=JSON.parse(readFileSync(`${out}/approved-entry-policy-applied.json`,"utf8")) as {results:{name:string;code:string;excluded:{day:string;reason:string}[]}[]};
async function main(){const db=getPrisma();try{
 const people=await db.user.findMany({where:{attendanceCode:{in:report.results.map(p=>p.code)}},select:{id:true,attendanceCode:true}});
 const cases=report.results.flatMap(p=>p.excluded.map(e=>({userId:people.find(u=>u.attendanceCode===p.code)!.id,...e})));
 const rows=await db.attendanceDay.findMany({where:{OR:cases.map(c=>({userId:c.userId,day:c.day}))},select:{userId:true,day:true,status:true,intervals:true}});
 console.log(JSON.stringify({total:rows.length,statuses:Object.fromEntries([...new Set(rows.map(r=>r.status))].map(s=>[s,rows.filter(r=>r.status===s).length])),withIntervals:rows.filter(r=>readIntervals(r.intervals).length>0).length,withoutIntervals:rows.filter(r=>readIntervals(r.intervals).length===0).length},null,2));
}finally{await db.$disconnect();}}
main().catch(e=>{console.error(e);process.exitCode=1;});
