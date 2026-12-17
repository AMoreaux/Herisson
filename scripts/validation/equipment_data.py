"""Rebuild equipment_data.json from two unmodified public CC BY 4.0 workbooks.
python3 equipment_data.py data.xlsx Metabolic.xlsx

Brill & Kram, doi:10.5281/zenodo.4397482, transition speed sheet.
Coifman, Riemer & Kram, doi:10.17632/b92bpvp4xd.2, Processed Data/Metabolic.xlsx.
Only the preferred speed and relative foot-loading observations are retained.
"""
import hashlib
import json
from pathlib import Path
import sys
import xml.etree.ElementTree as ET
import zipfile


def rows(path, digest, number):
    if hashlib.sha256(path.read_bytes()).hexdigest() != digest:
        raise ValueError(f'Unexpected workbook {path.name}')
    with zipfile.ZipFile(path) as book:
        sheet = ET.fromstring(book.read(f'xl/worksheets/sheet{number}.xml'))
        strings = [''.join(t.itertext()) for t in ET.fromstring(book.read('xl/sharedStrings.xml'))]
    for row in sheet.findall('.//{*}row')[1:]:
        cols = {}
        for cell in row:
            value = cell.findtext('{*}v')
            if value:
                cols[cell.get('r')[0]] = strings[int(value)] if cell.get('t') == 's' else value
        if 'A' in cols:
            yield cols


def extract(walk, shoes):
    groups = {i: {} for i in (0, 5, 10, 15)}
    for row in rows(walk, 'e942fd09a87fbb71fd82da3fc6dea49ac986df893b7e939072ef9451a8e3c7d9', 2):
        group = groups[int(row['B'])]
        if row['A'] in group:
            raise ValueError('Duplicate transition')
        group[row['A']] = float(row['C'])
    feet = {}
    for row in rows(shoes, 'd23b94df49fd0c70699e6238d276033f4193578b28f702985251e771341041d2', 1):
        if row['G'] == 'FT' and abs(float(row['H']) - 0.3) < 1e-6:
            if row['A'] in feet:
                raise ValueError('Duplicate foot trial')
            feet[row['A']] = round(100 * (float(row['J']) - 1), 6)
    if len(feet) != 14:
        raise ValueError('Incomplete foot trials')
    return {'foot300_pct': sorted(feet.values()),
            'transition_mps': [[g[str(i)] for i in range(1, 11)] for g in groups.values()]}


if __name__ == '__main__':
    data = extract(Path(sys.argv[1]), Path(sys.argv[2]))
    Path(__file__).with_name('equipment_data.json').write_text(json.dumps(data, indent=2)+'\n')
