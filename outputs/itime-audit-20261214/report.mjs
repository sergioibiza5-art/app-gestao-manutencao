import {readFileSync,writeFileSync} from "node:fs";
import {pathToFileURL} from "node:url";
const dir="outputs/itime-audit-20261214";
const r=JSON.parse(readFileSync(`${dir}/audit.json`,"utf8"));
const v=JSON.parse(readFileSync(`${dir}/source-verification.json`,"utf8"));
const a=JSON.parse(readFileSync(`${dir}/additional-checks.json`,"utf8"));
const esc=x=>String(x??"").replaceAll("&","&amp;").replaceAll("<","&lt;").replaceAll(">","&gt;").replaceAll('"',"&quot;");
const date=x=>x.split("-").reverse().join("/");
const min=x=>`${x>0?"+":""}${x} min`;
const table=(heads,rows)=>`<div class="scroll"><table><thead><tr>${heads.map(h=>`<th>${esc(h)}</th>`).join("")}</tr></thead><tbody>${rows.map(row=>`<tr>${row.map(cell=>`<td>${cell}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`;
const sourceFor=day=>r.files.find(f=>day>=f.from&&day<=f.to);
const sourceLink=day=>{const f=sourceFor(day);return f?`<a href="${esc(pathToFileURL(f.path).href)}">${esc(f.path.split(/[\\/]/).at(-1))}</a>`:"";};
const candidateDiff=r.ambiguousLunch.filter(x=>x.current!==x.candidateDelta);
const returningDiff=a.returnImpacts.filter(x=>x.difference!==0);
const missingSchedule=r.people.filter(p=>!p.schedules.length);
const created=new Intl.DateTimeFormat("pt-PT",{dateStyle:"long",timeStyle:"short",timeZone:"Europe/Lisbon"}).format(new Date(r.timestamp));
const html=`<!doctype html><html lang="pt"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Verificação dos pontos iTIME de 2026</title>
<style>*{box-sizing:border-box}body{margin:0;color:#202b32;background:#fff;font:14px/1.5 Arial,sans-serif;letter-spacing:0}main{max-width:1180px;margin:0 auto;padding:32px 24px}header{border-bottom:3px solid #177269;padding-bottom:18px}h1{font-size:26px;margin:6px 0}h2{font-size:19px;color:#17675f;margin:30px 0 12px}h3{font-size:15px;margin-top:22px}p{margin:8px 0}.brand{font-weight:bold;font-size:17px}.meta{color:#56656d;font-size:13px}.notice{border-left:4px solid #b97116;background:#fff8e9;padding:12px 16px;margin:20px 0}.scroll{overflow-x:auto}table{border-collapse:collapse;width:100%;margin:12px 0 18px;font-size:13px}th{text-align:left;background:#edf1f2;color:#263740;font-weight:600}th,td{padding:9px 10px;border-bottom:1px solid #d5dfe2;vertical-align:top}tr:nth-child(even) td{background:#f8fafb}td{overflow-wrap:anywhere}a{color:#126a62}ul,ol{padding-left:22px}li{margin:7px 0}.num{white-space:nowrap}footer{margin-top:30px;border-top:1px solid #d5dfe2;padding-top:12px;color:#56656d;font-size:12px}@media(max-width:600px){main{padding:20px 14px}h1{font-size:23px}th,td{padding:7px}}@media print{@page{size:A4 landscape;margin:12mm}main{max-width:none;padding:0}body{font-size:10pt}table{font-size:9pt}.scroll{overflow:visible}thead{display:table-header-group}tr{break-inside:avoid}h2,h3{break-after:avoid}.notice{background:#fff}a{text-decoration:none;color:inherit}}
</style><main><header><div class="brand">Oasipor</div><h1>Verificação dos pontos iTIME de 2026</h1><p class="meta">Pontos de janeiro a novembro · Aplicação consultada em ${esc(created)} · Análise sem alterações</p></header>
<div class="notice"><strong>Conclusão: as picagens foram lidas corretamente, mas os saldos ainda não podem ser certificados.</strong><p>Existem horários habituais por definir, um horário histórico da Ana Maria que não acompanha os padrões dos ficheiros, pausas de almoço/regressos a rever e novembro ainda por importar. Não foi feita qualquer alteração na aplicação, nos ficheiros originais, nas aprovações ou nos movimentos do banco.</p></div>
<h2>1. Âmbito e reconciliação</h2>
${table(["Verificação","Resultado"],[
 ["Ficheiros analisados",`${r.files.length} ficheiros de 2026; pasta Obsoleto/2025 excluída`],
 ["Linhas diárias lidas",`${r.counts.sourceRows} registos, ${r.counts.sourceCodes} números iTIME`],
 ["Leitura independente dos originais",`${v.independentRows} registos; ${v.differences.length} diferenças nas picagens entre os dois leitores`],
 ["Colaboradores associados na aplicação",`${r.counts.mappedPeople} pessoas com número iTIME e departamento; inclui pessoas entretanto transferidas de departamento`],
 ["Registos importados conferidos",`${r.counts.matched}; ${r.sourceDifferences.length} diferenças nas picagens originais guardadas`],
 ["Regras matemáticas com a configuração guardada",`${r.counts.storedDays-a.errors.length} dias calculáveis conferidos com uma implementação independente; ${r.engineDifferences.length} divergências`],
 ["Movimentos e aprovações",`${r.ledgerDrift.length} divergências entre movimentos diários e minutos aprovados; ${r.approvedDrift.length} diferenças face ao cálculo guardado`],
 ["Tempo presente nos ficheiros",`${a.presentChecked} dias com valor de controlo conferidos com a soma das picagens; ${a.sourcePresentDifferences.length} divergências`],
 ["Números sem associação",`${r.ignoredCodes.length} números / ${r.counts.ignoredRows} registos excluídos da reconciliação com a app, conforme a regra de não importar pessoas sem conta/departamento associado`]
])}
<p>As colunas «Efetivo», «Tempo presente» e «Conta corrente» não têm todas o mesmo significado nos dois formatos. A app calcula pelas picagens e pelas regras acordadas; não deve copiar um total do iTIME como se fosse automaticamente saldo do banco.</p>
<h2>2. Ana Maria: histórico de horário a confirmar</h2>
<p>Na aplicação está definido <strong>08:30–17:00 desde 01/01/2026</strong>, com almoço de 60 minutos em janeiro e 30 minutos a partir de fevereiro. Esta configuração não acompanha todos os padrões observados nos pontos.</p>
${table(["Período","Padrão compatível com as picagens","Almoço definido na app","Estado"],[
 ["Janeiro","08:30–17:30","60 minutos","A confirmar pelo RH"],
 ["Fevereiro a maio","09:00–17:30","30 minutos","A confirmar pelo RH; há dias atípicos"],
 ["Junho a novembro","08:30–17:00","30 minutos","A confirmar pelo RH; há dias atípicos"]
])}
<p><strong>Estes horários são hipóteses baseadas nas picagens, não uma confirmação do horário contratual.</strong> Não foram gravados. Em janeiro, 08:30–17:00 com 1 hora de almoço equivale a 7h30, enquanto a regra acordada exige 8 horas por dia.</p>
${table(["Mês","Dias regulares usados na observação","Mediana de entrada","Mediana de saída","Pausa mediana registada"],r.anaMonths.map(m=>[esc(m.month),esc(m.regularDays),esc(m.medianStart),esc(m.medianEnd),`${esc(m.medianLunch)} min`]))}
<p>As medianas não substituem o horário previsto. A pausa registada pode ser inferior à obrigatória: a diferença não pode gerar crédito. Os filtros de observação excluem dias sem dois períodos completos e vários dias atípicos; não alteram a reconciliação dos dados.</p>
<p>A anterior simulação <strong>18h34 → 15h12</strong> usava 08:30–17:00 para todo o ano. Não deve ser aplicada como correção definitiva antes de validar o histórico com o RH.</p>
<h2>3. Horários e pausas na aplicação</h2>
<p><strong>${missingSchedule.length} dos ${r.people.length} colaboradores associados não têm horário habitual definido.</strong> Sem ele, a app mantém o cálculo diário pelas picagens, mas não consegue aplicar a margem de 9 minutos em relação à entrada/saída previstas. As pausas individuais estão preenchidas; não foram encontrados desvios entre a pausa guardada nos dias e a regra de janeiro/perfil atual nos dias calculáveis.</p>
${table(["Colaborador","N.º iTIME","Departamento atual","Almoço desde fevereiro","Horário habitual","Dias importados"],r.people.sort((a,b)=>a.name.localeCompare(b.name,"pt")).map(p=>[esc(p.name),esc(p.code),esc(p.department),`${esc(p.lunch)} min`,p.schedules.length?p.schedules.map(s=>`${esc(date(s.from))}: ${esc(s.start)}–${esc(s.end)}`).join("<br>"):"Por definir",esc(p.days)]))}
<h2>4. Pausas de almoço em dias com várias interrupções</h2>
<p>A importação escolhe a primeira pausa como almoço. Isso pode estar errado quando existe uma saída cedo de manhã ou outra interrupção antes do almoço. Foram assinalados <strong>${r.ambiguousLunch.length} dias</strong> para rever; em <strong>${candidateDiff.length}</strong> o saldo seria diferente se a pausa de meio do dia for confirmada como almoço. Nenhuma alternativa foi aplicada.</p>
<p>Exemplo: <strong>Ana Maria, 03/09/2026</strong>. Existem pausas 10:00–11:16 e 12:19–12:46. Está selecionada a primeira; se o almoço for a segunda, falta descontar 3 minutos de pausa obrigatória. Este dia está pendente. Outro exemplo: <strong>Ezequiel, 22/01/2026</strong>, com uma pausa 07:03–08:14 antes da pausa 12:05–12:51.</p>
${table(["Pessoa / data","Pausa escolhida","Almoço candidato, a confirmar","Saldo atual do dia","Saldo alternativo","Estado","Origem"],r.ambiguousLunch.map(x=>[`${esc(x.name)}<br>${esc(date(x.day))}`,x.gaps.filter(g=>g.index===x.selected).map(g=>`${g.from}–${g.to}`).join(""),x.gaps.filter(g=>g.index===x.candidate).map(g=>`${g.from}–${g.to}`).join(""),min(x.current),min(x.candidateDelta),x.status==="APPROVED"?"Aprovado":"Pendente",sourceLink(x.day)]))}
<h2>5. Possíveis regressos após a saída</h2>
<p>Existem <strong>${r.returnCandidates.length} dias candidatos</strong> com uma nova entrada ao fim do dia após um intervalo longo, ainda sem o campo «Regresso após saída» assinalado. A picagem isolada não prova que seja um regresso; pode haver outra organização do trabalho. É necessário confirmar.</p>
<p>Em ${returningDiff.length} destes dias, a marcação separada alteraria o saldo com as restantes configurações atuais. Isto acontece porque a tolerância do trabalho normal não deve ser somada aos minutos do regresso. As alternativas abaixo são simulações isoladas e não devem ser somadas às alternativas do almoço sem recalcular o dia completo.</p>
${table(["Pessoa","Data","Saldo atual","Com regresso confirmado","Diferença","Estado"],a.returnImpacts.map(x=>[esc(x.name),esc(date(x.day)),min(x.before),min(x.after),min(x.difference),x.status==="APPROVED"?"Aprovado":"Pendente"]))}
<h2>6. Cobertura dos meses e dias pendentes</h2>
${table(["Mês","Registos na pasta","Associados a pessoas atuais","Já importados","Por importar"],r.months.map(m=>[esc(m.month),esc(m.source),esc(m.mapped),esc(m.matched),esc(m.missing)]))}
<p><strong>Novembro não está importado para estas 17 pessoas:</strong> faltam 510 registos diários. Há ainda ${a.errors.length} dias já importados sem cálculo conclusivo, todos pendentes: picagens incompletas ou dias úteis sem picagens que exigem classificação da ausência. Não são 45 débitos confirmados.</p>
<p>Foram também encontrados ${r.morningCandidates.length} dias de manhã apenas, sem a opção respetiva assinalada. Todos estão pendentes. Devem ser revistos para não descontar almoço quando se confirma que houve trabalho apenas de manhã.</p>
<h2>7. Passos antes do recálculo definitivo</h2><ol><li>Confirmar com o RH o histórico de horário de cada funcionário, sobretudo as mudanças da Ana Maria.</li><li>Rever os dias assinalados para almoço, regresso e manhã apenas; evitar assumir automaticamente a primeira pausa.</li><li>Importar novembro, mantendo a exclusão de números sem associação.</li><li>Gerar uma nova pré-visualização dos dias aprovados com as configurações confirmadas. Aplicar apenas após aprovação, por movimentos de diferença e com histórico; preservar picagens, pagamentos e saldo anterior.</li></ol>
<h2>8. Ficheiros consultados</h2><p class="meta">Todos os originais foram apenas lidos. As ligações abaixo apontam para os ficheiros locais usados na análise.</p>
${table(["Período","Ficheiro original","Registos","Números iTIME"],r.files.sort((a,b)=>a.from.localeCompare(b.from)).map(f=>[`${esc(date(f.from))}–${esc(date(f.to))}`,`<a href="${esc(pathToFileURL(f.path).href)}">${esc(f.path.split(/[\\/]/).at(-1))}</a>`,esc(f.rows),esc(f.codes)]))}
<footer>Análise efetuada sem escritas na base de dados. Este relatório distingue leitura correta, regras aritméticas, configuração histórica e situações que dependem de validação humana. Os cenários não representam autorização para alterar saldos.</footer></main></html>`;
writeFileSync(`${dir}/relatorio-verificacao-ponto.html`,html);
console.log(JSON.stringify({report:`${dir}/relatorio-verificacao-ponto.html`,bytes:Buffer.byteLength(html),independentReaderDifferences:v.differences.length,mathematicalDifferences:r.engineDifferences.length,ambiguousLunch:r.ambiguousLunch.length,lunchImpacts:candidateDiff.length,possibleReturns:r.returnCandidates.length,returnImpacts:returningDiff.length}));
