import {loadEnvConfig} from "@next/env";
import {readFileSync} from "node:fs";
import * as XLSX from "xlsx";
import {getPrisma} from "@/lib/prisma";
loadEnvConfig(process.cwd());
async function main(){
 const db=getPrisma();try{
  const people=await db.user.findMany({where:{attendanceCode:{in:["1001","60","1005","67","50","1002","1016"]}},select:{id:true,name:true,attendanceCode:true}});
  const cases=[{code:"1001",day:"2026-03-20"},{code:"60",day:"2026-02-10"},{code:"1005",day:"2026-02-10"},{code:"1005",day:"2026-04-13"},{code:"67",day:"2026-01-19"},{code:"67",day:"2026-01-22"},{code:"67",day:"2026-06-01"},{code:"50",day:"2026-04-13"},{code:"50",day:"2026-05-06"},{code:"1002",day:"2026-10-09"},{code:"1016",day:"2026-11-05"}];
  const days=await db.attendanceDay.findMany({where:{OR:cases.map(c=>({userId:people.find(p=>p.attendanceCode===c.code)!.id,day:c.day}))}});
  for(const d of days)console.log(JSON.stringify({name:people.find(p=>p.id===d.userId)!.name,day:d.day,status:d.status,kind:d.kind,approved:d.approvedMinutes,proposed:d.proposedMinutes,intervals:d.intervals,lunchAfter:d.lunchAfter,calculation:d.calculation,raw:d.raw}));
  const file="C:/Users/OAS-MANUTENCAO1/Desktop/Horas extra-Compensação Produção 2026..xlsx",b=XLSX.read(readFileSync(file),{type:"buffer"});
  for(const name of b.SheetNames.filter(n=>/ - \d+$/.test(n))){const s=b.Sheets[name];for(const cell of Object.keys(s).filter(k=>!k.startsWith("!"))){const v=s[cell]?.v;if(typeof v==="string"&&/registad|apenas|ciclos/i.test(v))console.log(JSON.stringify({sheet:name,cell,note:v}));}}
 }finally{await db.$disconnect();}
}
main().catch(e=>{console.error(e);process.exitCode=1;});
