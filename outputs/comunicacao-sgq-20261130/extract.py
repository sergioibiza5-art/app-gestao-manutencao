from pathlib import Path
import json, re
import openpyxl
from pypdf import PdfReader

HERE = Path(__file__).parent
ROOT = Path('C:/OneDrive/OneDrive - Oasipor - Medicalwear/6. Qualidade/16. SST/15 - Produtos quimicos - FDS')
paths = [
 '1. Producao/FDS_Acetona.PDF',
 '3. Laboratório/Padrão_ Oxido_Eteleno_48838.pdf',
 '3. Laboratório/TERGITOL-15s9.pdf',
 '3. Laboratório/Toluidine_Blue_O_MTR_CLP1_PT.pdf',
 '3. Laboratório/Polisorbato 80.pdf',
 '3. Laboratório/Meio de Cultura TGE.pdf',
 '3. Laboratório/Silica para dessicador.pdf',
 '3. Laboratório/Meito de Cultura_TSA_Lecithin_tween80.pdf',
 '3. Laboratório/Meio de Cultura TSA.pdf',
 '1. Producao/FDS_Cola D-2820.pdf',
 '3. Laboratório/óleo SDS_48870_P-pt.pdf',
 '1. Producao/FDS_Oleo limpeza HM 2008.pdf',
 '1. Producao/FDS_Óleo limpeza HM 2019.pdf',
 '2. Esterilização/SDS - Carbotil - PT - 24.11.2023.PDF',
 '3. Laboratório/Possíveis produtos/Esporicida - MS1003183_PT02_PT_.pdf',
 '2. Esterilização/MSDS - Ácido sulfúrico - PT - 19.05.2023 - OK Regul+12.7.pdf',
]
source = next((Path.home()/'Desktop').glob('IMPASS0104*2026.xlsx'))
ws = openpyxl.load_workbook(source, data_only=True)['quimicos']
records = []
for i, rel in enumerate(paths):
    path = ROOT/rel
    reader = PdfReader(path)
    pages = [p.extract_text() or '' for p in reader.pages]
    text = '\n'.join(pages)
    (HERE/f'fds-{i+1:02d}.txt').write_text(text, encoding='utf-8')
    record = {'index': i+1, 'sourceRow': i+7, 'name': ws.cell(i+7,1).value, 'reference': ws.cell(i+7,3).value, 'path':str(path), 'pages':pages}
    records.append(record)
    sections = re.split(r'(?im)(?:SECÇÃO|SEÇÃO|SECTION)\s+(?:2|3|4|9|10|15|16)\s*[:.]', text)
    print(f'{i+1:02d} {record["name"]} | {len(pages)} pages | chars {len(text)}')
(HERE/'extracted.json').write_text(json.dumps(records, ensure_ascii=False, indent=2), encoding='utf-8')
