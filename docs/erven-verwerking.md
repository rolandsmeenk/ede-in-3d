# Verwerking en toetsing van erven in Ede

[Terug naar het rapport en de beelden](erven.md) · [Herkomst en grenzen](#herkomst-en-grenzen) · [Opnieuw uitvoeren](#opnieuw-uitvoeren)

## Eindtoets per klasse

Cellen geven **aantal voorspeld · precisie / recall / F1**. Een streep betekent dat de noemer nul is. N is het aantal referenties.

| Klasse | N | OSM | Regels | Lokaal model |
| --- | ---: | --- | --- | --- |
| Woonhuis | 9 | 9 · 0,778 / 0,778 / 0,778 | 6 · 1 / 0,667 / 0,800 | 10 · 0,900 / 1 / 0,947 |
| Historische boerderij | 1 | 0 · — / 0 / 0 | 0 · — / 0 / 0 | 0 · — / 0 / 0 |
| Stal | 24 | 0 · — / 0 / 0 | 21 · 0,905 / 0,792 / 0,844 | 32 · 0,750 / 1 / 0,857 |
| Schuur of loods | 6 | 1 · 0 / 0 / 0 | 11 · 0,455 / 0,833 / 0,588 | 7 · 0,857 / 1 / 0,923 |
| Kas | 1 | 1 · 1 / 1 / 1 | 1 · 1 / 1 / 1 | 0 · — / 0 / 0 |
| Klein bijgebouw | 1 | 2 · 0 / 0 / 0 | 1 · 1 / 1 / 1 | 1 · 1 / 1 / 1 |
| Gemengd | 0 | 0 · — / — / — | 0 · — / — / — | 0 · — / — / — |
| Overig | 12 | 5 · 0,600 / 0,250 / 0,353 | 9 · 0,444 / 0,333 / 0,381 | 4 · 1 / 0,333 / 0,500 |
| Onbekend | 0 | 36 · 0 / — / 0 | 5 · 0 / — / 0 | 0 · — / — / — |

<details>
<summary>Verwarringsmatrices van de eindtoets</summary>

Rijen geven de referentie, kolommen de voorspelling. Beide volgen de tabelvolgorde van woonhuis tot onbekend. Het [JSON-rapport](ede-yards-report.json) bevat ook de kalibratiematrices onder `validation.val`.

```text
              OSM                    Regels                 Lokaal model
woning    7 0  0 0 0 0 0 1  1    6 0  0 0 0 0 0 3 0    9 0  0 0 0 0 0 0 0
hoeve     1 0  0 0 0 0 0 0  0    0 0  0 0 0 0 0 1 0    1 0  0 0 0 0 0 0 0
stal      0 0  0 1 0 2 0 0 21    0 0 19 5 0 0 0 0 0    0 0 24 0 0 0 0 0 0
loods     0 0  0 0 0 0 0 1  5    0 0  0 5 0 0 0 1 0    0 0  0 6 0 0 0 0 0
kas       0 0  0 0 1 0 0 0  0    0 0  0 0 1 0 0 0 0    0 0  1 0 0 0 0 0 0
klein     0 0  0 0 0 0 0 0  1    0 0  0 0 0 1 0 0 0    0 0  0 0 0 1 0 0 0
gemengd   0 0  0 0 0 0 0 0  0    0 0  0 0 0 0 0 0 0    0 0  0 0 0 0 0 0 0
overig    1 0  0 0 0 0 0 3  8    0 0  2 1 0 0 0 4 5    0 0  7 1 0 0 0 4 0
onbekend  0 0  0 0 0 0 0 0  0    0 0  0 0 0 0 0 0 0    0 0  0 0 0 0 0 0 0
```

</details>

## Herkomst en grenzen

- [Bronkoppeling](../tools/ede_yard_sources.py) begint bij `load_playable_scene()`, de officiële `playableBoundary` van GM0228 (Kadaster, editie 2026, CC0) en `ede_gis.Frame` rond de Oude Kerk. Het representatieve binnenpunt moet binnen of op de grens liggen. Een snijdende contour blijft heel. Buiten de gemeente leveren wegen, verharding en water alleen context.
- De nulmeting op © [OpenStreetMap-bijdragers, ODbL](https://www.openstreetmap.org/copyright) van 22 november 2026 geeft 85.394 contouren, waaronder 38.270 `yes`, 5.773 `shed`, 146 `farm_auxiliary`, 11 `barn` en 4 `farm`. Na uitsluiting van 68 onderdelen blijven 85.326 contouren over. De OSM-afgeleide gegevens vallen onder ODbL.
- Kadaster BAG-woonregistraties van 8 november 2026 (CC0) en © [3DBAG by tudelft3d and 3DGI, CC BY 4.0](https://docs.3dbag.nl/en/copyright/) v20250903 geven panden en dakvlakken. 81 CityJSON-tegels in EPSG:7415 leveren één grondvlak per BAG-ID met alle dakdelen. Hoogtes zijn relatief aan maaiveld. De goot is geschat uit de minima van hellende dakvlakken. De beschikbare meetjaren staan per pand. De koppeling gebruikt bevestigde ID's, overlap en bij twijfel afstand en asrichting. Een BAG-pand met meerdere OSM-vlakken telt eenmaal. Eén OSM-vlak kan meerdere BAG-panden omvatten. Losse OSM-contouren blijven behouden. Hierdoor verschilt het aantal records van de nulmeting.
- [BGT van Kadaster via PDOK](https://api.pdok.nl/kadaster/bgt/ogc/v1/collections?f=html) (CC0), opgehaald op 28 december 2026, levert terrein, water en overige bouwwerken. De cache bewaart objectversie en opvraagtijd. De inritten komen ook uit de bestaande weg- en verhardingslagen. De landbouwcontext gebruikt uitsluitend de verwerkte BRP-vlakken in [de bestaande veldlaag](../tools/build-ede-fields.py), RVO definitief 15 mei 2025, Public Domain Mark 1.0. Weggelaten gewassen kunnen dus tot gemiste erven leiden.
- Beeldmateriaal Nederland via PDOK, CC BY 4.0, levert [2025 ortho25](https://www.pdok.nl/-/luchtfoto-2025-nu-beschikbaar-bij-pdok) opgevraagd op 0,5 m voor kenmerken en [2026 orthoHR](https://www.pdok.nl/-/hoge-resolutie-luchtfoto-2026-nu-beschikbaar-bij-pdok) voor controle. Bekend zijn het opnamejaar en het beeldvak. De exacte vliegdag per pand ontbreekt. De kleur bepaalt geen dakmateriaal. Alleen 3DBAG-glas en geregistreerde dakpatronen tellen daarvoor. Ruwe foto's en modelgewichten gaan niet naar de browser.
- [AHN6, CC BY 4.0](https://www.ahn.nl/actueel/eerste-deel-ahn6-beschikbaar) is aanvullend gebruikt op de twee beschikbare ruwe bladen `169000_447000` en `173000_450000` uit 2025. De hoogte is het 95e percentiel van gebouwpunten (klasse 6) minus de mediaan van grondpunten (klasse 2) binnen 5 m rondom. Onvolledige contouren en te kleine steekproeven vallen uit. Buiten die bladen komt de hoogte uit 3DBAG. De boomrasters spelen geen rol.

[Groepering en regels](../tools/ede_yards.py) verbinden grotere kernen tot maximaal 32 m uit elkaar. Gedeeld terrein, dezelfde toegang en parallelle nokken staan meer afstand toe. Verschillende toegangen remmen verbindingen. Kruisende wegassen en water blokkeren ze. Woningen en kleine gebouwen mogen zich aansluiten zonder twee erven te koppelen. Een losse woning bij een akker volstaat niet. Eén gemeentelijk netwerk voorkomt dubbel tellen op tegelranden. De getoonde omtrek is het convexe omhulsel plus 2 m en kan open ruimte omvatten.

Binnen 20 m van een erfpand zijn 1.842 voedersilo's, 38 bassins en 12 opslagtanks afzonderlijk gekoppeld aan het dichtstbijzijnde erf. De bron specificeert voor die bassins en tanks geen inhoud. Afzonderlijke mestbassins en voeropslag zonder specifiek label blijven onbekend. Correcties voor twee hallen van [De Nieuwe Heuvel](https://www.denieuweheuvel.com/contact/) en een onherkenbare kas staan los van training en toetsing.

## Opnieuw uitvoeren

Voer dit uit vanuit de projectmap met Python 3.12.7. De bestaande kaartassets en het vastgelegde RDNAPTRANS2018-raster zijn vereist. De cache van deze uitvoering staat buiten de repository. De verwerking zelf gebruikt geen netwerk.

```sh
CACHE="$HOME/.cache/ede-in-3d/erven-v1"
python3.12 -m venv "$HOME/.cache/ede-in-3d/venv-erven"
source "$HOME/.cache/ede-in-3d/venv-erven/bin/activate"
python -m pip install -r tools/requirements-ede-yards.txt

# Alleen bij een nieuwe cache. Voltooide downloads worden hergebruikt.
python tools/fetch-ede-yards.py "$CACHE" --layers city bgt rgb ahn
python tools/fetch-ede-yards.py "$CACHE/review" --layers review

# Proef zonder schrijven, daarna een gebiedsselectie met eigen uitvoer.
python -B tools/build-ede-yards.py "$CACHE" --dry-run
python tools/build-ede-yards.py "$CACHE" --pilot --areas Binnenveld Ederveen Noord Frankeneng Woonwijken --output "$CACHE/proef"

# Exacte lokale herbouw met controle van de bronbestanden.
python tools/build-ede-yards.py "$CACHE" --verify --output "$CACHE/herbouw"
# Publicatie in de lokale projectmap.
python tools/build-ede-yards.py "$CACHE" --verify
```

De [SHA-256-lijst](../tools/data/ede-yard-inputs.json.gz) hoort bij deze cache. Een nieuwe download van de actuele BGT bevat andere tijdstempels en mogelijk gewijzigde objecten. Gebruik daarvoor een nieuwe cache en een aparte `--output` zonder `--verify` en beoordeel het nieuwe rapport. `--pilot` houdt de eindcijfers achter en schakelt activering uit. De eerste verwerking maakt de gemeentecontext en bewaart bronkenmerken en zes gebiedsbestanden. Herstart leest die terug bij gelijke invoer. `--areas` begrenst de uitvoer, met behoud van erfleden over de deelgrens. Bij gewijzigde invoer wordt de gedeelde context opnieuw berekend.

`$CACHE/audit/all.json.gz` bevat per pand onder meer `key`, `bagId`, `osmId`, `osmIds`, `yardId`, `class`, `rule`, `model`, `score`, `support`, `against`, `review`, meetwaarden en bronsleutels. Ontbrekende metingen zijn leeg. Geef in het correctiebestand bij voorkeur de pandsleutel op met `class` en `reason`. Een alias geldt alleen als de koppeling ondubbelzinnig is. Een afwijkende correctie blokkeert automatische aanpassing.

```sh
python -B -m unittest discover -s tests -p test_ede_yards.py
node --test tests/ede-yards.test.cjs tests/ede-farm-building.test.cjs tests/ede-expansion-landmarks.test.cjs

# Volledige suites, inclusief andere offline gereedschappen
python -m pip install rasterio osmium ijson opencv-python-headless
python -B -m unittest discover -s tests
node --test --test-concurrency=3 tests/*.test.cjs
```

Voor de cameravergelijking draait een lokale HTTP-server in de projectmap op 8784 en een afzonderlijk Chrome-profiel met `--remote-debugging-port=9384` en een lege tab. Gebruik voor de tweede meting een verse tab, een andere uitvoermap en laat `&yards=off` weg.

```sh
EDE_BENCH_SCENARIOS=yards EDE_BENCH_VIEWPORT=1280x720 EDE_BENCH_RUNS=1 \
EDE_BENCH_CACHE=warm EDE_BENCH_FRAMES=45 EDE_BENCH_SCREENSHOTS="$CACHE/voor" \
node tools/benchmark-ede.mjs "$CACHE/voor.json" http://127.0.0.1:8784 9384 'perf=1&quality=fast&yards=off'
```
