import { loadEnvConfig } from "@next/env";
import { readFileSync, writeFileSync } from "node:fs";
import { getPrisma } from "@/lib/prisma";
import { calculateBankDay, readIntervals } from "@/lib/time-bank";
loadEnvConfig(process.cwd());
const out="outputs/itime-audit-20261214";
type Period={from:string;to:string;start:string;end:string;note?:string};
const period=(from:string,to:string,start:string,end:string,note?:string):Period=>({from,to,start,end,note});
const plans:Record<string,{periods:Period[];notes:string[]}>= {
 "91":{periods:[period("2026-10-01","2026-11-30","08:30","17:30")],notes:[]},
 "1001":{periods:[period("2026-01-01","2026-01-31","08:30","17:30"),period("2026-02-01","2026-05-31","09:00","17:30"),period("2026-06-01","2026-11-30","08:30","17:00")],notes:["Já confirmado e aplicado; usado como controlo da análise."]},
 "88":{periods:[period("2026-06-24","2026-07-08","09:00","18:00"),period("2026-07-09","2026-11-30","08:30","17:30")],notes:["Mudança sugerida em 09/07; 10/07 e 13/07 têm outros horários. Outubro tem muitas saídas perto das 18h: não as converti automaticamente num turno maior."]},
 "1030":{periods:[],notes:["Sem picagens utilizáveis em outubro e novembro. Não é possível deduzir um horário."]},
 "1021":{periods:[period("2026-07-06","2026-07-12","08:00","16:30"),period("2026-07-13","2026-11-30","08:30","17:00")],notes:["22/07 tem horário diferente e deve ser tratado como exceção."]},
 "60":{periods:[period("2026-01-01","2026-01-31","08:30","17:30"),period("2026-02-01","2026-11-30","07:00","15:30")],notes:["Julho, agosto e outubro não têm dias completos analisáveis; setembro tem apenas quatro. Continuidade do horário é hipótese, não prova de trabalho nesses dias."]},
 "1005":{periods:[period("2026-01-01","2026-01-31","08:30","17:30"),period("2026-02-01","2026-04-30","09:00","17:30"),period("2026-05-01","2026-05-31","08:30","17:00"),period("2026-06-01","2026-08-31","07:00","15:30"),period("2026-09-01","2026-11-30","07:30","16:00")],notes:["De 07 a 15/05 há entradas perto das 07h e saídas perto das 17h: pode ser antecipação extra ou turno diferente. Não normalizar essas entradas como se fossem às 08:30."]},
 "67":{periods:[period("2026-01-01","2026-01-31","08:30","17:30"),period("2026-02-01","2026-04-26","09:00","17:30"),period("2026-04-27","2026-11-30","08:00","16:30")],notes:[]},
 "1017":{periods:[period("2026-06-01","2026-11-30","08:30","17:00")],notes:[]},
 "50":{periods:[period("2026-01-01","2026-11-30","08:00","17:00")],notes:["Abril tem padrão fraco; há períodos isolados de ciclos EO e possíveis regressos. O documento manual limita extras a ciclos EO: essa regra precisa de confirmação."]},
 "65":{periods:[period("2026-01-01","2026-01-31","08:30","17:30"),period("2026-02-01","2026-03-17","09:00","17:30"),period("2026-03-18","2026-11-30","07:00","15:30")],notes:[]},
 "1016":{periods:[period("2026-05-20","2026-11-30","08:30","17:00")],notes:["Agosto, setembro e novembro têm mais entradas afastadas da hora base. Não confundir chegada antecipada com início contratual."]},
 "89":{periods:[period("2026-07-09","2026-11-30","08:30","17:30")],notes:[]},
 "1027":{periods:[period("2026-09-01","2026-11-30","08:30","17:00")],notes:[]},
 "1018":{periods:[period("2026-06-01","2026-11-30","08:30","17:00")],notes:[]},
 "1002":{periods:[period("2026-01-01","2026-01-31","08:30","17:30"),period("2026-02-01","2026-04-30","09:00","17:30"),period("2026-08-01","2026-11-30","08:30","17:00")],notes:["Maio a julho ficam sem horário proposto: alternância entre entradas às 07h, 08h, 08:30 e 09h, com várias saídas prolongadas. Necessita de exceções por dia, não de um único horário forçado."]},
 "1025":{periods:[period("2026-09-01","2026-11-30","08:30","17:00")],notes:[]},
};
type Observation={day:string;start:number;end:number;lunch:number|null;isolated:string[];source:string;sheet:string;row:number};
type Monthly={month:string;samples:number;best:{start:string;end:string;joint:number;strict:number;impliedLunch:number;mismatch:boolean}|null;confidence:string;actualLunchMedian:number|null;observations:Observation[]};
type InferredPerson={name:string;code:string;lunch:number;monthly:Monthly[]};
const inferred=JSON.parse(readFileSync(`${out}/inferred-shifts.json`,"utf8")) as {sources:{file:string;rows:number}[];people:InferredPerson[];method:string};
const esc=(v:unknown)=>String(v??"").replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]!));
const fmt=(n:number|null)=>n===null?"Por apurar":`${n<0?"-":"+"}${Math.floor(Math.abs(n)/60)}h ${String(Math.abs(n)%60).padStart(2,"0")}m`;
const date=(s:string)=>s.split('-').reverse().join('/');
const clock=(n:number)=>`${String(Math.floor(n/60)).padStart(2,"0")}:${String(n%60).padStart(2,"0")}`;
const table=(heads:string[],rows:unknown[][])=>`<div class="scroll"><table><thead><tr>${heads.map(h=>`<th>${esc(h)}</th>`).join('')}</tr></thead><tbody>${rows.map(r=>`<tr>${r.map(c=>`<td>${c}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
async function main(){
 const db=getPrisma();
 try{
  const data=await db.$transaction(async tx=>{
   await tx.$executeRawUnsafe("SET TRANSACTION READ ONLY");
   const users=await tx.user.findMany({where:{attendanceCode:{in:Object.keys(plans)},departmentId:{not:null}},select:{id:true,name:true,attendanceCode:true,timeBankProfile:true}});
   const days=await tx.attendanceDay.findMany({where:{userId:{in:users.map(p=>p.id)},day:{gte:"2026-01-01",lte:"2026-11-30"}},orderBy:{day:"asc"}});
   return {users,days};
  },{isolationLevel:"RepeatableRead"});
  const people=inferred.people.map(p=>{
   const user=data.users.find(u=>u.attendanceCode===p.code);if(!user)throw Error(`Utilizador indisponível: ${p.code}`);
   const plan=plans[p.code];
   const impacts=data.days.filter(d=>d.userId===user.id).map(d=>{
    const period=plan.periods.find(s=>s.from<=d.day&&s.to>=d.day);
    if(!period||d.scheduleOverride)return {day:d.day,state:!period?"sem proposta":"exceção existente preservada",approved:d.approvedMinutes};
    try{
     const calc=calculateBankDay({...d,intervals:readIntervals(d.intervals),scheduleStart:period.start,scheduleEnd:period.end});
     const old=(d.calculation as {delta?:number})?.delta??null;
     return {day:d.day,state:d.status,approved:d.approvedMinutes,oldProposed:old,newProposed:calc.delta,approvedDifference:d.status==="APPROVED"?calc.delta-d.approvedMinutes:null,proposalDifference:old==null?null:calc.delta-old};
    }catch(e){return {day:d.day,state:"revisão necessária",approved:d.approvedMinutes,error:e instanceof Error?e.message:String(e)};}
   });
   const changed=impacts.filter(d=>d.approvedDifference!==undefined&&d.approvedDifference!==null&&d.approvedDifference!==0);
   return {...p,...plan,impactApprovedDays:changed.length,impactApprovedMinutes:changed.reduce((n,d)=>n+(d.approvedDifference??0),0),impacts};
  });
  const result={createdAt:new Date().toISOString(),readOnly:true,notApplied:true,people,sources:inferred.sources,method:inferred.method};
  writeFileSync(`${out}/shift-proposal-review.json`,JSON.stringify(result,null,2));
  const groups=people.map(p=>{
   const detail=p.monthly.map(m=>[esc(m.month),m.best?`${m.best.start}–${m.best.end}`:'Sem encaixe seguro',m.samples,m.best?`${m.best.joint}/${m.samples}`:'—',m.best?`${m.best.strict}/${m.samples}`:'—',esc(m.confidence)]);
   const isolated=p.monthly.flatMap(m=>m.observations.filter(o=>o.isolated.length).map(o=>[date(o.day),esc(o.isolated.join('; ')),esc(o.source),`${esc(o.sheet)} · linha ${o.row}`]));
   const observed=p.monthly.flatMap(m=>m.observations.map(o=>[date(o.day),`${clock(o.start)}–${clock(o.end)}`,o.lunch==null?'Sem pausa identificável':`${o.lunch} min`,esc(o.source),`${esc(o.sheet)} · linha ${o.row}`]));
   return `<section><h2>${esc(p.name)} · ${p.code}</h2>${table(['Desde','Até','Horário proposto'],p.periods.map(s=>[date(s.from),date(s.to),`${s.start}–${s.end}`]))}${p.notes.length?`<ul>${p.notes.map(n=>`<li>${esc(n)}</li>`).join('')}</ul>`:''}<p>Pausa configurada: janeiro 60 min; desde fevereiro ${p.lunch} min. <strong>Simulação dos dias já aprovados: ${p.impactApprovedDays} dias alterados, ${fmt(p.impactApprovedMinutes)} de diferença.</strong> Não inclui aprovar dias pendentes nem regularizar exceções.</p>${table(['Mês','Encaixe mensal','Dias analisados','Compatíveis','Dentro de ±9 min nas duas pontas','Leitura'],detail)}${isolated.length?`<details><summary>Períodos separados do possível turno (${isolated.length})</summary>${table(['Data','Período isolado','Ficheiro','Referência'],isolated)}</details>`:''}<details><summary>Picagens usadas na análise (${observed.length} dias)</summary>${table(['Data','Entrada–saída observadas','Pausa registada','Ficheiro','Referência'],observed)}</details></section>`;
  }).join('');
  const html=`<!doctype html><html lang="pt"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Proposta de horários históricos 2026</title><style>body{margin:0;background:#f4f6f7;color:#15262c;font:15px/1.5 system-ui,sans-serif}main{max-width:1180px;margin:auto;padding:28px}h1{font-size:28px}h2{font-size:20px;margin-top:30px}section{border-top:1px solid #cbd6da;margin-top:28px;padding-top:5px}.warning{background:#fff5df;border-left:4px solid #b87d1c;padding:14px}.scroll{overflow-x:auto}table{width:100%;border-collapse:collapse;background:white;font-size:13px}th,td{text-align:left;padding:9px 11px;border-bottom:1px solid #dce3e6;vertical-align:top}th{background:#e8eef0}td{overflow-wrap:anywhere}summary{cursor:pointer;font-weight:600;padding:12px 0}li{margin:6px 0}a{color:#126a60}.muted{color:#4b606a}@media(max-width:640px){main{padding:16px}table{min-width:640px}h1{font-size:24px}}</style><main><p class="muted">OASIPOR · Janeiro a novembro de 2026 · ${date(result.createdAt.slice(0,10))}</p><h1>Proposta de horários pelas picagens</h1><p class="warning"><strong>Proposta e simulação, ainda não aplicada.</strong> Chegadas antecipadas e saídas tardias ajudam a reconhecer o turno, mas não foram apagadas nem normalizadas nesta análise. A tolerância de cálculo continua a ser de 9 minutos nos dois sentidos. Os intervalos mais amplos usados para reconhecer padrões não são uma nova tolerância do banco.</p><p>Analisei os 11 ficheiros originais, por pessoa e mês, procurando turnos de 8 horas e pausa de 30 ou 60 minutos. O método reencontra os três horários já confirmados da Ana Maria. As datas de mudança dentro do mês abaixo são sugestões baseadas na sequência dos dias, não datas contratuais comprovadas.</p><h2>Resumo para confirmar em conjunto</h2>${table(['Pessoa','Períodos propostos','Diferença simulada em dias aprovados'],people.map(p=>[esc(p.name),p.periods.length?p.periods.map(s=>`${date(s.from)} a ${date(s.to)}: <strong>${s.start}–${s.end}</strong>`).join('<br>'):'Sem picagens para deduzir horário',`${fmt(p.impactApprovedMinutes)} · ${p.impactApprovedDays} dias`]))}<h2>Exceções que não forcei</h2><ul><li>Catarina Moreira: não existem picagens utilizáveis.</li><li>Susana: maio a julho alternam turnos e prolongamentos; não propus um horário único nesses meses.</li><li>Ermelinda: nos meses sem dias completos não há prova de continuidade, apenas a mesma hipótese antes e depois.</li><li>Mafalda: base 08:00–17:00, com períodos isolados EO e abril menos consistente. A regra de elegibilidade EO continua por confirmar.</li><li>Não alterei saldos anteriores, pagamentos, pausas, picagens nem dias já aprovados. As diferenças são apenas o efeito potencial destes horários sobre os registos atuais.</li></ul>${groups}<h2>Fontes lidas</h2>${table(['Ficheiro original','Linhas'],inferred.sources.map(s=>[esc(s.file),s.rows]))}<p class="muted">Metodologia: ${esc(inferred.method)}</p></main></html>`;
  writeFileSync(`${out}/proposta-horarios-equipa.html`,html);
  console.log(JSON.stringify(people.map(p=>({name:p.name,periods:p.periods,changedApproved:p.impactApprovedDays,minutes:p.impactApprovedMinutes})),null,2));
 }finally{await db.$disconnect();}
}
main().catch(e=>{console.error(e);process.exitCode=1;});
