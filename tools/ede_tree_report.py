"""Write the Ede-only spatial comparison as a standalone report and machine-readable CSV."""
import csv

NAMES = {
    'larch': 'lariks', 'locust': 'valse christusdoorn', 'spruce': 'spar', 'weeping-willow': 'treurwilg',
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
        writer = csv.writer(stream, lineterminator='\n')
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
                f'<small>Zonder GeoVisia {percentage(previous, 2)}</small></section>')

    arnhem = layers['arnhem']['used']
    utrecht = sum(v['used'] for v in layers.values()) - arnhem
    approved = ', '.join(NAMES[k] for k in report['validated'])
    mor = report['mor']
    trial = mor['paired']
    left, right = trial['all']['without'], trial['all']['withGeoVisia']
    source = report['geovisia']
    matched = source['paired']
    before, after = matched['all']['without'], matched['all']['withGeoVisia']
    def pair(key):
        test = matched[key]
        return (f"{number(test['n'])} bomen van {percentage(test['without']['accuracy'], 2)} "
                f"naar {percentage(test['withGeoVisia']['accuracy'], 2)}")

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
<p>De gemeente leverde via GeoVisia {number(source['records'])} bomen binnen de gemeentegrens.
Daarmee kregen {number(source['added'])} stammen voor het eerst een 3D-soortgroep.</p>
<h2>Hoeveel helpen de MOR-koppelingen en de nieuwe bomen?</h2>
<p>Van de {number(sum(source['morDecisions'].values()))} onderzochte koppelingen konden we
{number(source['morRecovered'])} bestaande bomen verrijken. Op beide posities controleerden we de kroon.
Voor de training kwamen daar {number(mor['mor'])} voorbeelden en {number(mor['placed'])} nieuwe stammen bij.</p>
<p>Op dezelfde {number(trial['all']['n'])} toetsbomen steeg het aantal juiste voorspellingen van
{number(left['correct'])} naar <b>{number(right['correct'])}</b> ({percentage(left['accuracy'], 2)} naar
{percentage(right['accuracy'], 2)}). Per soortgroep ging het gemiddelde van {percentage(left['macroRecall'], 2)}
naar {percentage(right['macroRecall'], 2)}. Bij bestaande voorbeelden was het verschil
{trial['earlier']['withGeoVisia']['correct']-trial['earlier']['without']['correct']:+d} en bij de extra voorbeelden
{trial['added']['withGeoVisia']['correct']-trial['added']['without']['correct']:+d}.</p>
<p>Beide varianten gebruiken {report['features']['total']} kenmerken, waaronder kleurverschillen binnen de kroon
en relatieve hoogtes. We hebben de kenmerken met deze toetsvakken vergeleken. Er is geen aparte eindtoets.</p>
<h2>Wat voegt GeoVisia toe?</h2>
<p>We vergeleken twee trainingen van hetzelfde gecombineerde model op dezelfde {number(matched['all']['n'])}
geschikte bomen. Alleen de extra Edese trainingsvoorbeelden verschilden. Een boom zat telkens in een ander
kilometervak dan de trainingsbomen. De kolommen hieronder tonen de resultaten met GeoVisia.</p>
<article>{card('Correcte voorstellen', before['accuracy'], after['accuracy'])}
{card('Gemiddelde herkenningsgraad', before['macroRecall'], after['macroRecall'])}
<section>Extra correcte voorstellen<strong>+{number(after['correct']-before['correct'])}</strong>
<small>{number(after['correct'])} van {number(matched['all']['n'])} goed</small></section></article>
<p>Bij de nieuwe referenties ging de herkenning voor {pair('added')}. Bij de eerdere referenties ging die voor
{pair('earlier')}. De selectie vereist voldoende hoogte, blad en beelddekking. Tegenstrijdige registraties
en bomen met een bekend aanlegjaar vanaf 2025 blijven buiten de training.</p>
<h2>Alle geregistreerde soortgroepen</h2>
<p>Hier tellen ook de moeilijk herkenbare bomen mee. Dezelfde {number(new['all']['n'])} Edese bomen
zijn getoetst met het lokale model en met een combinatie
van het lokale model en een model dat ook leerde van {number(utrecht)} bomen uit Utrecht en {number(arnhem)} uit Arnhem.</p>
<p>Het lokale model herkende {percentage(old['all']['accuracy'], 2)} correct en de combinatie
{percentage(new['all']['accuracy'], 2)}. Beide gebruiken GeoVisia. De resultaten gelden voor bomen met een
bekende soortgroep. De betrouwbaarheid op ongemeten bospercelen kan afwijken.</p>
<h2>Resultaten per soortgroep</h2>
<p><b>Precisie</b> geeft aan welk deel van de voorstellen klopt. Daaronder staat het aantal correcte voorstellen
op het totaal. <b>Herkenningsgraad</b> geeft aan welk deel van de bekende bomen van die groep is gevonden.
De verschillen zijn in procentpunten. Een streepje betekent dat er geen voorstellen waren.</p>
<div tabindex="0" role="region" aria-label="Modelvergelijking per soortgroep"><table><thead>
<tr><th></th><th colspan="2">Bomen</th><th colspan="3">Precisie</th><th colspan="3">Herkenningsgraad</th><th>Precisie</th></tr>
<tr><th>Soortgroep</th><th>Ede</th><th>Extra</th><th>Lokaal</th><th>Combinatie</th><th>Δ</th>
<th>Lokaal</th><th>Combinatie</th><th>Δ</th><th>Combinatie ≥ {threshold}</th></tr>
</thead><tbody>{''.join(rows)}</tbody></table></div>
<h2>Hoe lees je de scores?</h2>
<p>Bij score {threshold} of hoger waren {number(new['accepted']['correct'])} van {number(new['accepted']['n'])}
voorstellen correct ({percentage(new['accepted']['accuracy'], 2)}). Het lokale model haalde
{number(old['accepted']['correct'])} van {number(old['accepted']['n'])}.
Het gemiddelde per groep telt elke groep even zwaar. Eiken vormen de grootste groep.
Weinig voorbeelden en bomen uit dezelfde laan maken percentages onzeker, vooral voor zeldzame soorten en bospercelen.</p>
<p>Elk van vijf toetsdelen bevat hele kilometervakken. Voor training en kalibratie bleef minimaal 25 meter afstand
tot de toetsbomen. De grens voor hoge scores is per toetsdeel opnieuw bepaald en kan afwijken van die in de viewer.
De viewer gebruikt hoge scores alleen voor <b>{approved}</b>. Ook op de uitgesloten toetsvakken moeten per
groep minstens {report['minimumValidation']} hoge scores beschikbaar zijn met minstens {threshold}% juist.</p>
<p>Het lokale en het gezamenlijk getrainde model wegen elk voor de helft mee. Alleen de gegevens samenvoegen gaf
{percentage(pooled['all']['accuracy'], 2)} juiste voorstellen en {percentage(pooled['macroRecall'], 2)} gemiddelde
herkenningsgraad. De CSV bevat alle drie de varianten.</p>
<footer>Bronnen · <a href="https://geo.ede.nl/?@OpenData">Gemeente Ede, GeoVisia</a> en Provincie Gelderland · © AHN en Beeldmateriaal Nederland 2025 via PDOK<br>
Geselecteerde en gegroepeerde trainingsgegevens van
<a href="https://open.utrecht.nl/dataset/bomen/24462069-4993-4106-9e69-a52d5e56baac">Gemeente Utrecht</a>
(<a href="https://creativecommons.org/licenses/by-sa/4.0/">CC BY-SA 4.0</a>) en
<a href="https://www.arcgis.com/home/item.html?id=4d988cd7848049d3a574fcbd477985be">Gemeente Arnhem</a>
(<a href="https://creativecommons.org/licenses/by/4.0/">CC BY 4.0</a>).</footer></html>"""
    (output / 'vergelijking.html').write_text(html, encoding='utf-8')
