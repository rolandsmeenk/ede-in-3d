"""Write the Ede-only spatial comparison as a standalone report and machine-readable CSV."""
import csv

NAMES = {
    'alder': 'els', 'apple': 'appel', 'ash': 'es', 'beech': 'beuk', 'birch': 'berk',
    'black-locust': 'robinia', 'cherry': 'kers', 'columnar-poplar': 'zuilpopulier',
    'copper-beech': 'rode beuk', 'douglas-fir': 'douglasspar', 'elm': 'iep',
    'hop-hornbeam': 'hopbeuk', 'hornbeam': 'haagbeuk', 'horse-chestnut': 'paardenkastanje',
    'linden': 'linde', 'maple': 'esdoorn', 'oak': 'eik', 'plane': 'plataan', 'poplar': 'populier',
    'red-oak': 'Amerikaanse eik', 'rowan': 'lijsterbes', 'scots-pine': 'grove den',
    'sweet-chestnut': 'tamme kastanje', 'willow': 'wilg',
}


def number(n):
    return f'{n:,}'.replace(',', '.')


def percentage(value, digits=1):
    return '—' if value is None else f'{value*100:.{digits}f}%'.replace('.', ',')


def comparison(output, report):
    old, pooled = (report['comparison'][k] for k in ('ede', 'pooled'))
    new = report['validation']
    layers = report['registers']['layers']
    threshold = report['threshold']
    names = sorted(new['perClass'], key=NAMES.get)
    modes = {'ede': old, 'samen': pooled, 'combinatie': new}
    with (output / 'vergelijking.csv').open('w', newline='', encoding='utf-8') as stream:
        writer = csv.writer(stream)
        writer.writerow(['soortgroep', 'model', 'referenties_ede', 'training_arnhem', 'training_utrecht',
                         'voorstellen', 'correct', 'precisie', 'herkenningsgraad', 'gemiddelde_score_0_1',
                         'vanaf_drempel', 'correct_vanaf_drempel', 'precisie_vanaf_drempel'])
        for key in names:
            counts = {k: v['perClass'][key] for k, v in layers.items()}
            for mode, stats in modes.items():
                stat = stats['perClass'][key]
                pred, high = stat['predicted'], stat['accepted']
                arnhem = counts['arnhem'] if mode != 'ede' else 0
                utrecht = sum(counts.values()) - arnhem if mode != 'ede' else 0
                writer.writerow([NAMES[key], mode, stat['trained'], arnhem, utrecht, pred['n'], pred['correct'],
                                 pred['accuracy'], stat['recall'], pred['meanConfidence'],
                                 high['n'], high['correct'], high['accuracy']])

    def cell(data):
        if not data['n']:
            return '<td>—</td>'
        return (f'<td>{percentage(data["accuracy"])}'
                f'<small>{number(data["correct"])} / {number(data["n"])}</small></td>')

    def change(a, b):
        if a is None or b is None:
            return '<td>—</td>'
        delta = round(100 * (b - a), 1)
        style = 'up' if delta > 0 else 'down' if delta < 0 else ''
        return f'<td class="{style}">{delta:+.1f}</td>'.replace('.', ',') if delta else '<td>0,0</td>'

    rows = []
    for key in names:
        a, b = old['perClass'][key], new['perClass'][key]
        extra = sum(v['perClass'][key] for v in layers.values())
        rows.append(f'<tr><th scope="row">{NAMES[key].capitalize()}</th>'
                    f'<td>{number(b["trained"])}</td><td>{number(extra)}</td>'
                    + cell(a['predicted']) + cell(b['predicted'])
                    + change(a['predicted']['accuracy'], b['predicted']['accuracy'])
                    + f'<td>{percentage(a["recall"])}</td><td>{percentage(b["recall"])}</td>'
                    + change(a['recall'], b['recall']) + cell(b['accepted']) + '</tr>')

    def card(title, previous, current):
        return (f'<section>{title}<strong>{percentage(current, 2)}</strong>'
                f'<small>Voorheen {percentage(previous, 2)}</small></section>')

    arnhem = layers['arnhem']['used']
    utrecht = sum(v['used'] for v in layers.values()) - arnhem
    approved = ' en '.join(NAMES[k] for k in report['validated'])
    html = f"""<!doctype html>
<html lang="nl"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Boomsoorten in Ede · Modelvergelijking</title>
<style>
*{{box-sizing:border-box}} body{{margin:0 auto;padding:clamp(16px,4vw,48px);max-width:1180px;background:#f6f7f3;
color:#172e29;font:16px/1.5 system-ui,sans-serif;font-variant-numeric:tabular-nums}}
h1{{font-size:clamp(28px,4vw,44px);line-height:1.15;margin:12px 0}} h2{{margin:28px 0 6px;font-size:21px}}
p{{max-width:82ch;margin:6px 0 16px}} a,.up{{color:#00634c}} .down{{color:#a53617}} a{{text-underline-offset:3px}}
header,article{{display:flex;flex-wrap:wrap;justify-content:space-between;gap:12px}}
section{{background:#154c40;color:#fff;padding:18px;border-radius:10px;flex:1 1 190px}}
strong,small{{display:block}} strong{{font-size:30px}} section small{{color:#cef0dc}}
div{{overflow:auto;max-height:76vh;border:1px solid #d6e0d9;border-radius:10px;background:white}}
table{{width:100%;border-spacing:0;font-size:14px;text-align:right;white-space:nowrap}}
td,th{{padding:8px 12px;border-bottom:1px solid #e6ece8}} th{{background:#e5eee7}}
thead{{position:sticky;top:0;z-index:2}} thead tr:first-child th{{text-align:center}}
tbody th{{background:#fafbf8;text-align:left}} th:first-child{{position:sticky;left:0}}
td small{{color:#566a62}} tbody tr:hover>*{{background:#eef6ef}} footer{{margin-top:24px;font-size:14px}}
@media print{{body{{padding:0}}div{{max-height:none;overflow:visible}}td,th{{padding:3px}}table{{font-size:10px}}
thead,th:first-child{{position:static}}section{{color:#172e29;background:white;padding:2px}}section small{{color:inherit}}tr{{break-inside:avoid}}}}
</style>
<header><b>Ede in 3D &nbsp; / &nbsp; Bomen</b><a href="vergelijking.csv" download>Alle meetwaarden als CSV</a></header>
<h1>Boomsoorten herkennen in Ede</h1>
<p>Dezelfde {number(new['all']['n'])} Edese bomen zijn getoetst met het lokale model en met een combinatie
van het lokale model en een model dat ook leerde van {number(utrecht)} bomen uit Utrecht en {number(arnhem)} uit Arnhem.</p>
<article>{card('Correcte voorstellen', old['all']['accuracy'], new['all']['accuracy'])}
{card(f'Precisie bij score ≥ {threshold}', old['accepted']['accuracy'], new['accepted']['accuracy'])}
{card('Gemiddelde herkenningsgraad', old['macroRecall'], new['macroRecall'])}</article>
<h2>Resultaten per soortgroep</h2>
<p><b>Precisie</b> geeft aan welk deel van de voorstellen klopt. Daaronder staat het aantal correcte voorstellen
op het totaal. <b>Herkenningsgraad</b> geeft aan welk deel van de bekende bomen van die groep is gevonden.
De verschillen zijn in procentpunten. Een streepje betekent dat er geen voorstellen waren.</p>
<div tabindex="0" role="region" aria-label="Modelvergelijking per soortgroep"><table><thead>
<tr><th></th><th colspan="2">Bomen</th><th colspan="3">Precisie</th><th colspan="3">Herkenningsgraad</th><th>Precisie</th></tr>
<tr><th>Soortgroep</th><th>Ede</th><th>Extra</th><th>Oud</th><th>Nieuw</th><th>Δ</th>
<th>Oud</th><th>Nieuw</th><th>Δ</th><th>Nieuw ≥ {threshold}</th></tr>
</thead><tbody>{''.join(rows)}</tbody></table></div>
<h2>Hoe lees je de scores?</h2>
<p>Bij score {threshold} of hoger waren {number(new['accepted']['correct'])} van {number(new['accepted']['n'])}
voorstellen correct. De oude aantallen waren {number(old['accepted']['correct'])} van {number(old['accepted']['n'])}.
Het gemiddelde per groep telt elke groep even zwaar. De Edese toetsset bevat vooral eiken en beuken.
Weinig voorbeelden en bomen uit dezelfde laan maken percentages onzeker, vooral voor zeldzame soorten en bospercelen.</p>
<p>Elk van vijf toetsdelen bevat hele kilometervakken. Voor training en kalibratie bleef minimaal 25 meter afstand
tot de toetsbomen. De grens voor hoge scores is per toetsdeel opnieuw bepaald en kan afwijken van die in de viewer.
De viewer gebruikt hoge scores alleen voor <b>{approved}</b>.</p>
<p>Het lokale en het gezamenlijk getrainde model wegen elk voor de helft mee. Alleen de gegevens samenvoegen gaf
{percentage(pooled['all']['accuracy'], 2)} juiste voorstellen en {percentage(pooled['macroRecall'], 2)} gemiddelde
herkenningsgraad. De CSV bevat alle drie de varianten.</p>
<footer>Bronnen · Gemeente Ede en Provincie Gelderland · © AHN en Beeldmateriaal Nederland 2025 via PDOK<br>
Geselecteerde en gegroepeerde trainingsgegevens van
<a href="https://open.utrecht.nl/dataset/bomen/24462069-4993-4106-9e69-a52d5e56baac">Gemeente Utrecht</a>
(<a href="https://creativecommons.org/licenses/by-sa/4.0/">CC BY-SA 4.0</a>) en
<a href="https://www.arcgis.com/home/item.html?id=4d988cd7848049d3a574fcbd477985be">Gemeente Arnhem</a>
(<a href="https://creativecommons.org/licenses/by/4.0/">CC BY 4.0</a>).</footer></html>"""
    (output / 'vergelijking.html').write_text(html, encoding='utf-8')
