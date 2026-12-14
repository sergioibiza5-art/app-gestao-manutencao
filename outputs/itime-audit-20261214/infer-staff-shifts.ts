import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import assert from "node:assert/strict";
import { parseAttendance } from "@/lib/attendance-import";

const out = "outputs/itime-audit-20261214";
const root = "C:/OneDrive/OneDrive - Oasipor - Medicalwear/9. Produção/4. RH/Ponto iTime";
type Person = { name: string; code: string; lunch: number; confirmedSchedules: { from: string; start: string; end: string }[] };
const people = (JSON.parse(readFileSync(`${out}/staff-reconciliation-proposals.json`, "utf8")) as { people: Person[] }).people;
const raw: ReturnType<typeof parseAttendance> = [];
const sources: { file: string; rows: number }[] = [];
for (const dir of readdirSync(root, { withFileTypes: true }).filter(d => d.isDirectory() && d.name !== "Obsoleto")) {
 for (const filename of readdirSync(join(root, dir.name)).filter(f => /\.(htm|xlsx)$/.test(f))) {
  const file = join(root, dir.name, filename), rows = parseAttendance(readFileSync(file), filename);
  raw.push(...rows); sources.push({ file, rows: rows.length });
 }
}
const min = (s: string) => /^\d{2}:[0-5]\d$/.test(s) ? Number(s.slice(0, 2)) * 60 + Number(s.slice(3)) : null;
const clock = (n: number) => `${String(Math.floor(n / 60)).padStart(2, "0")}:${String(n % 60).padStart(2, "0")}`;
const median = (a: number[]) => a.length ? [...a].sort((a,b) => a-b)[Math.floor(a.length / 2)] : null;
const results = people.map(person => {
 const own = raw.filter(r => r.code === person.code);
 const monthly = [...new Set(own.map(r => r.day.slice(0, 7)))].sort().map(month => {
  const observations = own.filter(r => r.day.startsWith(month) && r.kind === "NORMAL" && ![0,6].includes(new Date(r.day+"T12:00Z").getUTCDay()))
   .filter(r => r.intervals.length >= 1 && r.intervals.every(i => min(i.start) !== null && min(i.end) !== null))
   .map(r => {
    const intervals = [...r.intervals]; const isolated: string[] = [];
    // Isolated short periods are reported separately, never silently written as returns.
    while (intervals.length > 2 && min(intervals[0].end)! - min(intervals[0].start)! < 90 && min(intervals[1].start)! - min(intervals[0].end)! >= 45) {
     const i = intervals.shift()!; isolated.push(`${i.start}–${i.end} (antes do turno)`);
    }
    while (intervals.length > 2 && min(intervals.at(-2)!.end)! >= 15 * 60 && min(intervals.at(-1)!.start)! - min(intervals.at(-2)!.end)! >= 60) {
     const i = intervals.pop()!; isolated.push(`${i.start}–${i.end} (regresso possível)`);
    }
    const gaps = intervals.slice(0,-1).map((i,n) => ({ after: n, start: min(i.end)!, duration: min(intervals[n+1].start)! - min(i.end)! }));
    const lunch = gaps.filter(g => g.start >= 10*60+30 && g.start <= 14*60+30 && g.duration >= 0 && g.duration <= 120).sort((a,b) => Math.abs(a.start-12*60)-Math.abs(b.start-12*60))[0];
    return { day: r.day, start: min(intervals[0].start)!, end: min(intervals.at(-1)!.end)!, lunch: lunch?.duration ?? null, isolated, source: r.sourceName, sheet: r.raw.sheet, row: r.raw.row };
   }).filter(r => r.end-r.start >= 7*60 && r.end-r.start <= 11*60);
  const fits: { start: string; end: string; joint: number; strict: number; startHits: number; endHits: number; distance: number; impliedLunch: number; configuredLunch: number; mismatch: boolean }[] = [];
  const configuredLunch = month === "2026-01" ? 60 : person.lunch;
  // Both ends are fitted independently; a pause conflict stays visible rather than forcing the exit.
  for (let start=5*60; start<=11*60; start+=30) for (const impliedLunch of [30,60]) {
   const end=start+480+impliedLunch;
   // Wider inference windows recognize habitual early arrivals/overtime; these are NOT payroll tolerances.
   const entryFits=(r: {start:number})=>r.start-start>=-20&&r.start-start<=9;
   const exitFits=(r: {end:number})=>r.end-end>=-9&&r.end-end<=30;
   const startHits=observations.filter(entryFits).length;
   const endHits=observations.filter(exitFits).length;
   const joint=observations.filter(r=>entryFits(r)&&exitFits(r)).length;
   const strict=observations.filter(r=>Math.abs(r.start-start)<=9&&Math.abs(r.end-end)<=9).length;
   const distance=observations.reduce((n,r)=>n+Math.min(Math.abs(r.start-start),45)+Math.min(Math.abs(r.end-end),45),0);
   fits.push({start:clock(start),end:clock(end),joint,strict,startHits,endHits,distance,impliedLunch,configuredLunch,mismatch:impliedLunch!==configuredLunch});
  }
  fits.sort((a,b)=>b.joint-a.joint||(b.startHits+b.endHits)-(a.startHits+a.endHits)||a.distance-b.distance||Number(a.mismatch)-Number(b.mismatch));
  const best=fits[0]; const count=observations.length;
  const supported=count>=5 && best.joint>=Math.max(3,Math.ceil(count*.35));
  const strong=supported&&best.joint/count>=.65;
  const alternatives=fits.filter(f=>f.start!==best.start||f.end!==best.end).filter(f=>f.joint>=Math.max(3,Math.ceil(count*.2))).slice(0,2);
  return {month,samples:count,best:supported?best:null,nearest:best,confidence:strong?"consistente":supported?"provável":"variável / insuficiente",actualLunchMedian:median(observations.map(r=>r.lunch).filter((n): n is number=>n!==null)),alternatives,observations};
 });
 return {...person,monthly};
});
const ana=results.find(p=>p.code==="1001")!;
for(const m of ana.monthly) {
 const expected = m.month==="2026-01"?["08:30","17:30"]:m.month<"2026-06"?["09:00","17:30"]:["08:30","17:00"];
 if(m.best) assert.deepEqual([m.best.start,m.best.end],expected,`Verificacao independente da Ana Maria: ${m.month}`);
}
const report={createdAt:new Date().toISOString(),readOnly:true,method:"Hipoteses de horarios de 8h, com pausa de 30 ou 60 min, em grelha de 30 min. Sem alterar pausas configuradas. Para reconhecer chegadas antecipadas e prolongamentos, a analise admite entrada entre -20 e +9 min e saida entre -9 e +30 min; isto NAO altera a tolerancia de calculo de 9 min. Correspondencias estritas de 9 min registadas separadamente. Pelo menos 5 dias analisaveis, 3 dias e 35% compativeis. Padroes de 65% ou mais assinalados consistentes. Periodos isolados identificados, nao classificados definitivamente.",sources,people:results};
writeFileSync(`${out}/inferred-shifts.json`,JSON.stringify(report,null,2));
for(const p of results) console.log(JSON.stringify({name:p.name,code:p.code,months:p.monthly.map(m=>({month:m.month,fit:m.best?`${m.best.start}–${m.best.end}`:null,match:`${m.best?.joint??m.nearest.joint}/${m.samples}`,lunch:m.best?.impliedLunch,configured:m.nearest.configuredLunch,actual:m.actualLunchMedian,alternatives:m.alternatives.map(f=>`${f.start}–${f.end}: ${f.joint}`)}))}));
