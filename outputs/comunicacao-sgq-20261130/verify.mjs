import fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {FileBlob,SpreadsheetFile} from '@oai/artifact-tool';
const p=path.dirname(fileURLToPath(import.meta.url));
const w=await SpreadsheetFile.importXlsx(await FileBlob.load(path.join(p,'FormularioComunicacao_2026_preenchido_rascunho.xlsx')));
console.log((await w.inspect({kind:'table',range:"'III. Inventário'!E12:F18",include:'values',tableMaxRows:7,tableMaxCols:2,maxChars:1500})).ndjson);
// Visual-only copy: bound legacy array calculations, without exporting changes.
const inv=w.worksheets.getItem('III. Inventário');
inv.getRange('L25:AA1121').clear({applyTo:'contents'});
for(let row=22;row<=24;row++)for(const col of ['L','M','N','O','P','Q','R','S']){
 const c=inv.getRange(`${col}${row}`);
 c.formulas=[[c.formulas[0][0].replace(/\$([HIJK])\$22:\$[HIJK]\$1121/g,`$$$1${row}`)]];
}
for(const [file,sheetName,range] of [['final-summary.png','III. Inventário','B9:O18'],['final-source.png','Instruções de preenchimento','B34:H41']]){
 const blob=await w.render({sheetName,range,scale:1,format:'png'});
 await fs.writeFile(path.join(p,file),new Uint8Array(await blob.arrayBuffer()));
}
