import { loadEnvConfig } from "@next/env";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { getPrisma } from "@/lib/prisma";
loadEnvConfig(process.cwd());
const require=createRequire(resolve("package.json"));
const {chromium}=require("C:/Program Files/WindowsApps/OpenAI.CodexPrimaryRuntime.v26-1210-742-0_26.1210.742.0_x64__3k8sg7r9htsxt/dependencies/node/node_modules/playwright");
async function main(){
 const db=getPrisma(),token=randomBytes(32).toString("hex");let browser;
 try{
  const admin=await db.user.findFirstOrThrow({where:{id:"cmq0q7etd0000usv3c8qps25y",role:"ADMIN",active:true}});
  const susana=await db.user.findFirstOrThrow({where:{attendanceCode:"1002",name:"Susana Pereira"}});
  await db.session.create({data:{token,userId:admin.id,expiresAt:new Date(Date.now()+15*60*1000)}});
  browser=await chromium.launch({channel:"msedge",headless:true});
  const context=await browser.newContext({viewport:{width:1440,height:1000}});
  await context.addCookies([{name:"casa_sgq_session",value:token,url:"https://app-gestao-manutencao.vercel.app",httpOnly:true,secure:true,sameSite:"Lax"}]);
  const page=await context.newPage();
  const errors:string[]=[];page.on("pageerror",(e:Error)=>errors.push(e.message));
  const url="https://app-gestao-manutencao.vercel.app/departamentos/horas?"+new URLSearchParams({pessoa:susana.id,from:"2026-07-02",to:"2026-07-02",vista:"todos"});
  const response=await page.goto(url,{waitUntil:"networkidle",timeout:60000});assert.equal(response?.status(),200);
  await page.getByText("Horário aplicado: 08:30–17:00 · Específico deste dia",{exact:true}).waitFor();
  assert((await page.locator('[data-testid="bank-day-2026-07-02"]').innerText()).includes("Por rever"));
  assert((await page.locator("body").innerText()).includes("10:31"));
  await page.screenshot({path:"outputs/itime-audit-20261214/susana-julho2-aplicado.png",fullPage:true});
  await page.goto(pathToFileURL(resolve("outputs/itime-audit-20261214/horarios-aplicados-equipa.html")).href);
  assert.equal(await page.locator("h1").innerText(),"Horários aplicados e cálculos atualizados");
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
  await page.screenshot({path:"outputs/itime-audit-20261214/horarios-aplicados-preview.png"});
  await page.setViewportSize({width:390,height:844});
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
  assert.deepEqual(errors,[]);
  console.log("PASS: aplicação publicada mostra o horário específico e a entrada original da Susana; relatório sem sobreposição desktop/mobile; sem erros de página.");
 }finally{if(browser)await browser.close();await db.session.deleteMany({where:{token}});await db.$disconnect();}
}
main().catch(e=>{console.error(e);process.exitCode=1;});
