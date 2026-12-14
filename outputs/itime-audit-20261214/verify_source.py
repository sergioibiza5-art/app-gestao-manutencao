from html.parser import HTMLParser
from pathlib import Path
from datetime import datetime, date, time
import json
import re
from openpyxl import load_workbook

ROOT = Path(r"C:\OneDrive\OneDrive - Oasipor - Medicalwear\9. Produção\4. RH\Ponto iTime")
OUT = Path("outputs/itime-audit-20261214")

def clean(value):
    return re.sub(r"\s+", " ", str(value or "")).strip()

class Tables(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.rows, self.row, self.cell = [], None, None
    def handle_starttag(self, tag, attrs):
        if tag == "tr": self.row = []
        elif tag in ("td", "th") and self.row is not None: self.cell = []
        elif tag == "br" and self.cell is not None: self.cell.append(" ")
    def handle_endtag(self, tag):
        if tag in ("td", "th") and self.cell is not None:
            self.row.append(clean("".join(self.cell)))
            self.cell = None
        elif tag == "tr" and self.row is not None:
            self.rows.append(self.row)
            self.row = None
    def handle_data(self, data):
        if self.cell is not None: self.cell.append(data)

def typed_clock(value):
    if value is None: return ""
    if isinstance(value, (time, datetime)): return value.strftime("%H:%M")
    if isinstance(value, (int,float)) and 0 <= value < 1:
        minutes = round(value * 1440)
        return f"{minutes//60:02}:{minutes%60:02}"
    return clean(value)

def typed_date(value):
    if isinstance(value, (date, datetime)): return value.strftime("%Y-%m-%d")
    if re.fullmatch(r"20\d{2}-\d{2}-\d{2}", clean(value)): return clean(value)
    match = re.match(r"^\*?\s*(\d{2})[/-](\d{2})[/-](20\d{2})", clean(value))
    return f"{match[3]}-{match[2]}-{match[1]}" if match else None

independent = {}
stats = []
for path in sorted(ROOT.glob("*/*")):
    if path.suffix.lower() not in (".htm", ".html", ".xlsx") or "Obsoleto" in path.parts: continue
    rows = []
    if path.suffix.lower() in (".htm", ".html"):
        blob = path.read_bytes()
        if blob.startswith(b"\xff\xfe"): text = blob.decode("utf-16")
        else:
            declared = re.search(br"charset\s*=\s*[\"']?([a-zA-Z0-9_-]+)", blob[:4096])
            encoding = declared[1].decode() if declared else "utf-8"
            try: text = blob.decode(encoding)
            except UnicodeDecodeError: text = blob.decode("cp1252")
        parser = Tables()
        parser.feed(text)
        rows = parser.rows
    else:
        book = load_workbook(path, read_only=True, data_only=True)
        for sheet in book:
            sheet.reset_dimensions()
            rows.extend(list(sheet.iter_rows(min_col=1, max_col=13, values_only=True)))
        book.close()
    code = None
    flat = False
    count = 0
    for row in rows:
        if not row: continue
        if clean(row[0]).upper() in ("NUMERO", "NÚMERO") and clean(row[1]).upper() == "NOME": flat = True; continue
        if flat:
            code = clean(row[0]); day = typed_date(row[2]); punches = row[3:11]
        else:
            identity = re.match(r"^([A-Za-z0-9._]+)\s*-\s*[^|]+", clean(row[0]))
            if identity and not typed_date(row[0]): code = identity[1]
            day = typed_date(row[0]); punches = row[1:9]
        if not day: continue
        assert code and len(punches) == 8, (path, row)
        key = code + ":" + day
        assert key not in independent, key
        independent[key] = [typed_clock(value) for value in punches]
        count += 1
    stats.append({"file": str(path), "rows": count})

app_rows = json.loads((OUT/"source-punches.json").read_text(encoding="utf-8"))
app = {row["code"]+":"+row["day"]:row["punches"] for row in app_rows}
differences = [{"key": key, "independent": independent.get(key), "application": app.get(key)} for key in independent.keys() | app.keys() if independent.get(key) != app.get(key)]
report = {"independentRows": len(independent), "applicationRows":len(app), "differences":differences, "files":stats}
(OUT/"source-verification.json").write_text(json.dumps(report,indent=2,ensure_ascii=False),encoding="utf-8")
print(json.dumps({**report,"differences":differences[:6]},ensure_ascii=False))
assert not differences, f"{len(differences)} parser differences"
