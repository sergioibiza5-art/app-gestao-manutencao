import {loadEnvConfig} from "@next/env";
import assert from "node:assert/strict";
import {randomBytes} from "node:crypto";
import {createRequire} from "node:module";
import {resolve} from "node:path";
import {writeFileSync} from "node:fs";
import {getPrisma} from "@/lib/prisma";
import {reviewBankDay} from "@/lib/time-bank-service";
import {readIntervals,calculateBankDay} from "@/lib/time-bank";
loadEnvConfig(process.cwd());
const require=createRequire(resolve("package.json"));
const {chromium}=require("C:/Program Files/WindowsApps/OpenAI.CodexPrimaryRuntime.v26-1210-742-0_26.1210.742.0_x64__3k8sg7r9htsxt/dependencies/node/node_modules/playwright");
async function main(){const db=getPrisma(),token=randomBytes(32).toString("hex");let browser;try{
 const actor=await db.user.findFirstOrThrow({where:{id:"cmq0q7etd0000usv3c8qps25y",role:"ADMIN",active:true,productionCoordinator:false},select:{id:true,name:true,role:true,productionCoordinator:true}});
 const person=await db.user.findFirstOrThrow({where:{attendanceCode:"67"},select:{id:true,name:true}});
 const before=await db.attendanceDay.findUniqueOrThrow({where:{userId_day:{userId:person.id,day:"2026-06-24"}}});
 const beforeMoves=await db.timeBankMovement.findMany({where:{userId:person.id}});
 assert.equal(before.status,"READY");assert([-12,-52].includes(before.proposedMinutes!));assert.equal(calculateBankDay({...before,intervals:readIntervals(before.intervals)}).delta,-52);
 if(before.proposedMinutes===-12){
 await reviewBankDay(actor,before.id,before.revision,{intervals:readIntervals(before.intervals),kind:before.kind,morningOnly:before.morningOnly,justifiedMinutes:before.justifiedMinutes,lunchMinutes:before.lunchMinutes,lunchAfter:before.lunchAfter,notes:before.notes,reason:"Atualização da proposta antiga v2 para a regra de entrada v3 já autorizada. Mantidas picagens e horário previsto; novo débito fica para confirmação, sem aprovação automática."});
 }
 const corrected=await db.attendanceDay.findUniqueOrThrow({where:{id:before.id}});
 assert.equal(corrected.status,"READY");assert.equal(corrected.proposedMinutes,-52);assert.equal(corrected.approvedMinutes,before.approvedMinutes);
 assert.deepEqual(await db.timeBankMovement.findMany({where:{userId:person.id}}),beforeMoves);
 for(const key of ["raw","rawHash","intervals","lunchMinutes","lunchAfter","scheduleStart","scheduleEnd","scheduleOverride"] as const)assert.deepEqual(corrected[key],before[key]);
 const ready=await db.attendanceDay.findMany({where:{userId:person.id,status:"READY"}});
 for(const d of ready)assert.equal(calculateBankDay({...d,intervals:readIntervals(d.intervals)}).delta,d.proposedMinutes);
 await db.session.create({data:{token,userId:actor.id,expiresAt:new Date(Date.now()+900000)}});
 browser=await chromium.launch({channel:"msedge",headless:true});const context=await browser.newContext({viewport:{width:1440,height:1000}}),base="https://app-gestao-manutencao.vercel.app";
 await context.addCookies([{name:"casa_sgq_session",value:token,url:base,httpOnly:true,secure:true,sameSite:"Lax"}]);
 const page=await context.newPage();
 await page.goto(base+"/departamentos/horas?"+new URLSearchParams({pessoa:person.id,from:"2026-11-27",to:"2026-11-27",vista:"todos"}),{waitUntil:"networkidle"});
 const target=await db.attendanceDay.findUniqueOrThrow({where:{userId_day:{userId:person.id,day:"2026-11-27"}}});
 assert.equal(target.proposedMinutes,91);assert.equal(target.status,"READY");
 await page.getByRole("checkbox",{name:"Aprovar 2026-11-27",exact:true}).check();
 const form=page.locator("#approve-bank-days");await form.locator('[name="confirmed"]').check();
 await form.getByRole("button",{name:"Aprovar dias selecionados",exact:true}).click();
 await page.waitForTimeout(6000);
 console.log(JSON.stringify({approvalFeedback:await form.innerText()}));
 const approved=await db.attendanceDay.findUniqueOrThrow({where:{id:target.id}});
 const afterMoves=await db.timeBankMovement.findMany({where:{userId:person.id}});
 assert.equal(approved.status,"APPROVED");assert.equal(approved.approvedMinutes,91);assert.deepEqual(approved.intervals,target.intervals);
 for(const m of beforeMoves)assert.deepEqual(afterMoves.find(x=>x.id===m.id),m);
 assert.equal(afterMoves.reduce((n,m)=>n+m.minutes,0)-beforeMoves.reduce((n,m)=>n+m.minutes,0),91-target.approvedMinutes);
 const result={at:new Date(),person,repaired:{day:corrected.day,from:before.proposedMinutes,to:corrected.proposedMinutes,status:corrected.status,approved:corrected.approvedMinutes},approved:{day:approved.day,minutes:approved.approvedMinutes,status:approved.status},readyCalculationsVerified:ready.length};
 writeFileSync("outputs/itime-audit-20261214/ezequiel-approval-repaired.json",JSON.stringify(result,null,2));console.log(JSON.stringify(result,null,2));
}finally{if(browser)await browser.close();await db.session.deleteMany({where:{token}});await db.$disconnect();}}
main().catch(e=>{console.error(e);process.exitCode=1;});
