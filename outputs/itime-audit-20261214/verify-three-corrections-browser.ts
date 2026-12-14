import {loadEnvConfig} from "@next/env";
import assert from "node:assert/strict";
import {randomBytes} from "node:crypto";
import {createRequire} from "node:module";
import {resolve} from "node:path";
import {getPrisma} from "@/lib/prisma";
loadEnvConfig(process.cwd());
const require=createRequire(resolve("package.json"));
const {chromium}=require("C:/Program Files/WindowsApps/OpenAI.CodexPrimaryRuntime.v26-1210-742-0_26.1210.742.0_x64__3k8sg7r9htsxt/dependencies/node/node_modules/playwright");
async function main(){
 const db=getPrisma(),token=randomBytes(32).toString("hex");let browser;
 try{
  const admin=await db.user.findFirstOrThrow({where:{id:"cmq0q7etd0000usv3c8qps25y",role:"ADMIN",active:true}});
  const people=await db.user.findMany({where:{attendanceCode:{in:["67","50"]}},select:{id:true,attendanceCode:true}});
  await db.session.create({data:{token,userId:admin.id,expiresAt:new Date(Date.now()+900000)}});
  browser=await chromium.launch({channel:"msedge",headless:true});const context=await browser.newContext({viewport:{width:1440,height:1000}});
  const base="https://app-gestao-manutencao.vercel.app";
  await context.addCookies([{name:"casa_sgq_session",value:token,url:base,httpOnly:true,secure:true,sameSite:"Lax"}]);
  const page=await context.newPage(),errors:string[]=[];page.on("pageerror",(e:Error)=>errors.push(e.message));
  async function visit(code:string,day:string){const person=people.find(p=>p.attendanceCode===code)!;const response=await page.goto(base+"/departamentos/horas?"+new URLSearchParams({pessoa:person.id,from:day,to:day,vista:"todos"}),{waitUntil:"networkidle",timeout:60000});assert.equal(response?.status(),200);return page.getByTestId(`bank-day-${day}`);}
  let row=await visit("67","2026-01-22");assert((await row.innerText()).includes("Crédito 0h 16m · Débito 0h 03m"));
  await row.getByText("Rever / corrigir dia",{exact:true}).click();
  assert(await row.locator('[name="returned0"]').isChecked());assert.equal(await row.locator('[name="returned1"]').isChecked(),false);assert.equal(await row.locator('[name="lunchAfter"]').inputValue(),"0");
  assert.equal(await row.getByLabel("Extra separado do turno",{exact:true}).count(),4);
  for(const width of [1440,390]){await page.setViewportSize({width,height:1000});await row.getByText("Períodos de trabalho",{exact:true}).scrollIntoViewIfNeeded();assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);await page.screenshot({path:`outputs/itime-audit-20261214/ezequiel-early-extra-${width}.png`});}
  await page.setViewportSize({width:1440,height:1000});row=await visit("50","2026-05-06");await row.getByText("Rever / corrigir dia",{exact:true}).click();assert.equal(await row.locator('[name="start2"]').inputValue(),"19:00");assert.equal(await row.locator('[name="end2"]').inputValue(),"19:20");assert(await row.locator('[name="returned2"]').isChecked());assert((await row.innerText()).includes("Em banco: 0h 20m"));
  await visit("50","2026-04-13");const body=await page.locator("body").innerText();assert(body.includes("-4h 00m"));assert(body.includes("compensação parcial"));assert.deepEqual(errors,[]);
  console.log("PASS: published UI shows early integral extra, ordinary periods, lunch and net balance; Mafalda added 19:00-19:20 and -4h partial compensation; responsive layouts without page errors. No forms submitted.");
 }finally{if(browser)await browser.close();await db.session.deleteMany({where:{token}});await db.$disconnect();}
}
main().catch(e=>{console.error(e);process.exitCode=1;});
