import {loadEnvConfig} from "@next/env";
import assert from "node:assert/strict";
import {randomBytes} from "node:crypto";
import {createRequire} from "node:module";
import {resolve} from "node:path";
import {getPrisma} from "@/lib/prisma";
loadEnvConfig(process.cwd());
const require=createRequire(resolve("package.json"));
const {chromium}=require("C:/Program Files/WindowsApps/OpenAI.CodexPrimaryRuntime.v26-1210-742-0_26.1210.742.0_x64__3k8sg7r9htsxt/dependencies/node/node_modules/playwright");
async function main(){const db=getPrisma(),token=randomBytes(32).toString("hex");let browser;try{
 const actor=await db.user.findFirstOrThrow({where:{id:"cmq0q7etd0000usv3c8qps25y",role:"ADMIN",active:true}});
 const catarina=await db.user.findFirstOrThrow({where:{name:"Catarina Moreira",attendanceCode:"1030"}});
 await db.session.create({data:{token,userId:actor.id,expiresAt:new Date(Date.now()+900000)}});
 browser=await chromium.launch({channel:"msedge",headless:true});const context=await browser.newContext({viewport:{width:1440,height:1000}}),base="https://app-gestao-manutencao.vercel.app";
 await context.addCookies([{name:"casa_sgq_session",value:token,url:base,httpOnly:true,secure:true,sameSite:"Lax"}]);
 const page=await context.newPage(),errors:string[]=[];page.on("pageerror",(e:Error)=>errors.push(e.message));
 const url=(from:string,to:string,vista:string)=>base+"/departamentos/horas?"+new URLSearchParams({pessoa:catarina.id,from,to,vista});
 await page.goto(url("2026-11-16","2026-11-16","todos"),{waitUntil:"networkidle"});
 let row=page.getByTestId("bank-day-2026-11-16");assert((await row.innerText()).includes("Horário aplicado: 08:30–17:00"));
 await row.getByText("Rever / corrigir dia",{exact:true}).click();assert.equal(await row.locator('[name="start0"]').inputValue(),"08:24");assert.equal(await row.locator('[name="end0"]').inputValue(),"12:00");assert.equal(await row.locator('[name="start1"]').inputValue(),"12:25");assert.equal(await row.locator('[name="end1"]').inputValue(),"17:00");
 await page.goto(url("2026-11-01","2026-11-30","pendentes"),{waitUntil:"networkidle"});
 assert.equal(await page.locator('[data-testid^="bank-day-"]').count(),2);
 assert((await page.getByTestId("bank-day-2026-11-02").innerText()).includes("Por rever"));
 row=page.getByTestId("bank-day-2026-11-30");assert((await row.innerText()).includes("Por aprovar"));assert((await row.innerText()).includes("-0h 30m"));
 await page.screenshot({path:"outputs/itime-audit-20261214/catarina-november-pending.png",fullPage:true});
 assert.deepEqual(errors,[]);console.log("PASS: published application shows Catarina's corrected working times, 08:30-17:00 schedule, and only 02/11 plus 30/11 pending in November. No forms submitted.");
}finally{if(browser)await browser.close();await db.session.deleteMany({where:{token}});await db.$disconnect();}}
main().catch(e=>{console.error(e);process.exitCode=1;});
