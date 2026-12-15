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
 const person=await db.user.findFirstOrThrow({where:{attendanceCode:"1021"}});
 const before=await db.timeBankMovement.findMany({where:{userId:person.id},orderBy:{id:"asc"}});
 await db.session.create({data:{token,userId:actor.id,expiresAt:new Date(Date.now()+900000)}});
 browser=await chromium.launch({channel:"msedge",headless:true});const context=await browser.newContext({viewport:{width:1440,height:1000}}),base="https://app-gestao-manutencao.vercel.app";
 await context.addCookies([{name:"casa_sgq_session",value:token,url:base,httpOnly:true,secure:true,sameSite:"Lax"}]);
 const page=await context.newPage();await page.goto(base+"/departamentos/horas?"+new URLSearchParams({pessoa:person.id,from:"2026-07-06",to:"2026-07-06",vista:"todos"}),{waitUntil:"networkidle"});
 const row=page.getByTestId("bank-day-2026-07-06");assert((await row.innerText()).includes("Liquidado pelo RH"));await row.locator("details").first().locator("summary").click();assert.equal(await row.locator('form:has(input[name="command"][value="review"])').count(),0);
 const form=page.locator('form:has(input[name="command"][value="payment"])');await form.locator("xpath=ancestor::details[1]/summary").click();
 await form.locator('[name="day"]').fill("2026-05-31");await form.locator('[name="amount"]').fill("00:01");await form.locator('[name="reason"]').fill("Verificação de proteção: este pedido deve ser recusado, sem movimento.");await form.locator('[name="confirmed"]').check();
 await form.getByRole("button",{name:"Registar horas pagas",exact:true}).click();await form.getByRole("alert").waitFor({timeout:30000});assert((await form.getByRole("alert").innerText()).includes("liquidado pelo RH"));
 assert.deepEqual(await db.timeBankMovement.findMany({where:{userId:person.id},orderBy:{id:"asc"}}),before);
 await page.screenshot({path:"outputs/itime-audit-20261214/rh-settlement-celia-verified.png",fullPage:true});
 console.log("PASS: aplicação publicada identifica mês liquidado, mantém picagens em consulta e recusa novo desconto de pagamento; nenhum movimento criado pelo teste.");
}finally{if(browser)await browser.close();await db.session.deleteMany({where:{token}});await db.$disconnect();}}
main().catch(e=>{console.error(e);process.exitCode=1;});
