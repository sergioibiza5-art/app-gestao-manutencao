from pathlib import Path
import ast, json, re, unicodedata
import openpyxl
from pypdf import PdfReader

P=Path(__file__).parent
source=Path.home()/'Desktop/Cópia de IMPASS0104.00 – Matriz de consumos 2026.xlsx'
ws=openpyxl.load_workbook(source,data_only=True)['quimicos']
old=json.loads((P/'extracted.json').read_text(encoding='utf-8'))
extra=json.loads((P.parent/'chem2026/extracted.json').read_text(encoding='utf-8'))
norm=lambda s: re.sub(r'\s+',' ',unicodedata.normalize('NFC',str(s)).casefold()).strip()
byname={norm(r['name']):r for r in old+extra}
byname[norm('Acetona de limpeza 1L')]=old[0]
template=openpyxl.load_workbook(Path.home()/'Desktop/FormularioComunicacao_comp2007V2.xlsx')
named={str(template['Backoffice'].cell(r,6).value).split('.')[0]:template['Backoffice'].cell(r,6).value for r in range(7,59)}
tree=ast.parse((P/'prepare.py').read_text(encoding='utf-8'))
decisions=ast.literal_eval(next(n.value for n in tree.body if isinstance(n,ast.Assign) and any(isinstance(t,ast.Name) and t.id=='decisions' for t in n.targets)))
oldstates=['Líquido','Líquido','Líquido','Sólido','Líquido','Sólido','Sólido','Sólido','Sólido','Sólido','Líquido','Líquido','Líquido','Gás liquefeito','Líquido','Líquido']
edits=[]; appendix=[]; records=[]
def put(sheet,cell,value,formula=False):edits.append(dict(sheet=sheet,cell=cell,value=value,formula=formula))
def block(row,text,height=50,bold=False):
    put('Instruções de preenchimento',f'B{row}',text)
    appendix.append(dict(row=row,height=height,bold=bold))
inv='III. Inventário'
for row in range(8,72):
    name=ws.cell(row,1).value
    assert name and norm(name) in byname,name
    rec=byname[norm(name)]; oldrec=norm(rec['name']) in {norm(r['name']) for r in old}
    text=''
    if rec.get('path'):
        pages=[page.extract_text() or '' for page in PdfReader(rec['path']).pages]
        text='\n'.join(pages)
    hazards=str(ws.cell(row,12).value or '')
    dest=row+14
    h=p=e=o=None; designation='não'; classification='Sem classificação Seveso aplicável'
    detail=''; state=None
    if oldrec:
        n=next(r['index'] for r in old if norm(r['name'])==norm(rec['name']))
        state=oldstates[n-1]
        detail=decisions[n][0]
        detail=re.sub(r'Incluído na linha \d+:',f'Listado na linha {dest}:',detail)
        detail=detail.replace('Não incluído:','Sem categoria Seveso atribuída:')
        if n==1: p='P5c'
        if n==2: h='H2';p='P5c';designation=named['22']
        if n==14: h='H2';p='P2';designation=named['20']
        if n in [1,2,14]: classification='; '.join(x for x in [h,'H3' if n==2 else None,p] if x)
        if n==9: detail+=' A célula J10 da nova matriz indica H412 para TSA, mas a FDS consultada não classifica a mistura; a divergência deve ser corrigida/validada na origem.'
        if n==1: detail+=' A nova matriz indica data FDS 30/06/2025, diferente da FDS consultada (20/11/2024); confirmar a versão mais recente antes de submeter.'
    else:
        index=rec['index']
        categories=sorted(set(re.findall(r'\b(?:P3[ab]|P5c)\b',text)))
        if 'H222' in hazards:
            p=next(iter(categories),None)
            state='Gás liquefeito'
            detail='Aerossol: categoria P3 retirada da secção 15 da FDS. Estado físico do modelo limitado às opções existentes; produto em recipiente pressurizado, com fase líquida/propulsor; validar a designação física no estabelecimento.'
            if not p: classification='A confirmar - categoria do aerossol'
        elif 'H225' in hazards or 'H226' in hazards:
            p='P5c';state='Líquido'
            detail='P5c proposto pela classificação de líquido inflamável H225/H226, sujeito à confirmação das condições reais de processo e da FDS.'
        if 'H410' in hazards or 'H400' in hazards: e='E1'
        elif 'H411' in hazards: e='E2'
        if state is None:
            state='Sólido' if index in [11,18,20,21] else 'Líquido'
        if rec.get('path'):
            detail+=' Advertências do produto na matriz: '+hazards+'. Fonte: secções 2, 9 e 15 da FDS; códigos de componentes não foram promovidos automaticamente a classificação do produto.'
            if '18' in text[-12000:] and 'H222' in hazards:
                detail+=' Eventuais substâncias designadas listadas como componentes não foram atribuídas automaticamente ao aerossol completo; validar com HSA.'
        else:
            detail+=' FDS específica não localizada. Os códigos da matriz não substituem a consulta à FDS. Não foi usada a FDS de glicerina como se fosse vaselina.'
            classification='A confirmar - FDS em falta'
            if index==0: classification='P5c proposto - confirmar FDS'
            state='Líquido'
        if h or p or e or o:
            if 'confirmar' not in classification: classification='; '.join(x for x in [h,p,e,o] if x)
        if index==7:
            classification='P5c proposto - confirmar FDS'
            detail+=' Divergência: H226 na secção 2 e indicação N/A para Seveso na secção 15; validar tecnicamente antes de concluir.'
    vals=[name.replace('\n',' '),state,None,None,designation,classification,h,p,e,o]
    for col,value in enumerate(vals,2):
        if value is not None:put(inv,f'{openpyxl.utils.get_column_letter(col)}{dest}',value)
    bought='Sem quantidade de compras preenchida.'
    if ws.cell(row,17).value is not None:
        bought=f'Compras até 30/10/2026 (não são máximo armazenado): {ws.cell(row,13).value} {ws.cell(row,14).value} x {ws.cell(row,15).value}; total {ws.cell(row,17).value} {ws.cell(row,16).value}.'
    records.append(dict(name=name,row=dest,sourceRow=row,detail=detail,path=rec.get('path'),bought=bought,classification=classification))

put(inv,'H11','RASCUNHO - NÃO SUBMETER\n64 produtos da nova matriz listados. Quantidades de compras até 30/10/2026 não usadas como máximos armazenados. Colunas D/E por confirmar.\nCategorias propostas, FDS em falta e divergências estão identificadas na conferência. As misturas e condições de processo exigem validação HSA.\nOs produtos sem classificação Seveso aplicável permanecem listados, sem categorias H/P/E/O atribuídas. Não foi concluído o enquadramento do estabelecimento.')
guard='OR(COUNT($E$22:$E$85)<64,COUNTIF($G$22:$G$85,"*confirmar*")>0)'
put(inv,'E12',f'=IF({guard},"Pendente - dados",Backoffice!$T$15)',True)
for address in ['E16','F16','E17','F17','E18','F18']:
    put(inv,address,f'=IF({guard},"Pendente",{template[inv][address].value[1:]})',True)
block(24,'CONFERÊNCIA DA NOVA MATRIZ - 64 PRODUTOS - 30/11/2026',26,True)
block(25,'Fonte: '+str(source)+'. Folha quimicos, linhas 8 a 71. Compras acumuladas até 30/10/2026, conforme confirmação do utilizador; não correspondem à quantidade máxima simultânea no estabelecimento.',58)
block(26,'Âmbito: todos os 64 produtos da matriz estão na tabela principal. Os produtos sem categoria Seveso identificada mantêm H/P/E/O em branco. Isto não significa ausência de outros perigos CLP. Este levantamento não demonstra que foram inventariadas todas as substâncias, gases, combustíveis, resíduos ou processos do estabelecimento.',58)
block(27,'Coluna F: substâncias designadas da parte 2. Coluna G: categorias Seveso; H:K distribuem as categorias por secção. As designações de misturas e as condições de processo têm de ser confirmadas por HSA. Não atribuir automaticamente a um produto a categoria de um dos seus componentes.',58)
block(28,'Preencher E22:E85 com máximos armazenados em toneladas, não compras. Converter kg dividindo por 1000; para litros usar a densidade da FDS do produto, sem igualar litros a kg. Para aerossóis, usar massa líquida total do conteúdo (incluindo propulsor), não a lata; volumes de embalagem não permitem obter a massa sem dados adicionais.',72)
block(29,'Faltam máximos, armazenagem e dados do operador/estabelecimento. FDS específicas em falta: ALCOOL GEL e Vaselina líquida Lacrilar. Há divergências de dados na matriz/FDS, indicadas abaixo. Resultado de enquadramento permanece pendente; requer validação técnica antes de submissão.',58)
block(30,'Referências: DL 150/2015, anexo I, partes 1 e 2 e notas 2, 3, 6 e 11; Guia APA para verificação do enquadramento.',35)
block(31,'https://diariodarepublica.pt/dr/detalhe/decreto-lei/150-2015-69951097\nhttps://apambiente.pt/sites/default/files/_SNIAMB_Prevencao_gestao_riscos/PAG/Guia_enquadramento_PAG_DL150_2015.pdf',47)
for i,rec in enumerate(records):
    row=34+i*5
    block(row,f'{i+1:02d}. {rec["name"].replace(chr(10)," ")} | Matriz A{rec["sourceRow"]} -> Inventário B{rec["row"]}',32,True)
    block(row+1,rec['detail'],130)
    block(row+2,rec['bought'],42)
    block(row+3,'FDS: '+str(rec['path'] or 'Não localizada; confirmar fornecedor e documento específico.'),65)
    block(row+4,'',8)
(P/'edits.json').write_text(json.dumps(edits,ensure_ascii=False,indent=2),encoding='utf-8')
(P/'layout.json').write_text(json.dumps(dict(appendix=appendix,inventoryEnd=85,outputName='FormularioComunicacao_2026_64_produtos.xlsx'),ensure_ascii=False,indent=2),encoding='utf-8')
(P/'review64.json').write_text(json.dumps(records,ensure_ascii=False,indent=2),encoding='utf-8')
print('Prepared',len(records),'products. Category review:')
for rec in records: print(rec['row'],rec['name'].replace('\n',' '),rec['classification'])
