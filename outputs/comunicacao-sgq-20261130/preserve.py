"""Transfer artifact-authored edits without discarding original form controls."""
from pathlib import Path
from copy import deepcopy
from zipfile import ZipFile, ZIP_DEFLATED
from lxml import etree as E
import json
import openpyxl

P = Path(__file__).parent
source = Path.home()/'Desktop/FormularioComunicacao_comp2007V2.xlsx'
ns = {'s':'http://schemas.openxmlformats.org/spreadsheetml/2006/main'}
q = lambda s: '{'+ns['s']+'}'+s
def re_column(address):
    return openpyxl.utils.cell.coordinate_from_string(address)[0]
def named_value(book,prefix):
    return next(book['Backoffice'].cell(r,6).value for r in range(7,59) if str(book['Backoffice'].cell(r,6).value).startswith(prefix))
edits = json.loads((P/'edits.json').read_text(encoding='utf-8'))
layout = json.loads((P/'layout.json').read_text(encoding='utf-8'))
end = layout.get('inventoryEnd',37)
output = P/layout.get('outputName','FormularioComunicacao_2026_16_produtos.xlsx')
with ZipFile(source) as original, ZipFile(P/'donor.xlsx') as donor:
    styles = E.fromstring(original.read('xl/styles.xml'))
    donor_styles = E.fromstring(donor.read('xl/styles.xml'))
    maps = {}
    for kind in ['fonts','fills','borders']:
        dest, src = styles.find('s:'+kind,ns), donor_styles.find('s:'+kind,ns)
        maps[kind] = {}
        for i,node in enumerate(src):
            maps[kind][i] = len(dest)
            dest.append(deepcopy(node))
        dest.set('count',str(len(dest)))
    nums = styles.find('s:numFmts',ns)
    if nums is None:
        nums = E.Element(q('numFmts'))
        styles.insert(0,nums)
    maps['numFmts'] = {}
    next_id = max([163]+[int(n.get('numFmtId')) for n in nums])+1
    src_nums = donor_styles.find('s:numFmts',ns)
    for node in src_nums if src_nums is not None else []:
        copy = deepcopy(node)
        maps['numFmts'][int(node.get('numFmtId'))] = next_id
        copy.set('numFmtId',str(next_id))
        next_id += 1
        nums.append(copy)
    nums.set('count',str(len(nums)))
    for kind in ['cellStyleXfs','cellXfs']:
        dest = styles.find('s:'+kind,ns)
        maps[kind] = {}
        for i,node in enumerate(donor_styles.find('s:'+kind,ns)):
            copy = deepcopy(node)
            for key,group in [('fontId','fonts'),('fillId','fills'),('borderId','borders'),('numFmtId','numFmts')]:
                if key in copy.attrib:
                    old = int(copy.get(key))
                    copy.set(key,str(maps[group].get(old,old)))
            if 'xfId' in copy.attrib:
                copy.set('xfId',str(maps['cellStyleXfs'][int(copy.get('xfId'))]))
            maps[kind][i] = len(dest)
            dest.append(copy)
        dest.set('count',str(len(dest)))
    shared = list(E.fromstring(donor.read('xl/sharedStrings.xml'))) if 'xl/sharedStrings.xml' in donor.namelist() else []
    def convert_cell(node):
        copy = deepcopy(node)
        if 's' in copy.attrib:
            copy.set('s',str(maps['cellXfs'][int(copy.get('s'))]))
        if copy.get('t') == 's':
            item = shared[int(copy.find('s:v',ns).text)]
            for child in list(copy): copy.remove(child)
            copy.set('t','inlineStr')
            inline = E.SubElement(copy,q('is'))
            for child in item: inline.append(deepcopy(child))
        return copy
    changed = {'xl/styles.xml':E.tostring(styles,encoding='UTF-8',xml_declaration=True,standalone=True)}
    for name,index in [('III. Inventário',2),('Instruções de preenchimento',3)]:
        target = f'xl/worksheets/sheet{index}.xml'
        tree = E.fromstring(original.read(target))
        donor_tree = E.fromstring(donor.read(target))
        data = tree.find('s:sheetData',ns)
        donor_data = donor_tree.find('s:sheetData',ns)
        addresses = {e['cell'] for e in edits if e['sheet']==name}
        if index == 2:
            addresses.update(f'{c}{r}' for c in 'BCDEFGHIJK' for r in range(22,end+1))
            addresses.add('H11')
        else:
            addresses.update(f'{c}{v["row"]}' for c in 'BCDEFGH' for v in layout['appendix'])
        for donor_row in donor_data:
            cells = [c for c in donor_row if c.get('r') in addresses]
            if not cells: continue
            row_number = int(donor_row.get('r'))
            row = next((r for r in data if int(r.get('r'))==row_number),None)
            if row is None:
                row = E.SubElement(data,q('row'),r=str(row_number))
            if (index == 2 and 22<=row_number<=end) or (index == 3 and row_number>=24):
                for attr in ['ht','customHeight']:
                    if donor_row.get(attr) is not None: row.set(attr,donor_row.get(attr))
            for cell in cells:
                old = next((c for c in row if c.get('r')==cell.get('r')),None)
                if old is not None: row.remove(old)
                row.append(convert_cell(cell))
            row[:] = sorted(row,key=lambda c:openpyxl.utils.cell.column_index_from_string(re_column(c.get('r'))))
        data[:] = sorted(data,key=lambda r:int(r.get('r')))
        if index == 3:
            merges = tree.find('s:mergeCells',ns)
            for item in layout['appendix']:
                E.SubElement(merges,q('mergeCell'),ref=f'B{item["row"]}:H{item["row"]}')
            merges.set('count',str(len(merges)))
            tree.find('s:dimension',ns).set('ref',f'A1:I{max(v["row"] for v in layout["appendix"])}')
        changed[target] = E.tostring(tree,encoding='UTF-8',xml_declaration=True,standalone=True)
    workbook = E.fromstring(original.read('xl/workbook.xml'))
    calc = workbook.find('s:calcPr',ns)
    if calc is None: calc = E.SubElement(workbook,q('calcPr'))
    calc.set('fullCalcOnLoad','1')
    calc.set('forceFullCalc','1')
    # Extend only the instructions print area to include the requested review.
    names = workbook.find('s:definedNames',ns)
    for defined in names:
        if defined.get('name')=='_xlnm.Print_Area' and defined.get('localSheetId')=='2':
            defined.text=f"'Instruções de preenchimento'!$B$6:$H${max(v['row'] for v in layout['appendix'])}"
    changed['xl/workbook.xml'] = E.tostring(workbook,encoding='UTF-8',xml_declaration=True,standalone=True)
    with ZipFile(output,'w',ZIP_DEFLATED) as out:
        for item in original.infolist():
            out.writestr(deepcopy(item),changed.get(item.filename,original.read(item.filename)))
    with ZipFile(output) as saved:
        assert set(saved.namelist())==set(original.namelist())
        assert saved.testzip() is None
        for item in original.namelist():
            if item not in changed: assert original.read(item)==saved.read(item),item
    print('Preserved',len(original.namelist())-len(changed),'package parts unchanged')

final = openpyxl.load_workbook(output,data_only=False)
for edit in edits:
    actual = final[edit['sheet']][edit['cell']].value
    assert actual==edit['value'] or (edit['value']=='' and actual is None),edit
assert all(final['III. Inventário'][f'E{r}'].value is None for r in range(22,end+1))
assert sum(bool(final['III. Inventário'][f'B{r}'].value) for r in range(22,end+1))==end-21
print('Verified',len(edits),'edited values/formulas; quantities remain blank')
print(output.resolve())
