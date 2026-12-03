from pathlib import Path
import json, re
import openpyxl

P = Path(__file__).parent
records = json.loads((P/'extracted.json').read_text(encoding='utf-8'))
template = Path.home()/'Desktop/FormularioComunicacao_comp2007V2.xlsx'
book = openpyxl.load_workbook(template)
named = {str(book['Backoffice'].cell(r,6).value).split('.')[0]:book['Backoffice'].cell(r,6).value for r in range(7,59)}
edits = []
def put(sheet, cell, value, formula=False):
    edits.append({'sheet':sheet,'cell':cell,'value':value,'formula':formula})

inv = 'III. Inventário'
relevant_rows = [
    ['Acetona', 'Líquido', None, None, 'não', 'P5c', None, 'P5c', None, None],
    ['ÓXIDO DE ETILENO, 1X1ML, 50000UG/ML EM MEOH (Supelco 48838)', 'Líquido', None, None, named['22'], 'H2; H3; P5c', 'H2', 'P5c', None, None],
    ['CARBOTIL 90 (90% óxido de etileno; 10% CO2)', 'Gás liquefeito', None, None, named['20'], 'H2; P2', 'H2', 'P2', None, None],
]
states = ['Líquido','Líquido','Líquido','Sólido','Líquido','Sólido','Sólido','Sólido','Sólido','Sólido','Líquido','Líquido','Líquido','Gás liquefeito','Líquido','Líquido']
rows = []
for i, record in enumerate(records):
    if i in [0,1,13]:
        rows.append(relevant_rows[{0:0,1:1,13:2}[i]])
    else:
        rows.append([record['name'].replace('\n',' '),states[i],None,None,'não','Sem classificação Seveso aplicável',None,None,None,None])
for row, values in enumerate(rows,22):
    for col, value in enumerate(values,2):
        if value is not None: put(inv,f'{openpyxl.utils.get_column_letter(col)}{row}',value)
put(inv,'H11', 'RASCUNHO - NÃO SUBMETER\nOs 16 produtos da matriz estão na tabela. Em 13 não foi identificada classificação Seveso aplicável nas FDS; não lhes foram atribuídas categorias H/P/E/O.\nQuantidades máximas e armazenagem por confirmar. Designações das misturas (linhas 23 e 35): propostas para validação HSA, nota 2 do anexo I. H3 do padrão está em G23; H23 usa H2 (menor limiar).\nVer conferência das 16 FDS na folha Instruções de preenchimento. Não foi concluído o enquadramento do estabelecimento.')
put(inv,'E12','=IF(COUNT($E$22:$E$37)<16,"Pendente - quantidades",Backoffice!$T$15)',True)
for address in ['E16','F16','E17','F17','E18','F18']:
    original = book[inv][address].value
    put(inv,address,f'=IF(COUNT($E$22:$E$37)<16,"Pendente",{original[1:]})',True)

decisions = {
 1: ('Incluído na linha 22: P5c. Substância designada: não. FDS secções 2 e 15: H225; H319; H336; EUH066. P5c pressupõe as condições da FDS; validar condições reais de processo.', '20/11/2024'),
 2: ('Incluído na linha 23: H2 (H331), H3 (H370) e P5c (H225). Proposta: 22. Metanol, a validar por HSA (mistura; nota 2). A FDS indica metanol 90-100% e EO 5-10%; não tratar como EO puro nem duplicar a massa em duas linhas. Limiares e equiparação da mistura exigem confirmação.', '14/04/2023'),
 3: ('Não incluído: H315 e H318 não correspondem às categorias H/P/E/O do anexo I, nas condições documentadas. FDS secção 2.', '06/03/2024'),
 4: ('Não incluído: sem classificação de perigo indicada na secção 2; secção 15 indica Seveso não aplicável. Confirmar os campos de classificação visualmente na FDS.', '29/09/2023'),
 5: ('Não incluído: não classificado como perigoso na FDS secção 2.', '06/01/2025'),
 6: ('Não incluído: mistura não classificada como perigosa na FDS secção 2.', '02/01/2025'),
 7: ('Não incluído: mistura não classificada na secção 2. H315/H319 na secção 3 referem-se a componentes e não à classificação do produto.', '12/01/2025'),
 8: ('Não incluído: mistura não classificada como perigosa na FDS secção 2.', '06/05/2025'),
 9: ('Não incluído: mistura não classificada como perigosa na FDS secção 2.', '04/01/2025'),
 10: ('Não incluído: não classificado como perigoso (secção 2); Seveso não relevante (secção 15). Risco térmico do adesivo quente deve continuar na avaliação de risco do trabalho.', None),
 11: ('Não incluído: Divinol HLP ISO 46, artigo 48870, não classificado como perigoso (secção 2). Foi usada a FDS do produto correto, e não a de ANDEROL 555.', '19/02/2025'),
 12: ('Não incluído: não classificado como perigoso (secção 2); Seveso não relevante (secção 15).', '23/08/2022'),
 13: ('Não incluído: H335 (STOT SE 3) e EUH066 na secção 2; não é H3 (STOT SE 1). Secção 15: Seveso não relevante. H225/H226 da secção 3 pertencem a componentes.', '28/11/2023'),
 14: ('Incluído na linha 24: H2 (H331) e P2 (H220). Proposta: 20. Óxido de etileno, a validar por HSA (mistura de EO 90% com CO2 10%; nota 2). Massa a declarar: da mistura, não multiplicada automaticamente por 90%.', '24/11/2023'),
 15: ('Não incluído: mistura não classificada na secção 2. Foi usada a FDS completa (PT02, 10 páginas), não apenas o resumo de segurança PT03 de 1 página.', '24/01/2024'),
 16: ('Não incluído: H290 e H314 (secção 2) não bastam para o enquadramento nas categorias Seveso indicadas. Não confundir ácido sulfúrico com trióxido de enxofre designado.', '19/05/2023'),
}
sheet = 'Instruções de preenchimento'
appendix = []
def block(row,text,height=35,bold=False):
    put(sheet,f'B{row}',text)
    appendix.append({'row':row,'height':height,'bold':bold})
block(24,'CONFERÊNCIA DOS PRODUTOS DA MATRIZ - 30/11/2026',26,True)
block(25,'Rascunho: faltam quantidades máximas simultâneas, tipo real de armazenagem e dados do operador/estabelecimento. A matriz recebida tem a folha quimicos sem quantidades e cabeçalhos de quantidade/consumo ainda com 2025. Não foram usados consumos anuais nem stocks atuais como máximos.',58)
block(26,'Âmbito: apenas os 16 produtos das linhas A7:A22 da folha quimicos da matriz fornecida. Não constitui inventário completo de todas as substâncias existentes na fábrica. Outros produtos, combustíveis, gases, resíduos e condições de processo devem ser verificados pelo HSA.',58)
block(27,'Coluna F: substâncias designadas da parte 2. Coluna G: códigos Seveso da parte 1. Colunas H:K: categorias por secção; quando duas categorias partilham a secção usa-se a de menor limiar. As misturas com substância designada exigem validação da nota 2; não aplicar a designação só pelo nome comercial.',58)
block(28,'Quantidades: preencher E22:E37 em toneladas. Se o máximo vier em kg: dividir por 1000. Se vier em litros: usar densidade da FDS do produto (kg/L) e dividir por 1000. Para gases, fornecer preferencialmente massa; não converter volume de gás sem condições de referência.',58)
block(29,'Os resultados automáticos, mesmo depois de preenchidas as quantidades, são preliminares até validação técnica das misturas, das condições de processo e da completude do inventário. O modelo original foi preservado; não foi emitida conclusão de enquadramento legal.',47)
block(30,'Referências: DL 150/2015, anexo I, partes 1 e 2 e notas 2, 3 e 6; Guia APA de verificação do enquadramento (secções 1.1 a 1.4).',35)
block(31,'https://diariodarepublica.pt/dr/detalhe/decreto-lei/150-2015-69951097\nhttps://apambiente.pt/sites/default/files/_SNIAMB_Prevencao_gestao_riscos/PAG/Guia_enquadramento_PAG_DL150_2015.pdf',47)
for i, record in enumerate(records):
    n = record['index']
    decision, date = decisions[n]
    if n == 14: decision = decision.replace('linha 24','linha 35')
    if decision.startswith('Não incluído:'):
        decision = f'Listado na linha {n+21}, sem categoria Seveso atribuída: ' + decision[len('Não incluído: '):]
    if date is None:
        t = '\n'.join(record['pages'])
        match = re.search(r'Revisão:\s*(\d{2}/\d{2}/\d{4})',t)
        date = match.group(1) if match else 'Consultar FDS'
    row = 34+i*4
    block(row, f'{n:02d}. {record["name"].replace(chr(10)," ")} | Matriz: quimicos!A{record["sourceRow"]}',32,True)
    block(row+1,decision,72 if n in [2,14] else 50)
    block(row+2,f'FDS revista em {date}. Fonte: {record["path"]}',65)
    block(row+3,'',8)
(P/'edits.json').write_text(json.dumps(edits,ensure_ascii=False,indent=2),encoding='utf-8')
(P/'layout.json').write_text(json.dumps({'appendix':appendix},ensure_ascii=False,indent=2),encoding='utf-8')
print('Prepared',len(edits),'cells; 16 inventory products; 16 FDS review records')
