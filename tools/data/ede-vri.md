# Verkeerslichten per rijstrook in Ede

De [lokale kaart](../../exports/ede-wegbeeld.html) opent bij VRI 59. Kies **Voor** voor de oorspronkelijke toewijzing op basis van 1GIS, **Na** voor de aangevulde gegevens. **Vergelijk** toont beide rijlijnen en de laatst bekende lantaarns. De tabel onder de kaart toont altijd de nieuwe resultaten. Zoek op een weg of VRI en klik op een regel om de rijstrook te markeren. De nummering en de pijlsymbolen zijn vanuit de bestuurder gezien.

## Resultaat op hetzelfde referentienetwerk

| Van 233 bovenhangende lantaarns | Voor | Na |
|---|---:|---:|
| Lichttype bekend | 22 | 28 |
| Rijstrook gekoppeld bij een regelpunt | 144 | 156 |
| Alleen ruimtelijk gekoppeld | 0 | 2 |
| Lichttype én rijstrook bekend, inclusief ruimtelijke koppelingen | 11 | 22 |

Er zijn 15 vollichten, 10 linkerpijlen en 3 rechterpijlen geïdentificeerd. De 16 lantaarns naast de rijbaan vallen buiten de telling. De aantallen geven dekking binnen het model. Ze zeggen niets over de volledigheid van de inventaris op straat. Voor geen van de 233 lantaarns is een afzonderlijk geschakelde groene hulppijl aangetoond.

## Herkomst

* [1GIS](ede-markings.md) levert de eerste 22 typen. De twee eerder op straatbeeld gecontroleerde linkerpijlen zijn al inbegrepen.
* [De momentopname van 29 december 2026](ede-vri-registers.json) bevat 38 punten uit [Ede](https://geo.ede.nl/geoserver/wfs?service=WFS&version=2.0.0&request=GetFeature&typeNames=Ede%3Amor_verkeersinstallaties&outputFormat=application%2Fjson) en 10 punten met 9 verschillende nummers uit [Gelderland](https://geoportaal.gelderland.nl/gisserver/rest/services/Infra/Infra/MapServer/38). De provinciale selectie gebruikt 90 m rond het gemiddelde van de lantaarnposities per draagconstructie. De gemeentelijke WFS leverde RD-waarden ondanks de vermelding van geografische coördinaten. De import controleert de RD-waarden en houdt de twee nummerstelsels gescheiden.
* [De waarnemingen](ede-vri-observations.json) verwijzen naar twee foto's van kOSMofant op Panoramax van 3 september 2025, [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/). Op de Rijksweg richting west heeft [VRI 59](https://panoramax.openstreetmap.fr/images/ea/a1/3b/19/8860-4b92-90a1-2c4fd5e8845f.jpg) van links naar rechts een linkerpijl, twee vollichten en een rechterpijl. Bij [VRI 11](https://panoramax.openstreetmap.fr/images/7c/52/a8/d4/9566-4f14-94af-ed21f5edd390.jpg) hangen twee vollichten boven de doorgaande stroken. De pijl naast de weg telt daar niet mee.
* Voor deze versie waren geen bruikbare openbare revisietekeningen of iVRI MAP-bestanden van Ede beschikbaar. De invoer daarvan is met synthetische voorbeelden getest. De lokale regeling gebruikt de bestaande signaalgroepen. De kaart toont geen actuele lichtstanden.

## Hoe de koppeling werkt

Per beheerder moet een installatie binnen 56 m van het kruispuntanker en 50 m van de lantaarn liggen. Het volgende unieke nummer moet meer dan 10 m verder van het anker liggen. Zo krijgen 210 lantaarns een mogelijke installatie. Dit geeft op zichzelf geen informatie over de lens.

Een directe rijstrookkoppeling vereist onder meer dezelfde weg, hetzelfde niveau en maximaal 1,45 m zijdelingse afstand. De portaalcontrole vergelijkt daarnaast een volledige reeks lantaarns met evenveel stroken in dezelfde aanrijrichting. De verschillen tussen de zijdelingse afwijkingen mogen maximaal 80 cm bedragen, die tussen de langsafwijkingen 1,5 m. De zijdelingse grens is 1,65 m en wordt 2,40 m als alle typen bekend zijn en minstens één pijl helpt om de volgorde te toetsen. Elke pijl moet bij een mogelijke afslag passen. Deze controle levert twaalf extra koppelingen en wijzigt één eerdere toewijzing.

Bij VRI 11 ontbreekt een regelpunt in het verkeersnetwerk. Voor beide gefotografeerde lantaarns is er één passende rijstrook binnen 1,35 m op dezelfde weg en laag. Deze projecties blijven los van de verkeersregeling.

## Gegevens verwerken

Gebruik de [omgeving en werkmap van de wegbeeldcontrole](ede-markings.md#lokaal-opnieuw-opbouwen). Het aanmaken van het hardwarebestand en het verversen van de 1GIS-codes nemen de beschikbare VRI-bronnen automatisch mee. Om alleen de VRI-koppeling te vernieuwen met de opgeslagen momentopname volstaan deze opdrachten.

```sh
python3 tools/ede_vri.py
python3 tools/build-ede-live-signals.py
node tools/report-ede-markings.mjs "$work"
```

Voor een gecontroleerde tekening neem je de indeling van een waarneming over met `kind` gelijk aan `drawing`, bron-URL, leverancier, revisiedatum en eventueel bladnummer in `sheet`. De invoer verwacht handmatig gecontroleerde gegevens uit de tekening. De volledige reeks `heads` moet van links naar rechts kloppen met de installatie, het weg-ID, de laag en het anker. Gebruik in `types` per positie `full`, `left`, `straight`, `right`, `ahead-left`, `ahead-right` of `null` voor onbekend. Een tegenstrijdige bron stopt de import. Alleen bij een tekening met fasegegevens mag `auxiliary` per vollicht een object met richting, montagezijde en de hoofdfasen waarin de groene hulppijl brandt bevatten. Gebruik bijvoorbeeld `{"direction":"right","side":"right","phases":["red"]}` als dit zo is vastgelegd. Vul de overige posities met `null`.

Plaats gedecodeerde MAPEM-JSON in `tools/data/ede-vri-mapem/`. De lezer ondersteunt `map.intersections` met `refPoint` in 10⁻⁷ graden en inkomende motorvoertuigstroken met expliciete knopen in `nodeList.nodes`. De knopen zijn absolute `node-LatLon` of opeenvolgende `node-XY1` tot `node-XY6` in centimeters. Alleen lokale verbindingen met een bekende doelstrook en `signalGroup` komen in aanmerking. Bij een unieke geometrische koppeling op maaiveld bewaart `mapLane` kruispunt, revisie, strook en de signaalgroep per verbinding. Dit bepaalt geen lensvorm of groentijd.

Voor een proef met een afzonderlijk bestand met alle waarnemingen en een eigen map met gedecodeerde berichten kun je de uitvoer apart bewaren.

```sh
python3 tools/ede_vri.py --reviews "$work/waarnemingen.json" --map-dir "$work/mapem" --output "$work/proef.json"
```
