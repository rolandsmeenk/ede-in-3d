# Ede · belijning, rijbewegingen en lantaarns

De gemeentelijke aanvulling gebruikt [Rijkswaterstaat 1GIS](https://geo.rijkswaterstaat.nl/arcgis/rest/services/GDR/geografische_areaalregistratie/MapServer), BGT via PDOK en het bestaande Ede-netwerk met OpenStreetMap, NWB, ingemeten profielen en de luchtfotocorrecties. De wegmarkeringen zijn vooral beschikbaar bij rijkswegen. De selectie volgt de grens van GM0228 en gebruikt geen afstandsfilter tot de snelweg.

## Gegevens en keuzes

* De momentopname bevat 505 punten (laag 7), 2.317 lijnen (30) en 116 vlakken (48). De importer controleert volledigheid per opgevraagde pagina, RD-coördinaten, hoogte en gemeentegrens. Hij houdt de eerdere 1GIS-laag intact. Een gemeentelijke aanvulling verwijdert al getekende lijnstukken binnen 18 cm op hetzelfde niveau.
* Van de 2.938 bronobjecten zijn er 929 al vertegenwoordigd, 84 uitgebreid en 776 voor het eerst toegepast. 346 kalibratiestrepen blijven uit beeld en 803 objecten vragen controle. In `ede-markings.review.json.gz` staat de indeling per laag en object-ID met de bijbehorende GlobalID. Eén object kan meerdere stukken opleveren. Arceringen en haaientanden zijn gereconstrueerd binnen de brongeometrie. Bij ontbrekende streeppatronen is de stijl geschat.
* De BGT-controle beschermt trottoirs, verkeersheuvels, fietspaden en toegangen op maaiveld. De geometriecontrole bemonstert de hartlijn en beide zijden op 90 cm. Onderdoorgangen en hoger gelegen wegen worden afzonderlijk behandeld. Een wit puntstuk is een verfvlak. Een fysieke verkeersheuvel blijft een BGT-object.
* De correctie op 113 rijstroken gebruikt de as tussen twee evenwijdige strepen of de positie van een passende voorsorteerpijl. 5.663 gebruikte waarnemingen geven gemiddeld 17,6 cm afwijking vóór en 9,6 cm na. Dit meet de aansluiting op de bron, zonder onafhankelijke validatieset.
* Bij zes aanrijrichtingen snijdt een stopstreep alle 24 betrokken rijstroken. De voorbumper remt voor de eerste verfrand. De aansluiting op het kruispunt blijft op haar eigen station.
* De import legt 69 splitsingen, 19 samenvoegingen en 17 andere overgangen op verbindingswegen geleidelijk over de brede weghelft. Op een gedeeld stuk reserveert een voertuig ook de nog overlappende stroken. 199 afslagen en drie extra aansluitingen krijgen afzonderlijk berekende raaklijnen. De oorspronkelijke rijrichtingen, kruispuntkeuzes en handmatig gecontroleerde passages blijven behouden. De 2.596 andere bewegingskandidaten in `conflicts` zijn gevallen voor controle, waaronder functionele S-bochten. Deze telling betreft mogelijke bewegingen en is los van de BGT-telling per rijstrookdeel.
* De vergelijking gebruikt voor en na exact dezelfde referentiewegen, bestaande verf en BGT-index. Naast de rijbaan vallen 6.640 en 6.619 van 342.640 meetpunten. Het aantal gemarkeerde rijstrookdelen blijft 228 en het aantal met te weinig BGT-bewijs blijft 286. Als plaatselijke obstakels de geometrie in de actieve scène wijzigen, slaan de controles de betrokken correctie over. Compact gebruikt de aanvulling bij `?laneFits=on`.

## Optiek en rijstrook

[Laag 13](https://geo.rijkswaterstaat.nl/arcgis/rest/services/GDR/geografische_areaalregistratie/MapServer/13) bevat voor sommige verkeerslantaarns een code in `overigkenmerk`. In deze selectie betekent VR30-1 vollicht, VR31-1L linkerpijl en VR31-1R rechterpijl. De twee eerder op foto gecontroleerde linkerpijlen zijn ook in deze data aanwezig. De codes zijn gekoppeld op unieke positie en hoogte binnen 8 cm. De dynamische ArcGIS-objectnummers kunnen wijzigen. Het bestand `ede-signal-optics.json` bewaart de GlobalID, locatie, tekening en code. Een generieke VRI-code en wegpijlen leveren geen bewijs voor een specifieke lens.

Het referentiemodel telt 233 bovenhangende lantaarns en 16 naast de weg. De nulmeting met 1GIS geeft boven de weg 11 vollichten, 9 linkerpijlen en 2 rechterpijlen. Eén lantaarn naast de weg is als vollicht geregistreerd. De directe rijstrooktoewijzing gebruikt weg-ID, laag, aanrijrichting, afstand tot de lokale raaklijn bij de stopstreep en het verschil met de op één na beste kandidaat. In deze nulmeting voldoen 144 lantaarns aan de criteria en bij 11 daarvan is ook de optiek bekend.

Na de [aanvullende VRI- en fotocontrole](ede-vri.md) hebben 28 bovenhangende lantaarns een bekend type en 158 een rijstrookkoppeling. Bij 22 zijn beide bekend. De overige 205 lichttypen blijven in de kaart herkenbaar aan een vraagteken. De ronde lens in de 3D-weergave is daar een standaardweergave.

## Lokaal opnieuw opbouwen

Gebruik Node 25 en Python 3.12 met Shapely 2.2, NumPy en pyproj. De eerste stap met netwerktoegang is optioneel als de momentopname al bestaat.

```sh
python3 tools/ede_marking_sources.py
work=$(mktemp -d)
node tools/ede-1gis-network.mjs "$work/graph.json"
python3 tools/build-ede-markings.py "$work"
node tools/fit-ede-markings.mjs "$work"
node tools/audit-ede-lane-alignment.mjs --debug-only --before-markings --report "$work/before.json"
node tools/audit-ede-lane-alignment.mjs --debug-only --report "$work/after.json"
node tools/report-ede-markings.mjs "$work"
node --test tests/ede-markings.test.cjs tests/ede-signal-hardware.test.cjs tests/ede-live-signals.test.cjs tests/traffic.test.cjs tests/road-paint.test.cjs
```

Om de lantaarncodes te verversen gebruikt de volgende afzonderlijke stap de bestaande 3D-posities. De verwerker weigert een afgekapt resultaat.

```sh
curl -L -fsSG --max-time 25 'https://geo.rijkswaterstaat.nl/arcgis/rest/services/GDR/geografische_areaalregistratie/MapServer/13/query' --data-urlencode "where=type='Verkeerslantaarn'" --data-urlencode 'geometry=163000,441000,191000,466000' --data-urlencode 'inSR=28992' --data-urlencode 'geometryType=esriGeometryEnvelope' --data-urlencode 'returnGeometry=true' --data-urlencode 'outFields=objectid,globalid,overigkenmerk,tekening,infox1,rotatie' --data-urlencode 'returnZ=true' --data-urlencode 'outSR=28992' --data-urlencode 'resultRecordCount=1000' --data-urlencode 'f=json' -o "$work/optics.json"
python3 tools/ede_signal_optics.py "$work/optics.json"
python3 tools/build-ede-live-signals.py
node tools/report-ede-markings.mjs "$work"
```
