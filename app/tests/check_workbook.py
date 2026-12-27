"""Second, separate check of the BOQ workbook. It reads the .xlsx itself, works out every formula with its own small
evaluator, and compares the results with the numbers stored in the file and with the calculator's result file.
Usage: python tests/check_workbook.py <workbook.xlsx> <results.json>. Prints counts and yes/no only."""
import sys, pathlib
sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1] / 'extract'))
from quiet import count
import json, math, re, zipfile
import xml.etree.ElementTree as ET

NS = {'m': 'http://schemas.openxmlformats.org/spreadsheetml/2006/main', 'r': 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'}
failed = 0
def say(name, ok):
    global failed
    failed += not ok
    print('PASS' if ok else 'FAIL', name)

complete = zipfile.is_zipfile(sys.argv[1]) and zipfile.ZipFile(sys.argv[1]).testzip() is None
say('the file is a complete workbook', complete)
if not complete: sys.exit(1)
book = zipfile.ZipFile(sys.argv[1])
results = json.load(open(sys.argv[2], encoding='utf8'))

def number(col):
    n = 0
    for ch in col: n = n * 26 + ord(ch) - 64
    return n
stored, formulas, links = {}, {}, []
root = ET.fromstring(book.read('xl/workbook.xml'))
names = [s.get('name') for s in root.find('m:sheets', NS)]
for i, name in enumerate(names, 1):
    sheet = ET.fromstring(book.read(f'xl/worksheets/sheet{i}.xml'))
    for c in sheet.iter('{%s}c' % NS['m']):
        col, row = re.match(r'([A-Z]+)(\d+)', c.get('r')).groups()
        key = (name, number(col), int(row))
        f, v, t = c.find('m:f', NS), c.find('m:v', NS), c.find('m:is/m:t', NS)
        stored[key] = t.text if t is not None else None if v is None else v.text if c.get('t') == 'str' else float(v.text)
        if f is not None: formulas[key] = f.text
    links += [h.get('location') for h in sheet.iter('{%s}hyperlink' % NS['m'])]

# A small formula language: numbers, text, + - * /, comparison, ranges and seven functions.
TOKEN = re.compile(r"\s*(?:(\d+\.?\d*(?:E-?\d+)?)|\"([^\"]*)\"|((?:'(?:[^']|'')+'!)?\$?[A-Z]{1,3}\$?\d+(?::\$?[A-Z]{1,3}\$?\d+)?)|([A-Z]+)(?=\()|([-+*/(),=<>]))")
known = {}
def cell(key):
    if key not in formulas: return stored.get(key)
    if key not in known: known[key] = Parser(formulas[key], key[0]).run()
    return known[key]
class Parser:
    def __init__(self, text, sheet):
        self.sheet, self.items, at = sheet, [], 0
        while at < len(text):
            m = TOKEN.match(text, at)
            if not m: raise ValueError('formula not understood')
            self.items.append((m.lastindex, m.group(m.lastindex))); at = m.end()
        self.at = 0
    def peek(self): return self.items[self.at] if self.at < len(self.items) else (0, '')
    def take(self): self.at += 1; return self.items[self.at - 1]
    def run(self):
        v = self.compare()
        if self.at != len(self.items): raise ValueError('formula not finished')
        return v
    def compare(self):
        a = self.add()
        while self.peek()[0] == 5 and self.peek()[1] in '<=>':
            op = self.take()[1]; b = self.add(); a = {'<': a < b, '>': a > b, '=': a == b}[op]
        return a
    def add(self):
        a = self.multiply()
        while self.peek()[0] == 5 and self.peek()[1] in '+-':
            op = self.take()[1]; b = self.multiply(); a = a + b if op == '+' else a - b
        return a
    def multiply(self):
        a = self.unit()
        while self.peek()[0] == 5 and self.peek()[1] in '*/':
            op = self.take()[1]; b = self.unit(); a = a * b if op == '*' else a / b
        return a
    def unit(self):
        kind, text = self.take()
        if kind == 1: return float(text)
        if kind == 2: return text
        if kind == 3: return self.reference(text)
        if kind == 4:
            self.take(); args = []
            while self.peek()[1] != ')' or self.peek()[0] != 5:
                args.append(self.compare())
                if self.peek() == (5, ','): self.take()
            self.take()
            return FUNCTIONS[text](*args)
        if text == '(':
            v = self.compare(); self.take(); return v
        if text == '-': return -self.unit()
        raise ValueError('formula not understood')
    def reference(self, text):
        sheet, _, area = text.rpartition('!')
        sheet = sheet[1:-1].replace("''", "'") if sheet else self.sheet
        ends = [(number(c), int(r)) for c, r in re.findall(r'\$?([A-Z]+)\$?(\d+)', area)]
        if len(ends) == 1: return cell((sheet, *ends[0]))
        (c0, r0), (c1, r1) = ends
        return [cell((sheet, c, r)) for r in range(r0, r1 + 1) for c in range(c0, c1 + 1)]
def flat(args): return [x for a in args for x in (a if isinstance(a, list) else [a])]
def sumifs(values, *tests):
    keep = [True] * len(values)
    for column, want in zip(tests[::2], tests[1::2]): keep = [k and v == want for k, v in zip(keep, column)]
    return math.fsum(v for v, k in zip(values, keep) if k and isinstance(v, float))
FUNCTIONS = {
    'SUM': lambda *a: math.fsum(x for x in flat(a) if isinstance(x, float)), 'SUMIFS': sumifs,
    'COUNTIFS': lambda first, *rest: sumifs([1.0] * len(first), first, *rest),
    'COUNTIF': lambda column, want: float(sum(v == want for v in column)), 'COUNTA': lambda *a: float(sum(x not in (None, '') for x in flat(a))),
    'ROUNDUP': lambda x, places: float(math.ceil(x) if x > 0 else math.floor(x)), 'MAX': lambda *a: max(a), 'ABS': abs, 'IF': lambda test, a, b: a if test else b,
}
near = lambda a, b, allowed=1e-6: a == b if isinstance(b, str) or isinstance(a, str) else abs((a or 0) - (b or 0)) <= allowed

wrong = [k for k in formulas if not near(cell(k), stored[k], 1e-3)]
print('     formulas worked out again', count(formulas), '| different from the stored value', count(wrong))
say('every formula gives the value stored in the file', bool(formulas) and not wrong)

heads = {stored.get(('Calculations', c, 4)): c for c in range(1, 25)}
lines = [r for (s, c, r) in stored if s == 'Calculations' and c == 1 and r > 4]
at = lambda r, name: cell(('Calculations', heads[name], r))
engine = [(m['id'], g) for m in results['members'] for g in m['groups']]
say('there is one line for each bar group of the calculator', len(lines) == len(engine))
pairs = list(zip(sorted(lines), engine))
say('each line belongs to the same member and bars, with the same number, length and kg', all(
    at(r, 'Member') == m and at(r, 'Bars') == g['role'] and (g['kg'] is None or g['bars'] is None or (near(at(r, 'Number of bars'), g['bars']) and near(at(r, 'Cutting length, mm'), g['cutLengthMm'], 1e-2) and near(at(r, 'kg'), g['kg'], 1e-3))) for r, (m, g) in pairs))
unknown = [r for r in lines if at(r, 'Basis') == 'Unknown']
say('every group without a mass is marked Unknown and has no kg', sorted(unknown) == [r for r, (_, g) in pairs if g['kg'] is None] and all(at(r, 'kg') is None for r in unknown))
say('every estimated group is marked Estimated', [r for r in sorted(lines) if at(r, 'Basis') == 'Estimated'] == [r for r, (_, g) in pairs if g['kg'] is not None and g['estimated']])
print('     lines', count(lines), '| unknown', count(unknown), '| estimated', count([r for r in lines if at(r, 'Basis') == 'Estimated']))
say('every line names a drawing sheet and a PDF page', all(re.search(r'p\.\d', at(r, 'Drawing reference (PDF page)') or '') for r in lines))
# Totals added up here from the lines, not taken from any total in the file.
own = {}
for r in lines:
    if isinstance(at(r, 'kg'), float):
        for key in ('total', at(r, 'Category').lower(), at(r, 'Bar')): own[key] = own.get(key, 0) + at(r, 'kg')
say('the total equals the calculator', near(own['total'], results['total']['knownKg'], 1e-2))
say('each category equals the calculator', all(near(own.get(k, 0), v['knownKg'], 1e-2) for k, v in results['byKind'].items()))
say('each diameter equals the calculator', all(near(own.get(float(d), 0), kg, 1e-2) for d, kg in results['total']['byDiameter'].items()))
say('the reconciliation sheet reports no difference', all(cell(('Reconciliation', 5, r)) == 'OK' for (s, c, r) in stored if s == 'Reconciliation' and c == 5 and r > 4))
say('links inside the workbook lead to existing sheets', all(l is None or l.split('!')[0].strip("'") in names for l in links))
if 'revision' in results: say('the workbook states the revision of the saved review', any(isinstance(v, str) and f"Revision {results['revision']}, exported" in v for (s, _, _), v in stored.items()))
external = [n for n in book.namelist() if 'worksheets/_rels' in n]
text = ' '.join(book.read(n).decode('utf8') for n in book.namelist())
say('there is no link to a file on this computer', not re.search(r'file:|[A-Za-z]:\\|Users[\\/]', text) and all(b'https://' in book.read(n) for n in external))
say('no formula or text is longer than Excel allows', max(map(len, formulas.values())) < 8192 and max(len(v) for v in stored.values() if isinstance(v, str)) < 32767)
sys.exit(1 if failed else 0)
