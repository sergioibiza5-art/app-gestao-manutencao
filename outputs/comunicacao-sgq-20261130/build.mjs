import fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {FileBlob, SpreadsheetFile} from '@oai/artifact-tool';

const here = path.dirname(fileURLToPath(import.meta.url));
const input = 'C:/Users/OAS-MANUTENCAO1/Desktop/FormularioComunicacao_comp2007V2.xlsx';
const wb = await SpreadsheetFile.importXlsx(await FileBlob.load(input));
console.log((await wb.inspect({kind:'sheet',include:'id,name',maxChars:2000})).ndjson);
const mode = process.argv[2] || 'before';
if (mode === 'before') {
  const preview = await wb.render({sheetName:'III. Inventário',range:'B20:K27',scale:1.4,format:'png'});
  await fs.writeFile(path.join(here,'before.png'),new Uint8Array(await preview.arrayBuffer()));
} else {
  const layout = JSON.parse(await fs.readFile(path.join(here,'layout.json'),'utf8'));
  const end = layout.inventoryEnd || 37;
  // Restrict the preview copy's calculation to populated rows. The final package
  // retains all original formulas, controls, and unused inventory rows.
  const calcSheet = wb.worksheets.getItem('III. Inventário');
  calcSheet.getRange(`L${end+1}:AA1121`).clear({applyTo:'contents'});
  for (let row=22;row<=end;row++) {
    for (const col of ['L','M','N','O','P','Q','R','S']) {
      const cell = calcSheet.getRange(`${col}${row}`);
      const old = cell.formulas[0][0];
      cell.formulas = [[old.replace(/\$([HIJK])\$22:\$[HIJK]\$1121/g,`$$$1${row}`)]];
    }
  }
  const edits = JSON.parse(await fs.readFile(path.join(here,'edits.json'),'utf8'));
  for (const edit of edits) {
    const cell = wb.worksheets.getItem(edit.sheet).getRange(edit.cell);
    if (edit.formula) cell.formulas = [[edit.value]];
    else cell.values = [[edit.value]];
  }
  const inv = wb.worksheets.getItem('III. Inventário');
  inv.getRange(`B22:K${end}`).format.wrapText = true;
  inv.getRange(`B22:K${end}`).format.rowHeight = 72;
  inv.getRange(`E22:E${end}`).format.fill = '#FFF2CC';
  inv.getRange(`D22:D${end}`).format.fill = '#FFF2CC';
  for (const edit of edits.filter(e=>e.sheet==='III. Inventário' && /^F\d+$/.test(e.cell) && e.value!=='não')) inv.getRange(edit.cell).format.fill='#FFF2CC';
  inv.getRange('H11:O18').format.font = {name:'Arial',size:10};
  const notes = wb.worksheets.getItem('Instruções de preenchimento');
  for (const item of layout.appendix) {
    const range = notes.getRange(`B${item.row}:H${item.row}`);
    range.merge();
    range.format.rowHeight = item.height;
    range.format.wrapText = true;
    range.format.verticalAlignment = 'center';
    range.format.font = {name:'Arial',size:10,bold:item.bold};
  }
  wb.recalculate();
  console.log((await wb.inspect({kind:'table',range:"'III. Inventário'!B22:K24",include:'values',tableMaxRows:3,tableMaxCols:10,maxChars:3000})).ndjson);
  console.log((await wb.inspect({kind:'match',searchTerm:'#REF!|#DIV/0!|#VALUE!|#NAME\\?|#N/A|#NUM!|#SPILL!|#CALC!',options:{useRegex:true,maxResults:5},maxChars:1500})).ndjson);
  const preview = await wb.render({sheetName:'III. Inventário',range:'B20:K29',scale:1,format:'png'});
  await fs.writeFile(path.join(here,'after.png'),new Uint8Array(await preview.arrayBuffer()));
  const last = await wb.render({sheetName:'III. Inventário',range:'B30:K37',scale:1,format:'png'});
  await fs.writeFile(path.join(here,'after-last.png'),new Uint8Array(await last.arrayBuffer()));
  for(const [name,range] of [['aerosols','B52:K59'],['end','B78:K85']]){
    const b=await wb.render({sheetName:'III. Inventário',range,scale:1,format:'png'});
    await fs.writeFile(path.join(here,`after-${name}.png`),new Uint8Array(await b.arrayBuffer()));
  }
  const notesPreview = await wb.render({sheetName:'Instruções de preenchimento',range:'B24:H31',scale:1.4,format:'png'});
  await fs.writeFile(path.join(here,'notes.png'),new Uint8Array(await notesPreview.arrayBuffer()));
  const out = await SpreadsheetFile.exportXlsx(wb);
  await out.save(path.join(here,'donor.xlsx'));
}
