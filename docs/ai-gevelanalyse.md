# Lokale AI-gevelanalyse voor Ede in 3D

De [herbruikbare woongevels](woongevels.md) en de [gevelcatalogus](../exports/ede-woongevels.html) gebruiken BAG- en buurtgegevens met afzonderlijk beoordeelde straatbeelden. De [gemeentebrede Panoramax-analyse](panoramax-gevels.md) gebruikt de nieuwe metingen voor het gevelprofiel per bouwblok. Deze pagina beschrijft de eerdere proef met exacte posities van ramen en deuren.

Proef van 28 december 2026 op een Apple M4 Pro. **Automatische plaatsing van afzonderlijke openingen blijft uit.** De gemeentelijke geometrie en de lokale verwerking werken. De beschikbare beeldfragmenten leverden geen bruikbare kalibratie en geen correct herkende openingen op. Er zijn geen geveltegels in het spel vervangen.

[Meetrapport in JSON](../tools/data/ede-facade-ai-report.json) · [Nulmeting per wijk en gebouwtype](../tools/data/ede-facade-ai-coverage.csv) · [Verdeling van de controlepanden](../tools/data/ede-facade-ai-split.json) · [Bestaande verwerking](map-and-assets.md#refresh-edes-façade-layouts)

## Nulmeting en bereik

`load_scene()` leest de oorspronkelijke kaart met 44.844 OSM-gebouwen. De begrenzing in lokale meters is ongeveer `[-5412.3, -1613.8, 1981.8, 3785.2]`. Ook de oorspronkelijke wandcatalogus gebruikte die uitsnede. Het [bestaande bouwrapport](../tools/data/ede-facade-coverage.json) telt 40.909 BAG-panden en 370.267 wanden. Daarvan waren 374 gecontroleerd, 32.130 uit profielen afgeleid, 90.112 gedeeld en 247.651 procedureel.

De nulmeting leest de 190 gepubliceerde basistegels opnieuw, voor toepassing van enige AI. De telling sluit de afzonderlijke snelweg- en spoortegels uit. Alle BAG-nummers konden aan de nieuwe geometrie worden gekoppeld. De 374 gecontroleerde segmenten horen bij **25 unieke panden**. Wijk WK022801 heeft 11 panden met 43 segmenten, WK022802 heeft 11 met 14 en WK022810 heeft 3 met 317. De overige wijken hebben geen gecontroleerde segmenten in deze laag. De CSV bevat 127 combinaties van wijk en gebouwtype, inclusief een restgroep zonder CBS-koppeling. Een ingemeten plein kan één BAG-wand in meerdere segmenten splitsen. Vergelijk daarom dekking op pandniveau via `observedBuildings / buildings`. De negen panden met individuele foto-observaties vormen een kleinere groep dan alle gecontroleerde panden.

`--municipal` gebruikt `load_playable_scene()` met 85.395 OSM-gebouwen inclusief corridors, noordelijke uitbreiding en aanvullingen. `load_playable_boundary()` begrenst de selectie met de werkelijke gemeentevorm GM0228, binnen `[-8544.95, -11825.002, 19164.144, 6128.331]`. Aan 76.832 BAG-panden zijn **709.785 LoD 2.2-wanden** gekoppeld, waarvan 133.883 straatwanden bij 46.129 panden. Straatnaam, gebouwtype en wandrol volgen uit de bestaande nabijheids- en gebruiksregels. Ze kunnen afwijken van een adresregistratie.

- `ede_gis.Frame` gebruikt EPSG 28992, het vastgelegde RDTRANS2018-raster, pyproj 3.8.0 en PROJ 9.8.1. Dezelfde affiene transformatie rond de Oude Kerk geldt voor cameracoördinaten in lengte- en breedtegraden. X wijst naar het oosten, Z naar het zuiden en Y is NAP min 22,54 m.
- `Ground.at()` gebruikte alleen `ede-ahn.bin`, 669 × 502 monsters op 12 m met bereik `[-5724, -1920, 2292, 4092]`. De gedeelde sampler voor camera en wandvoet volgt de driehoeken van het terrein, inclusief de rand. Daarbuiten gebruikt hij de gemeentelijke AHN-hoogten uit `ede-terrain-tiles/collision.bin.gz`, 5.783 × 3.833 op 5 m binnen `[-9145, -12430, 19765, 6730]`. De overgang beslaat 5 m. Het Ginkelse detailraster heeft waar beschikbaar een stap van 1,25 m. Lokale JavaScript-correcties voor onder meer verkeer zijn niet nagemaakt. Buiten de AHN-dekking volgt een fout.
- Een volledige catalogus kostte 112,05 s en 1,67 GB piek-RSS. De offline herhaling kostte 104,36 s en 1,79 GB. Beide bestanden hadden SHA-256 `83808168fa0f760b6e2b47da335519aaf1ce485a6b2a111d5f43d7d90a1ea394`. Een gemeentebrede `--offline --dry-run` zonder beelden of model verwerkte alle 133.883 straatwanden met reden `no-image` en liet geen uitvoermap achter. De snelheid van gemeentebrede inferentie met straatfoto's is onbekend.

## Beeldproef en uitkomst

`MAPILLARY_TOKEN` ontbrak. In de toegankelijke cache stonden geen originele straatopnamen met berekende cameraposes en geen orthofacade-run. Een bron-ID of een URL uit een controlebestand geeft op zichzelf geen bruikbare pixels. Er zijn geen nieuwe straatfoto's opgehaald. Twee bestaande, in Git gearchiveerde Mapillary-opnamen boden drie al rechtgezette details met bekende metrische uitsneden. De kerkdetails zijn ook belichtingsgecorrigeerd. Ze testen segmentatie en schaal op een deelvlak. Ze zijn geen onafhankelijke standpunten en krijgen altijd `partial-archive`. Een opname van een andere zijde van een hoekpand is niet als bewijs voor de winkelstraat gebruikt.

Iedere cel telt **panden / wanden**. Zichtbaar betekent hier dat ten minste één verwerkt beeld meer dan 20% bruikbare pixels in de uitsnede heeft. Een pand met verschillende wanden kan in meerdere kolommen staan. In de eerste vijf gebieden ontbreekt beeld voor alle 1.091 geselecteerde wanden. Dit zegt niets over de feitelijke dekking van Mapillary op straat.

| Selectie | Gevonden | Zichtbaar | Geaccepteerd | Afgewezen | Controle |
|---|---:|---:|---:|---:|---:|
| Grotestraat, winkels en gemengde panden | 66 / 254 | 0 / 0 | 0 / 0 | 66 / 254 | 0 / 0 |
| Marktplein, gecontroleerde vlakken met straatrol | 3 / 18 | 0 / 0 | 0 / 0 | 3 / 18 | 0 / 0 |
| Kolkakkerweg, rijwoningen | 43 / 89 | 0 / 0 | 0 / 0 | 43 / 89 | 0 / 0 |
| Veldhuizen, appartementen in BU022803… | 73 / 548 | 0 / 0 | 0 / 0 | 73 / 548 | 0 / 0 |
| Bennekom, Dorpsstraat in BU022830… met Z > 4100 | 41 / 182 | 0 / 0 | 0 / 0 | 41 / 182 | 0 / 0 |
| Torenstraat, extra controles | 2 / 4 | 1 / 1 | 0 / 0 | 2 / 3 | 1 / 1 |
| Oude Kerk, extra controle | 1 / 1 | 1 / 1 | 0 / 0 | 0 / 0 | 1 / 1 |

Het Marktpleinbestand bevat 19 ingemeten segmenten. Daarvan koppelen er 18 aan geselecteerde straatwanden. De drie afgewezen wanden aan de Torenstraat missen beelden. Bij de twee te beoordelen wanden ontbreken een tweede camera en een verifieerbare projectie. De Torenstraat levert geen geldige contour op. Bij de Oude Kerk splitst het model het spitsboograam in drie voorstellen en mist het de deur. De afstanden tussen de voorgestelde raamrijen zijn onwaarschijnlijk.

### Metingen tegen handwerk

De vooraf vastgelegde toetsgroep bevat de Oude Kerk (`0228100000030468`) en een rijwoning (`0228100000073648`). De overige zeven gecontroleerde panden dienen voor kalibratie. De controle weigert gedeelde BAG-panden en gedeelde referentiebeelden. Een tijdens de analyse gevonden toetsfoto verdwijnt ook uit de kalibratie. Het bestaande profiel wordt opnieuw berekend met beide toetspanden uitgesloten. De proef is verkennend. Na inspectie van een eerste model is een andere classificatielaag onderzocht. Voor een definitieve uitspraak zijn nieuwe, ongeziene toetspanden nodig.

De tabel toont voorstellen vóór automatische acceptatie. Eén voorspelling kan één referentie van dezelfde klasse treffen bij IoU ≥ 0,50. Alleen referenties met minstens 85% van hun oppervlak binnen een beschikbare uitsnede tellen mee. Een streep betekent dat de noemer nul is. N telt onafhankelijke gevels per regel. De kerk en de Torenstraat hebben elk één gevel, ook als die in meerdere regels staat.

| Methode en groep | Klasse | N | Referenties | Voorspeld | Juist | Precisie | Recall |
|---|---|---:|---:|---:|---:|---:|---:|
| AI, toets kerk | Raam | 1 | 1 | 3 | 0 | 0 | 0 |
| AI, toets kerk | Deur | 1 | 1 | 0 | 0 | — | 0 |
| AI, toets kerk | Pui | 0 | 0 | 0 | 0 | — | — |
| AI, kalibratie Torenstraat | Raam | 0 | 0 | 0 | 0 | — | — |
| AI, kalibratie Torenstraat | Deur | 1 | 1 | 0 | 0 | — | 0 |
| AI, kalibratie Torenstraat | Pui | 1 | 1 | 0 | 0 | — | 0 |
| Bestaand profiel, toets rijwoning | Raam | 1 | 3 | 3 | 2 | 0,667 | 0,667 |
| Bestaand profiel, toets rijwoning | Deur | 1 | 1 | 1 | 0 | 0 | 0 |
| Bestaand profiel, toets rijwoning | Pui | 0 | 0 | 0 | 0 | — | — |

De twee gekoppelde profielramen op één gevel hebben een mediane absolute fout van 0,080 m voor het middelpunt, 0,138 m voor de breedte en 0,040 m voor de hoogte. Voor AI en voor de overige klassen is N = 0 voor alle drie de afstandsfouten. De absolute fout in zichtbare rijen is 0 voor het rijwoningprofiel (N = 1) en onbekend voor AI (N = 0). Een blinde bouwlaag kan geen ramen hebben. Voor het werkelijke aantal bouwlagen ontbreken gecontroleerde tellingen (N = 0 voor beide methoden). Een handmatige controle kan `reviewedStoreys` toevoegen. Het rapport houdt deze fout apart van `visibleRows`.

Voor de kerk bestaat geen toepasbaar buurtprofiel en voor de rijwoning ontbreekt een opname. Het aantal gepaarde toetsgevels is daardoor **nul**, ook voor orthofacade. Het bestaande profiel op de rijwoning is geen directe vergelijking met het kerkraam. De orthofacade-import en afwijzing van dubbelzinnige matches zijn met een testbestand gecontroleerd. De twee details leveren onvoldoende steun voor een grenswaarde per categorie. `calibration` is `null`. Er is geen betrouwbare verbetering aangetoond.

## Werkwijze

1. `analyse-ede-facades.py` leest de catalogus per wand. Een tijdelijke SQLite-index met R-tree bevat de camera's en obstakels. Alleen straatwanden zijn kandidaat. Dezelfde camera en hetzelfde beeld tellen hoogstens één keer. De selectie vereist minstens 1,5 m tussen gekozen standpunten. De controle gebruikt de bestaande perspectief- en panoramaprojectie. Ruwe gps, ongeldige metadata, achterkanten, spiegeling, afwijkende schaal en onbruikbare resoluties vallen af.
2. De zoekafstand is 3–45 m, de cosinus met de normaal minstens 0,55 en de bronresolutie 14–1.600 pixels/m. Een raster van 40 × 24 zichtlijnen toetst de eerste geraakte wand, ook bij eigen zijvleugels, buren en samenvallende vlakken. Het midden en minstens 55% van het raster moeten zichtbaar zijn. De score weegt hoek (28%), zichtbaar aandeel (25%), resolutie (25%), datum (12%) en afstand (10%). Maximaal drie beelden gaan door. Een aangenomen camerahoogte van 1,80 m boven AHN en rechthoekige obstakels kunnen bij hoge auto's, hellingen en schuine daken tot afwijkingen leiden.
3. De wand loopt van `a` naar `b`. Per BAG- en wandnummer bevatten de lokale records `bounds`, `pixelsPerMetre` en de bron. Voor pixelcentra geldt `x = x0 + (kolom + 0.5) / 64` en `y = y1 - (rij + 0.5) / 64` boven `minY`. De 3DBAG-contour, projectiedekking, auto's, groen, zonwering, lage modelscores en achtergrond begrenzen de meetbare regio. Onzekere delen worden gemaskeerd. Verbonden componenten leveren metrische rechthoeken op. Een afgedekt raam wordt niet als dichtgemetseld geïnterpreteerd. Het masker kan echte openingen missen.
4. De gevelkleur is de mediaan van middellichte, geërodeerde wandpixels tussen het 45e en 90e helderheidspercentiel. De rand en binnenkant van openingen leveren schattingen voor kozijn en glas. Een terugkerend voegenpatroon op circa 6–8 cm kan baksteen aangeven. Glas, balkon en zonwering zijn afgeleide aanwijzingen. Er wordt geen balkon- of luikgeometrie gemaakt. Hout, beton, metaal, stucwerk en luiken blijven onbekend zonder betrouwbare herkenning. `attributes` in de lokale lijst gebruikt `measured`, `derived` en `unknown`. Kleuren blijven gevoelig voor belichting en witbalans.
5. Gelijke klassen worden bij IoU ≥ 0,45 één-op-één gekoppeld. De mediaan bepaalt de maten. De controle weigert onmogelijke afmetingen, overlap, zwevende deuren, puien bij een ongeschikt gebruik, afwijkende rijafstand (buiten 2,1–4,5 m), afgekeurde contouren en minder dan 80% zicht per beeld. Minstens twee camera's moeten de openingen bevestigen. De maximale afwijking van middelpunten, breedte of hoogte tussen beelden mag 0,25 m zijn. Dit is een maat voor onderlinge consistentie. Een gemeenschappelijke fout in alle poses kan onopgemerkt blijven.
6. De betrouwbaarheid bestaat uit beeldkwaliteit inclusief zicht en scherpte (30%), modelscore (30%), aandeel bevestigde openingen (20%) en onderlinge projectieafwijking (20%). De kalibratie probeert 0,75 tot 0,95 in stappen van 0,05. Per type zijn minstens drie controlepanden en drie gevels met treffers nodig, precisie ≥ 0,90, recall ≥ 0,80 en mediane fouten ≤ 0,20 m. Kleur, materiaal en verdiepingsafstand moeten apart steun hebben op drie panden en in ten minste twee beelden. Deze drempels zijn proefinstellingen. Ze zijn in Ede nog niet gevalideerd.
7. `automatic.json` gaat alleen via `--automatic` naar een aparte lokale kopie van de bestaande tegels. De catalogushash moet overeenkomen. De standaardbouw weigert automatische observaties als trainingsmateriaal. Gecontroleerde waarden en de indeling met bijbehorende details gaan voor. Een goedgekeurde aanvulling kan per eigenschap voorrang krijgen op profielwaarden. Onduidelijke koppelingen, monumenten, muurschilderingen, corridors en gedeelde muren zijn beschermd. Ook bij nieuw toegevoegde panden blijven gedeelde muren dicht. De bestaande atlas, materialen, instancing en ingangsregels van Three.js blijven intact. De lokale OSM-weergave behoudt haar profiel tijdens het laden van de BAG-laag. De browser ontvangt geen AI-modellen, camera's, foto's, beoordelingsbeelden of extra inferentiecode.

## Model, herkomst en gebruik

De vaste encoder is [NVIDIA SegFormer B0 op ADE20K](https://huggingface.co/nvidia/segformer-b0-finetuned-ade-512-512) van Xie e.a. De gepubliceerde [CMP-variant van Marco Corbetta](https://huggingface.co/Marco333/segformer-b0-facade-cmp/blob/main/README.md) presteerde in de lokale labelcontrole slecht. Daarom is een kleine classificatielaag op uitsluitend de basisset van de [CMP Facade Database](https://cmp.felk.cvut.cz/~tylecr1/facade/) getraind. De metadata in XML en de geïndexeerde PNG's bepalen de labels. Er zijn geen foto's van Ede in de training gebruikt.

De invoer is RGB op 512 × 512 met ImageNet-normalisatie. Vier genormaliseerde niveaus van de bevroren encoder worden naar 128 × 128 geïnterpoleerd. De classificatielaag heeft 512, 128 en 7 eenheden met ReLU en gewogen kruis-entropie. De training gebruikt seed 228, 1.536 punten per foto, 10 epochs, batchgrootte 2.048, AdamW met leersnelheid 0,002 en één CPU-thread voor de classificatielaag. De MPS-encoder en CPU-training kostten samen 21,3 s. De lokale laag had SHA-256 `cc7031005a39e42a4e4b6a2cd2d833eb7b4d1f74d792033bdfcaa8d895ec5ede`. De scripts controleren de downloads op SHA-256. Het rapport registreert ook de hash van de lokale laag, pakketversies en het gekozen apparaat. Een andere omgeving kan andere gewichten opleveren.

Op 228 afbeeldingen uit de CMP-uitbreiding waren de volgende **pixelmetingen** reproduceerbaar met de labelgroepering van `check-ede-facade-model.py`. Het gaat om een diagnose voor modelkeuze. Deze cijfers zeggen niets over onafhankelijke BAG-gevels of de nauwkeurigheid in meters.

| Pixelklasse | Gedownloade CMP-variant, precisie / recall | Lokale classificatielaag, precisie / recall |
|---|---:|---:|
| Raam en zonwering | 0,0313 / 0,0058 | 0,7203 / 0,7769 |
| Deur en winkel | 0,0066 / 0,0160 | 0,5673 / 0,5932 |
| Balkon | 0,0619 / 0,0366 | 0,4722 / 0,5835 |

### Bronvoorwaarden

- De twee archiefbeelden zijn van **ligfietser**, Mapillary, 27 februari 2024. [Oude Kerk](https://www.mapillary.com/app/?pKey=1150151592642586) en [Torenstraat](https://www.mapillary.com/app/?pKey=1420589411891656) zijn eerder uitgesneden, rechtgezet en deels belichtingsgecorrigeerd. De proef schaalt de details en tekent lokale contouren. Houd bij verspreiding van bewerkingen rekening met naamsvermelding, bron, wijzigingen en gelijk delen. [Mapillary over beeldlicenties](https://help.mapillary.com/hc/en-us/articles/115001770409-CC-BY-SA-license-for-open-data) · [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/)
- De [Mapillary-voorwaarden](https://www.mapillary.com/terms) voor de concrete API-toegang, geautomatiseerde beeldanalyse, opslag en eventuele herpublicatie konden zonder aanmelding niet volledig worden bevestigd. Gebruik `--fetch` alleen met passende toestemming voor het beoogde gebruik. Een token op zichzelf bewijst die toestemming niet. Overige afbeeldingen van externe websites uit de [bestaande bronlijst](../assets/ede-facades.SOURCES.md) zijn buiten de inferentie gehouden. Er zijn geen nieuwe foto's of daarvan afgeleide gevels gepubliceerd.
- De CMP-modelkaart vermeldt MIT. Gezien de onderliggende [NVIDIA-licentie, onderdeel 3.3](https://github.com/NVlabs/SegFormer/blob/master/LICENSE) is deze proef beperkt tot lokaal, niet-commercieel onderzoek en evaluatie. Verifieer de rechten op gewichten, trainingsdata en resultaten afzonderlijk vóór distributie of productgebruik. De [CMP-dataset](https://cmp.felk.cvut.cz/~tylecr1/facade/) vermeldt CC BY-SA en vraagt bronvermelding van Radim Tyleček en Radim Šára, *Spatial Pattern Templates for Recognition of Objects with Regular Structure*, GCPR 2013. De archieven en modelgewichten blijven buiten Git.
- De ruimtelijke gegevens volgen de [bronnen van de kaart](map-and-assets.md), met 3DBAG v2025.09.03, CBS buurten 2025, AHN en OpenStreetMap-bijdragers. Bij de eventuele bouw van nieuwe tegels worden voor nieuwe Mapillary-bronnen alleen beeld-ID, datum en naam voor naamsvermelding opgenomen. Publiceer nooit de lokale beoordelingslijst, cache of herleidbare beeldinhoud.

## Herhalen vanuit de projectmap

De proef gebruikte Python 3.12.7 op macOS arm64. Onderstaande opdrachten groeperen de uitgevoerde stappen. Gebruik een eigen lokale werkmap buiten de repository en de webroot. Voor een herhaling met exact dezelfde bronbestanden moet de cache bewaard blijven. Online bronbestanden kunnen veranderen.

```sh
umask 077
D=/tmp/ede-gevel-ai
mkdir -p "$D"
uv venv --python 3.12 "$D/venv"
P="$D/venv/bin/python"
uv pip install --python "$P" -r tools/requirements-ede-facade-ai.txt

# De proef hergebruikte de bestaande tile_index.fgb en CityJSON-tegels
# uit ~/.cache/slop-ede/roofs. --fetch vult ontbrekende GIS-bronnen aan.
"$P" -B tools/catalogue-ede-facade-walls.py "$D" "$D/walls.json" --municipal --fetch
"$P" -B tools/catalogue-ede-facade-walls.py "$D" "$D/walls-repeat.json" --municipal
cmp "$D/walls.json" "$D/walls-repeat.json"
"$P" -B tools/report-ede-facade-coverage.py "$D/walls.json" "$D/coverage.csv"
cmp "$D/coverage.csv" tools/data/ede-facade-ai-coverage.csv
"$P" -B tools/analyse-ede-facades.py "$D/walls.json" "$D/dry" --offline --dry-run
```

Dezelfde catalogus ondersteunt `--bag` (herhaalbaar, 16 cijfers of een volledige BAG-ID), `--street 'Kolkakkerweg'` en `--bounds X0 Z0 X1 Z1` bij de analyse. Zonder selectie doorloopt hij de gemeente. Bij de catalogus zelf is `--bounds` herhaalbaar. Neem bij een deelcatalogus rond de meetlocaties minimaal 45 m extra ruimte voor zichtlijnen en buren. Gebruik voor kalibratie ook de controlepanden of neem de hele catalogus.

### Eenmalig ophalen en trainen voor lokaal onderzoek

```sh
mkdir -p "$D/ade" "$D/cmp"
for f in config.json model.safetensors
do
  curl -fLsS "https://huggingface.co/nvidia/segformer-b0-finetuned-ade-512-512/resolve/489d5cd81a0b59fab9b7ea758d3548ebe99677da/$f" -o "$D/ade/$f"
  # Deze tweede download is alleen nodig voor de referentiemeting.
  curl -fLsS "https://huggingface.co/Marco333/segformer-b0-facade-cmp/resolve/f95d623ab89d1179d9f59b8d390cc7a2818d255a/$f" -o "$D/cmp/$f"
done
for group in base extended
do
  curl -fLsS "https://cmp.felk.cvut.cz/~tylecr1/facade/CMP_facade_DB_$group.zip" -o "$D/$group.zip"
done
"$P" -B tools/ede_facade_head.py "$D" "$D/base.zip" --device mps
"$P" -B tools/check-ede-facade-model.py "$D" "$D/extended.zip" --device mps --reference
"$P" -B tools/check-ede-facade-model.py "$D" "$D/extended.zip" --device mps
```

`--device cpu` werkt ook zonder Metal. `auto` gebruikt MPS indien beschikbaar. De modelcode leest uitsluitend lokale safetensors. Zonder `--models` of bij ontbrekende modelbestanden produceert de analyse geen automatische metingen. Een foutieve controlesom van de vaste gewichten stopt de run.

### Beelden, hervatten en testen

```sh
git show 3e92e9cc:assets/ede-facade-pilot.webp > "$D/atlas.webp"
for device in mps cpu mps
do
  "$P" -B tools/analyse-ede-facades.py "$D/walls.json" "$D/$device" \
    --models "$D" --device "$device" --pilot --offline --pilot-atlas "$D/atlas.webp"
  shasum -a 256 "$D/$device/report.json" "$D/$device/review.jsonl" "$D/$device/automatic.json"
done
for device in mps cpu
do
  EDE_FACADE_MODELS="$D" EDE_FACADE_DEVICE="$device" "$P" -B tests/test_ede_facade_ai.py -v
done
"$P" -B -m unittest discover -s tests -p test_ede_gis.py
node --test tests/*facade*.test.cjs
```

De MPS-herhaling uit cache leverde bytegelijke bestanden op. De SHA-256 van het compacte rapport was `f447ef3bdc50878fb22c0b1c81130568650fa71f637d7ea2a8603be5232d7fd3`. De ingecheckte versie gebruikt inspringing. CPU en MPS gaven dezelfde geaggregeerde resultaten en automatische uitvoer. De apparaatregistratie en lokale lijst verschillen. Alle **38 verschillende tests** slaagden, waaronder tien Python-tests voor de nieuwe verwerking op beide apparaten, vier GIS-tests en 24 JavaScript-geveltests. Bij de synthetische tweecameraproef leverde een gecontroleerd masker zes ramen op. Het echte model mat een wandkleur en accepteerde geen openingen op die kunstmatige afbeelding.

Voor eigen, toegestane beelden vervalt `--pilot-atlas`. Gebruik `--images DIR` met `metadata.json`, `panos.json` of extra `--metadata FILE`. De metadata mag een array zijn of een object met `data` of `panos`. Het beeld heet `ID.jpg`, `ID_2048.jpg` of `ID.png`. Vereist zijn een numerieke `id`, `computed_geometry`, `computed_rotation`, `captured_at` in milliseconden, `creator.username` en het cameratype. Perspectiefbeelden vereisen `camera_parameters` met brandpuntsfactor en twee radiale coëfficiënten. Panorama's gebruiken `is_pano` of `spherical`. Gebruik `--orthofacade RUN` met bijbehorende metadata om overeenkomstige A- en B-wanden te vergelijken. Nieuwe handmetingen en de vooraf bevroren verdeling zijn instelbaar via `--controls FILE --split FILE`.

De standaardmodus is offline. Alleen `--fetch` bij de **beeldanalyse** gebruikt `MAPILLARY_TOKEN` uit de omgeving. Bewaar die in een lokale geheimenbeheerder. Het script gebruikt een autorisatieheader en bewaart geen ondertekende URL's. Het haalt een begrensde steekproef per cel van 64 m met 45 m marge op. `--limit` is standaard 20 en maximaal 100. De zoekopdracht doorloopt geen vervolgpaginering en hergebruikt de celindex. Voor een nieuwe bronsnapshot hoort een nieuwe beeldmap. Live ophalen is niet beproefd.

Herhaal dezelfde opdracht na een onderbreking. De cache per wand gebruikt onder andere beeldinhoud, projectie, masker, bronmetadata, geometrie, programmabestanden, gewichten, versies en apparaat. Bewaar verschillende selecties zo nodig in aparte werkmappen. De drie samenvattende bestanden worden na een gewone run vervangen. `--dry-run` schrijft geen resultaten en sluit ophalen uit. `review.jsonl` wijst naar lokale PNG's met contouren en afdekking. Groen markeert voorstellen, oranje of rood afgekeurde contouren en donkere vlakken onbekende pixels. Alleen `automatic.json` gaat naar de optionele bouwstap.

## Three.js en prestatieproef

Een geïsoleerde kopie van de site is vóór en na de optionele bouw bezocht met Chrome 160 en WebGPU. De lokale galerij staat bij de meting in `~/.cache/slop-ede/facade-qa/index.html` met `before.json` en `after.json`. De 32 spelbeelden gebruiken vier vaste camerapaden, middag en schemering, lokale OSM-geometrie en gestreamde 3DBAG, voor en na. De benchmark controleerde voor beide versies bij alle acht BAG-opnamen een geladen begrenzing rond het doel en bij geen van de acht OSM-opnamen. Die test bewijst geen perfecte aansluiting van individuele vlakken.

Op de hoek van het Marktplein wisselt het generieke lokale profiel naar de herkenbare winkelgevel en wijzigt de avondverlichting. In Bennekom schermt een boomstam een deel van het zicht af. De Kolkakkerweg toont de bestaande terugval zonder beschikbare bronfoto. De Torenstraat behoudt de ingemeten winkelpui. De overgang tussen lokale geometrie en BAG blijft zichtbaar. Deze vergelijking toetst behoud van de bestaande weergave. Een echte, nieuw geaccepteerde AI-gevel in de browser ontbreekt.

| Grootheid | Voor | Na |
|---|---:|---:|
| Alle gevelbestanden incl. corridors, bytes | 6.078.066 | 6.078.066 |
| 37 unieke opgevraagde gevelbestanden, bytes | 858.145 | 858.145 |
| Hele site koud, overgedragen bytes | 96.026.723 | 96.047.697 |
| Hele warme route, overgedragen bytes | 19.576.774 | 19.488.434 |
| Start koud, ms | 26.369,8 | 26.142,0 |
| Start warm, ms | 27.363,0 | 26.289,2 |
| Piek heap plus achterliggende buffers koud, GB | 3,787 | 6,076 |
| Piek heap plus achterliggende buffers warm, GB | 5,027 | 5,021 |
| Piek geveltexturen BAG, bytes | 4.038.052 | 4.038.052 |
| Mediane frametijd BAG, ms | 33,3 | 33,3 |
| Beelden per seconde, circa | 30 | 30 |
| Mediaan van p95 per BAG-opname, ms | 34,25 | 35,30 |

De optionele bouw rapporteerde nul gewijzigde tegels. `cmp` en `diff` bevestigden dat manifest en tegelbestanden bytegelijk waren. Eén koud/warm-paar per versie met 30 frames per opname is te klein voor conclusies over snelheid. Dezelfde browsertab is hergebruikt, waardoor de sterk afwijkende koude geheugenpiek ook eerder toegewezen geheugen kan bevatten. De benchmark registreerde geen applicatiefouten. De statische server gaf wel 404-antwoorden voor enkele live-API's en ontbrekende LiDAR-tegels in de momentopname. De overige sitebestanden zijn tijdens deze vergelijking constant gehouden.

Voor een nieuwe vergelijking zijn dit de stappen op macOS. Gebruik in de eerste kopie de eerdere versie van `js/ede-facades.js`. Start server en Chrome in afzonderlijke terminals met dezelfde waarde voor `D`. Houd alleen de map `site` bereikbaar.

```sh
mkdir -p "$D/site"
cp -cR js index.html css assets vendor "$D/site/"
git show HEAD:js/ede-facades.js > "$D/site/js/ede-facades.js"
python3 -m http.server 8916 --bind 127.0.0.1 --directory "$D/site"
# In een tweede terminal
"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" \
  --user-data-dir="$D/qa-chrome" --remote-debugging-port=9386 --no-first-run \
  --no-default-browser-check --disable-background-timer-throttling \
  --disable-renderer-backgrounding --disable-backgrounding-occluded-windows \
  --disable-extensions about:blank
```

```sh
measure_facade_route() {
  EDE_BENCH_SCENARIOS=facade-ai EDE_BENCH_RUNS=1 EDE_BENCH_FRAMES=30 \
  EDE_BENCH_VIEWPORT=1280x720 EDE_BENCH_SCREENSHOTS="$D/$1" \
    node tools/benchmark-ede.mjs "$D/$1.json" http://127.0.0.1:8916 9386 'perf=1'
}
measure_facade_route before
cp js/ede-facades.js "$D/site/js/"
"$P" -B tools/build-ede-facades.py "$D/walls.json" \
  --automatic "$D/mps/automatic.json" --output "$D/site/assets/ede-facades.json"
cmp "$D/site/assets/ede-facades.json" assets/ede-facades.json
diff -qr "$D/site/assets/ede-facades" assets/ede-facades
measure_facade_route after
```

De laatste twee bestandsvergelijkingen verwachten alleen bij een lege aanvulling identieke uitvoer. Na het vastleggen van de wijziging in Git moet voor de eerste opname de revisie van vóór de wijziging worden gebruikt in plaats van `HEAD`.

## Wat nog op straat moet worden getoetst

De resterende proef vereist per deelgebied toegestane, originele opnamen met cameraposes van meerdere kanten, onafhankelijke handmetingen inclusief bouwlagen en een echte orthofacade-run voor dezelfde BAG-wanden. Controleer dan eerst de koppeling bij naastgelegen woningen, hoekpanden, begroeiing, auto's en verschillende camerahoogten. Kalibreer op de afzonderlijke kalibratiepanden en vergelijk de drie methoden op nieuwe, onaangeroerde toetsgevels. Meet ook kleur en materiaal bij uiteenlopende belichting. Herhaal de visuele controle en prestatieproef met daadwerkelijk gewijzigde tegels en afzonderlijke browsersessies. Tot die tijd blijft de aanvulling buiten de normale spelbouw.
