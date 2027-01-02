# Van stam tot boomsoort in Ede

[Alle onderwerpen en bronnen](bronnen.html) · [Bomen](bronnen.html#bomen) · [GeoVisia](bronnen.html#geovisia) · [Ontbrekende bomen](#ontbrekende-bomen) · [AI](bronnen.html#boomai) · [Resultaten per soortgroep](../assets/ede-tree-ai/vergelijking.html) · [Seizoenen](#seizoenen)

Kies op de kaart **Bomen → Voorbeeld Ede**. De gemeente registreert hier een zomereik (*Quercus robur*) met aanlegjaar 1970 en een stamdiameter van 0,5 tot 1 meter. De 3D-weergave gebruikt de groep eik. De AI komt onafhankelijk op eik met een score van 80 op 100. De registratie bepaalt in dit geval het model. De score hoort uitsluitend bij de voorspelling.

## Waar komt elk onderdeel vandaan?

| Gegeven | Bronnen | Verwerking |
| --- | --- | --- |
| Plaats van de stam | [BGT](bronnen.html#bgt), [MOR Ede](bronnen.html#mor), [OpenStreetMap](bronnen.html#osm), provinciale en monumentale bomen, lokale opnamen | [Samenvoegen](../tools/build-ede-trees.py) levert na de [GeoVisia-aanvulling](../tools/ede_geovisia.py) 127.224 stammen. De oorspronkelijke positie blijft de sleutel, ook als de [controle op vrije doorgang](../tools/ede_street_clearance.py) de boom verplaatst of verbergt. |
| Hoogte en kroon | [AHN6](bronnen.html#ahn) | [Hoogtepunten verwerken](../tools/build-ede-lidar-trees.py) levert afmetingen bij 47.018 stammen en 1.310.397 afzonderlijke kroondetecties. Een kroon kan meerdere stammen bedekken. |
| Eerdere soortgroep | [Monumentale bomen van Ede](bronnen.html#monument) en [wegbomen van Gelderland](bronnen.html#provincie) | [Soortnamen groeperen](../tools/ede_tree_types.py) levert de [basis van 13.755 registraties](../tools/data/ede-tree-types-base.json.gz). Lokaal ingemeten bomen houden voorrang. |
| Naam en kenmerken | [GeoVisia – Bomen – Openbaar](https://geo.ede.nl/?@OpenData) | [Ruimtelijk koppelen](../tools/ede_geovisia.py) voegt Nederlandse en botanische naam, aanlegjaar en diameterklasse toe. Alleen bij ontbrekende diameter kan het midden van een begrensde klasse als schatting dienen. |
| Schatting bij onbekende soort | [PDOK-infraroodbeelden 2025](bronnen.html#cir) en [AHN](bronnen.html#ahn), met referenties uit Ede, Arnhem en Utrecht | [80 beeld- en hoogtekenmerken](../tools/ede_tree_photos.py) en 30 afgeleide kenmerken beschrijven de kroon in twee seizoenen. Het [model](../tools/ede_tree_ai.py) voorspelt een van 28 groepen. Coördinaten, stamdiameter, aanlegjaar en labels van buren zijn geen invoer. |

## Welke GeoVisia-punten zijn gebruikt?

Op 30 december 2026 zijn 105 vakken van 2 bij 2 km in RD New (EPSG:28992) opgehaald. Elk vak heeft aan alle zijden één meter extra ruimte om bomen op een rand mee te nemen. De import controleert de aantallen per antwoord en ontdubbelt op GeoVisia-ID. Bij afwijkende gegevens voor hetzelfde ID stopt de verwerking. Na verwijdering van 199 herhalingen en 23 punten buiten de [gemeentegrens GM0228](bronnen.html#kadgrens) blijven van 91.499 rijen **91.277 unieke punten** over. Dit is de dekking van de openbare laag, geen telling van alle levende bomen in Ede.

In de eerste ronde moeten stam en punt elkaars dichtstbijzijnde kandidaat zijn op maximaal 75 cm. In beide richtingen moet de tweede kandidaat minstens 30 cm verder liggen. Handmatig ingemeten stammen worden overgeslagen. Toen bleven 7.864 punten zonder koppeling.

| Uitkomst bij de 83.413 koppelingen | Aantal | Gevolg |
| --- | ---: | --- |
| Nieuwe soortgroep | 68.600 | Toegevoegd aan de bestaande inventaris |
| Zelfde groep als voorheen | 8.090 | Bestaande groep bevestigd, gegevens aangevuld |
| Andere of onvergelijkbare groep | 74 | Eerdere groep behouden, verschil gemarkeerd en uitgesloten van training |
| Geen botanische naam | 2.566 | Geen naam of groep overgenomen |
| Wel een naam, geen passend 3D-profiel | 4.083 | Naam zichtbaar, AI mag die niet vervangen |

Na de eerste ronde hadden 82.355 stammen een soortgroep. Na controle van de resterende punten hebben **86.412 van 127.224 stammen** een geregistreerde soortgroep. Er zijn 85.557 GeoVisia-namen, 78.477 diameterklassen en 66.544 aanlegjaren beschikbaar. Deze aantallen overlappen. Het [register](../assets/ede-tree-types.json.gz) en het [rapport](../assets/ede-tree-ai/report.json) vermelden de vingerafdrukken van de opname.

**Van bronpunt naar boom.** De import schrijft in de opnamemap `koppelingen.csv` met één rij per GeoVisia-ID. Zoek op `geovisia_id` en bekijk de oorspronkelijke RD-positie, de naam, de afstand tot de stam en de soortgroep voor en na koppeling. Filter op `afwijkend` voor de 74 verschillen. Een lege `bron_id` betekent dat er geen betrouwbare koppeling was. Met `bron_id` kun je de rij in de GIS-export van dezelfde opname terugvinden.

## Ontbrekende bomen

[Bronnen voor deze controle](bronnen.html#boomcontrole) · [Analyseprogramma](../tools/ede_geovisia_review.py) · [Eerdere afwegingen bij MOR](../tools/data/ede-tree-inventory.md#mor-positions)

**Uitgevoerd op 30 december 2026** — 11 stammen toegevoegd, 4.773 bestaande stammen via MOR verrijkt en 17 andere plaatsingen apart gehouden voor controle. Van de oorspronkelijke 7.864 punten blijven er 3.080 zonder koppeling. De onderstaande uitsplitsing toont de situatie vóór de aanvulling.

Bij alle **7.864** niet-gekoppelde GeoVisia-punten vonden we hetzelfde ID en minder dan 2 cm positieverschil in de openbare [MOR-laag van Ede](https://geo.ede.nl/geoserver/Ede/wfs?service=WFS&version=2.0.0&request=GetCapabilities). Beide lagen tellen hier als één aanwijzing. De eerdere MOR-import mocht binnen 2,5 m koppelen. Voor de soortnaam uit GeoVisia geldt 75 cm en een voorsprong van 30 cm in beide richtingen. Daardoor kan een bestaande stam nog steeds een ongekoppeld GeoVisia-punt hebben.

### Waar vallen de punten af?

Iedere rij telt één keer, bij de eerste toepasselijke reden. De afstanden zijn in RD New. Voor de vrije ruimte gebruiken we ook de lokale 3D-coördinaten.

| Reden of uitkomst | Punten |
| --- | ---: |
| Bestaande inventarisstam binnen 2,5 m | 6.500 |
| Andere bezette plek binnen 5 m, inclusief stammen op 2,5–5 m, AHN-kronen en verplaatste stammen | 414 |
| Ander GeoVisia-punt binnen 5 m | 172 |
| Op of binnen 55 cm van verkeer | 379 |
| Op of binnen 55 cm van andere obstakels zoals gebouwen, water of looproutes | 182 |
| Eerder handmatig beoordeeld | 4 |
| Onvoldoende steun uit begroeiing, aanlegjaar en hoogte | 133 |
| Onvoldoende vrije ruimte of onduidelijke scheiding van kronen | 52 |
| Kansrijk, aanvullend bewijs nodig | 17 |
| Eerste selectie met een eenduidig BGT-boompunt | **11** |
| **Totaal** | **7.864** |

### Wat leverden de 4.860 mogelijke MOR-koppelingen op?

Van de 6.500 nabije stammen vormden er 4.860 een wederzijds dichtstbijzijnd paar met het MOR-kenmerk en minstens 30 cm voorsprong, op meer dan 75 cm en maximaal 2,5 m. We hebben de [toewijzing nagebootst](../tools/ede_tree_mor.py) met de gedateerde BGT van 18 november 2026, de eerdere inventaris, OSM en de MOR-opname van 30 december. Voor het oude kerngebied was het 20 cm-raster al de invoer. Buiten die kern controleerden we ook de oorspronkelijke, onafgeronde bronposities. Dezelfde stam moest opnieuw winnen bij de oorspronkelijke toewijzingsregels en bij de extra wederzijdse afstandstoets. De koppeling is een reconstructie. Een gedeeld ID tussen MOR en GeoVisia is op zichzelf onvoldoende.

| Besluit | Aantal | Verwerking |
| --- | ---: | --- |
| Nieuwe geregistreerde groep | 4.046 | Soortgroep, naam en beschikbare kenmerken toegevoegd |
| Groep bevestigd | 359 | Eerdere groep behouden, gegevens aangevuld |
| Soort zonder eigen profiel | 368 | Naam en kenmerken zichtbaar, geen automatische vervanging |
| Geen naam | 67 | Overgeslagen |
| Afwijkende soort of familie | 12 | Bestaande gegevens behouden, buiten training |
| Te kleine afstandsmarge | 4 | Overgeslagen |
| Onzekere bronpositie | 3 | Overgeslagen |
| Andere of ontbrekende toewijzing | 1 | Overgeslagen |

De [beslissingen](../tools/data/ede-mor-links.json.gz) zijn gekoppeld aan controlesommen van de bronbestanden. In `mor-controle.csv` in de GIS-export staat per paar het ID, de inventarisrij, afstand en beslissing. Combineer via `bron_id` met `ede-boomsoorten.csv`. De oorspronkelijke afstandstoets van 75 cm blijft voor alle overige bomen gelden.

### Welke bomen zijn toegevoegd?

| Straat | Soort volgens GeoVisia | GeoVisia-ID |
| --- | --- | --- |
| Dokter Kimmijserlaan, Lunteren | Gewone beuk | 53773, 55785, 58385, 58386, 58763 |
| Vaarkamper Engweg, Lunteren | Amerikaanse eik | 33306, 60130, 60534 |
| Achterstraat, Lunteren | Hollandse linde | 13127 |
| Bisschopweg, Lunteren | Zomereik | 55347 |
| Selterskampweg, Bennekom | Gewone beuk | 37430 |

Bij **213 van de 217** nader onderzochte punten reproduceert de eerdere import een conflict met de geschatte breedte van een OSM-weg. Voor de 11 kandidaten ligt de rand van de gemodelleerde BGT-verharding minstens 1,01 m verderop. De oorspronkelijke stamposities liggen minstens 6,33 m van een reeds opgenomen boom of kroonpunt. De 11 kandidaten hebben verschillende BGT-ID’s en hoogtetoppen. Ook na afronding op het 20 cm-raster liggen ze meer dan 5 m uit elkaar.

De [elf nieuwe records](../tools/data/ede-geovisia-placements.json) staan achter de oorspronkelijke 127.213 rijen. Alle eerdere rijen zijn byte voor byte gelijk gebleven. Per boom bewaren we het gemeentelijke ID, BGT-ID, bronpositie, AHN-top en geschatte kroonbreedte. Bij de beuk aan de Selterskampweg schuift alleen de [3D-weergave](../js/ede-tree-data.js) 1,20 m oostwaarts. De afstand tot de gesimuleerde rijlijn neemt toe van 0,71 tot 1,91 m. De kaartinspectie, AI en export gebruiken de oorspronkelijke positie.

Een afstandsgrens alleen kan dubbelingen missen. Bij De Vuurvogel ligt punt **9775** op 5,28 m van de bestaande boom. Een eerdere controle koppelde beide aan dezelfde kroon. De handmatige correctie blijft gelden, net als de drie andere eerdere beoordelingen in de detailselectie.

### Controles en beperkingen

1. We vergelijken alle primaire en noordelijke stammen, noordelijke kroonmonsters, 1.310.397 AHN6-kroonpunten, verplaatste stammen en lokale handmatige plaatsingen. Ook verborgen stammen houden hun bronpositie. Een brede bestaande kroon kan een kandidaat verder dan 5 m uitsluiten.
2. De 217 overgebleven plekken zijn onderzocht in 102 vakken. We toetsen de infraroodbeelden van 2025 en de bestaande [beeldcriteria](../tools/ede_tree_registers.py). Een bekend aanlegjaar vanaf 2025 valt af. In het [AHN](https://service.pdok.nl/rws/ahn/wcs/v1_0?service=WCS&request=GetCapabilities) op 50 cm zoeken we een lokale piek van minstens 3,5 m binnen 2,5 m. Binnen 2 m moet minstens 35% van de rastercellen 3 m hoog zijn. Op 4 m van de top moet het hoogteprofiel in minstens 8 van 16 richtingen met meer dan 25% dalen.
3. De top moet meer dan 3,5 m verwijderd blijven van andere bronpunten. Controleer de oorspronkelijke én afgeronde positie tegen vrije ruimte, kroonbreedtes, straatmeubilair en BGT-wegvlakken. Voor deze bermen eisen we minimaal 1 m tot de verkeersverharding en een bijbehorend wegvlak binnen 6 m. De eerste selectie vereist precies één actief [BGT-boompunt](https://api.pdok.nl/kadaster/bgt/ogc/v1/collections/vegetatieobject_punt?f=html&lang=nl) binnen 75 cm. Gemeente en BGT kunnen dezelfde meting gebruiken.
4. De [voorjaarsfoto van 2026](https://www.pdok.nl/-/hoge-resolutie-luchtfoto-2026-nu-beschikbaar-bij-pdok) geeft visuele context voor kroon en verharding. Een stam kan onder het bladerdek schuilgaan. De elf nieuwe bomen passeren de controles op water, bouwblokken en vrije doorgang. Er was geen veldinspectie.

**Proef met kunstmatig verschoven punten.** In de 102 vakken verschoven we 1.030 bekende registraties elk in acht richtingen over 6 en 8 m. De oorspronkelijke stammen bleven staan. Van de 16.480 verschuivingen voldeden er 8.550 aan de twee afstandseisen van 5 m. Drie daarvan kwamen ook binnen 75 cm van een BGT-boompunt. Geen van die drie haalde de hoogtetoets. Deze proef toetst specifiek verkeerd geplaatste punten. Ze geeft geen algemeen foutpercentage voor de elf echte kandidaten.

### Onderzoek herhalen

Gebruik de lokale GeoVisia-opname en de PDOK-beelden van de [AI-bouwstappen](map-and-assets.md#tree-species-predictions-for-gm0228). De eerste uitvoering kan ontbrekende detailbeelden, hoogtekaarten, BGT-punten en de MOR-opname ophalen. Bewaar de opnamemap, want actuele diensten kunnen veranderen. Laat `--download` weg om dezelfde gegevens offline te controleren.

```sh
uv run --python 3.12 --with pyproj==3.8.0 --with shapely==2.2.0 --with numpy==2.5.5 \
  --with scipy==1.18.1 --with pillow==13.0.0 --with rasterio==1.5.2 \
  python -B tools/ede_geovisia_review.py "$HOME/.cache/ede-in-3d/botany-2025" --download
```

Open lokaal `exports/ede-geovisia-onderzoek/index.html`. Het verslag gebruikt de naastgelegen map `beelden`. `onderzoek.csv` bevat alle 7.864 beslissingen met de afstand tot de dichtstbijzijnde bestaande boom en de reden. Lege velden betekenen dat de betreffende toets niet nodig was of de meting ontbrak. `kandidaten.geojson` en `controle.geojson` houden de twee selecties gescheiden. De geometrie gebruikt lengte- en breedtegraad. De velden `rd_x` en `rd_y` bevatten de originele Rijksdriehoekscoördinaten. `controle.json` bevat aantallen, de verschuivingsproef en vingerafdrukken van de aanvullende bestanden.

## Wat levert de extra training via MOR op?

Van 4.046 nieuwe soortgroepen op bestaande stammen doorstaan er 2.541 de eerste beeld-, hoogte- en jaartoets. De controle op het oorspronkelijke gemeentepunt sluit nog eens 77 voorbeelden uit. Zo blijven **2.464 MOR-voorbeelden en alle 11 nieuwe bomen** over. De 359 bevestigingen tellen nooit dubbel. Na nieuwe uitsluitingen wegens conflicten blijven 62.676 eerdere voorbeelden over.

| Ruimtelijke toets met 110 kenmerken | Bomen | Goed zonder aanvulling | Goed met aanvulling | Verschil |
| --- | ---: | ---: | ---: | ---: |
| Eerdere voorbeelden | 62.676 | 34.593 | 34.702 | +109 |
| Nieuwe voorbeelden | 2.475 | 1.238 | 1.230 | −8 |
| Samen | 65.151 | 35.831 | 35.932 | +101 |

Met dezelfde 110 kenmerken stijgt de herkenning van 55,00% naar 55,15% en het gemiddelde per groep van 21,22% naar 21,56%. Bij de eerste proef met 80 kenmerken daalde het aantal juiste voorspellingen van 35.881 naar 35.843. De 30 toegevoegde kenmerken beschrijven onder meer relatieve hoogte en kleurverschillen binnen de kroon. Ten opzichte van de variant met 80 kenmerken zonder aanvulling zijn er 51 extra treffers. Het gemiddelde per groep was daar 21,62%. De kenmerken zijn gekozen na vergelijking op dezelfde vakken. De kleine winst is verkennend en kan op andere locaties anders uitvallen.

## Wat voegt GeoVisia als geheel toe aan de herkenning?

We hebben de training met en zonder de nieuwe Edese voorbeelden vergeleken op **dezelfde** bomen. Vijf toetsrondes houden telkens hele kilometervakken en een buffer van 25 meter buiten de training. Beide varianten krijgen dezelfde extra voorbeelden uit [Arnhem en Utrecht](bronnen.html#extern). Conflicten en bekende aanlegjaren vanaf 2025 vallen af. Bij een onbekend aanlegjaar mag de boom meedoen als de kroon, hoogte en beide fotoseizoenen bruikbaar zijn.

| Getoetste bomen | Aantal | Goed zonder extra voorbeelden | Goed met extra voorbeelden |
| --- | ---: | ---: | ---: |
| Eerdere registraties | 12.643 | 69,61% | 69,06% |
| Nieuwe registraties | 52.508 | 46,95% | 51,80% |
| Samen | 65.151 | 51,35% | 55,15% |

De combinatie herkent 2.476 extra bomen goed. Het gemiddelde herkenningspercentage met elke groep even zwaar stijgt van 14,02% naar 21,56%. Op de eerdere registraties zijn er 70 minder goed.

Voor alle 86.412 bomen met een geregistreerde groep, inclusief ongeschikte trainingsvoorbeelden, is 46,57% goed. Van de 15.549 voorspellingen met score 75 of hoger klopt 85,31%. Er is geen afzonderlijke eindtoets. **Eik, beuk, Amerikaanse eik en grove den** halen de bestaande drempel van minstens 25 hoge scores met minstens 75% juist in kalibratie en ruimtelijke toets. Van de 337.350 voorstellen boven de drempel voor onbekende groepen betreffen er 291.047 grove den. Die groep haalde 216 van 282 in de toets, Amerikaanse eik 36 van 48. De onderbouwing is dus beperkter dan voor eik en beuk. Dit zijn schattingen. Bekende namen, ingemeten bomen en geregistreerd naaldbos houden voorrang.

## Seizoenen

Kies **Environment → Live** voor de datum in Ede of **Custom → Season** voor een vast seizoen. De [zeven bladverliezende en negen wintergroene profielen](../js/tree-seasons.js) sturen het uitlopen, de herfstkleur en de bladval. De dagen zijn schattingen voor Ede, geïnspireerd op [De Natuurkalender](https://www.naturetoday.com/intl/nl/observations/natuurkalender). Het weer en de individuele boom kunnen daarvan afwijken.

![Dezelfde vier voorbeeldbomen en een bosvak in voorjaar, zomer, herfst en winter](boomseizoenen.png)

Voor deze vergelijking staan vier bomen uit de viewer naast elkaar op dezelfde hoogte van 14 meter. De AI leverde de twee linker soortgroepen. De twee rechter bomen komen uit de registers. Daarnaast staat hetzelfde bosvak van 500 bij 500 meter in elk seizoen.

| Wat weten we van de boom? | Hoe bepalen we het seizoensgedrag? |
| --- | --- |
| Ingemeten of geregistreerd | Een expliciete seizoensgroep heeft voorrang. De [botanische naam](../js/ede-tree-data.js) helpt ook bij de 4.451 GeoVisia-bomen zonder eigen 3D-profiel. Zes steeneiken behouden hun eikenvorm en krijgen wintergroen blad. |
| Soort geschat door AI | De [bestaande selectie](bronnen.html#boomai) geldt ook voor de afzonderlijke AHN6-kronen. Een geaccepteerde grove den blijft groen. Eik, Amerikaanse eik en beuk volgen het late bladvalprofiel. De scoregrens blijft 75. |
| Onbekende soort | De [BGT-bosindeling](bronnen.html#bgt), de veldinventarisatie van [De Roekel](https://pub.sovon.nl/static/publicaties/2022_03_Broedvogels_van_Roekel_en_De_Zanding_in_2021-WEB.pdf#page=9), de kroonmaten en de standplaats sturen de [schatting](../js/ede-tree-types.js). Ook op kleinere apparaten telt het bostype mee. Bij gemengd bos zonder nadere informatie nemen we gelijke delen loof- en naaldbomen aan. |

Voor de uitzonderingen gebruiken we de beschrijvingen van de Royal Horticultural Society. [Steeneik](https://www.rhs.org.uk/plants/14264/quercus-ilex/details), [hulst](https://www.rhs.org.uk/plants/9087/ilex-aquifolium/details) en [grove den](https://www.rhs.org.uk/plants/13141/pinus-sylvestris/details) blijven groen. [Lariks](https://www.rhs.org.uk/plants/9835/larix-decidua/details), [watercipres](https://www.rhs.org.uk/plants/11093/metasequoia-glyptostroboides/details/) en [moerascipres](https://www.rhs.org.uk/plants/17999/taxodium-distichum/details) verliezen hun naalden. We interpreteren de schrijfwijze *Elaeagnus ebbingel* in GeoVisia als [*Elaeagnus × ebbingei*](https://www.rhs.org.uk/plants/93213/elaeagnus-%C3%97-ebbingei/details) voor het wintergroene blad. De bronnaam blijft intact.

### Wintergroene bomen

![Grove den volgens de AI, geregistreerde fijnspar en steeneik en hetzelfde bosvak in de vier seizoenen](wintergroene-bomen.png)

De [soortkeuze](../js/ede-tree-types.js) bepaalt welk kleurprofiel de boom krijgt. Een grove den uit GeoVisia, een door de AI herkende grove den en een grove den in een ingetekend dennenbos gebruiken dezelfde kleuren. Bij een geregistreerde boom zonder eigen 3D-model bepaalt de botanische naam het profiel. De acht groepen in de bronbestanden blijven gelijk.

| Kleurprofiel | Voornaamste verschil door het jaar heen |
| --- | --- |
| Den | Lichtgroene scheuten in het voorjaar, enkele warme tinten dieper in de kroon in het najaar en een koelere wintertint |
| Spar | Iets later lichtgroene uiteinden, in de winter wat blauwer |
| Zilverspar en douglasspar | Frisse, lichtere voorjaarsgroei en een kleine verschuiving naar koeler groen in de winter |
| Cipresachtigen en thuja | Vroeg frisgroen, 's winters een lichte bronszweem |
| Taxus | Lichte uiteinden op een verder donkere kroon |
| Hulst en laurierkers | Lichter nieuw blad en een donkerder wintertint |
| Steeneik | Zilverachtig jong blad dat geleidelijk donkergroen wordt |
| Wintergroene olijfwilg | Zilverachtige voorjaarsgroei en een koelere wintertint |
| Overige en onbekende wintergroene naaldbomen | Een bescheiden verschuiving van fris naar gedempt groen, ook bij ceders en mammoetbomen |

Deze kleuren en het moment van uitlopen zijn visuele schattingen per groep. Als referenties gebruiken we onder meer de [grove den](https://www.rhs.org.uk/plants/13141/pinus-sylvestris/details), [steeneik](https://www.rhs.org.uk/plants/14264/quercus-ilex/details), [taxus](https://www.rhs.org.uk/plants/18001/taxus-baccata/details/), [thuja](https://plants.ces.ncsu.edu/plants/thuja-occidentalis/) en [seizoensgebonden naaldverlies](https://yardandgarden.extension.iastate.edu/encyclopedia/seasonal-needle-loss). De [bladweergave](../js/tsl-materials.js) legt de jonge groei bij de uiteinden van de twijgen. Enkele oudere naalden binnenin kleuren warmer. Bij den en steeneik suggereren kleine goudgele en bruine kleuraccenten de bloei en rijping. Kegels en eikels hebben geen eigen 3D-geometrie. De kroon blijft het hele jaar gesloten.

### Bos op afstand

De [berekening](../tools/build-ede-tree-seasons.mjs) verdeelt het geschatte kroonoppervlak over de vier omliggende rasterpunten op 10 meter afstand van elkaar. De invoer bestaat uit 126.607 inventarisstammen na de plaatsingscorrecties, 497 noordelijke bomen, 11.344 noordelijke steekproefpunten en 1.310.397 AHN6-kronen. Voor 159.116 invoerpunten bepaalt de AI de soortgroep na alle voorrangsregels. Deze aantallen gaan vooraf aan de zichtbaarheidstoetsen in de viewer en zijn geen telling van unieke zichtbare bomen.

De [seizoenskaart](../assets/ede-forest-canopy/seasons.bin.gz) bevat 1.688.243 rasterpunten met krooninformatie. Daarvan combineren 774.787 punten twee profielen. Het aandeel wintergroen wordt afgerond op achtsten. Bij een combinatie van wintergroene en bladverliezende bomen kiezen we per deel het profiel met het grootste kroonoppervlak. In volledig wintergroen of volledig bladverliezend bos mengen we de twee sterkste profielen. De [bosweergave](../js/ede-forest-canopy.js) mengt hun kleuren en laat in de winter openingen tussen de takken. Beide detailniveaus gebruiken dezelfde kaart. Bij ontbrekende krooninformatie valt de viewer terug op de bosindeling en daarbuiten op een algemeen loofboomprofiel.

Bouw de kaart opnieuw met `node tools/build-ede-tree-seasons.mjs` na wijzigingen in de invoer of profielen. Controleer de opgeslagen kaart met `node tools/build-ede-tree-seasons.mjs --check`.

## Herhalen en controleren

Volg de [bouwstappen en versies](map-and-assets.md#tree-species-predictions-for-gm0228) vanaf de projectmap. De basis staat in het project. Na vernieuwing van de basis moet ook de GeoVisia-koppeling opnieuw worden gemaakt. Geef een nieuwe opname een eigen gedateerde map, zodat bestanden van twee opnamedata gescheiden blijven. Zonder `--download` worden uitsluitend de lokale bronbestanden gebruikt. Bewaar die voor een exacte herhaling.

De [GIS-export](../tools/export-ede-tree-ai.py) schrijft `exports/ede-boomsoorten.zip`. Gebruik `rd_x` en `rd_y` in EPSG:28992. `bron_id` verwijst naar de inventarisrij. `registratie` is de soortgroep, `soortnaam` en `soortnaam_ned` komen uit GeoVisia. `ai_voorstel` en `ai_score` zijn afzonderlijke modeluitkomsten. Het archief bevat ook de validatie en de vergelijking per groep.

**Bronvermelding.** Gemeente Ede, [GeoVisia – Bomen – Openbaar](https://geo.ede.nl/?@OpenData), [laagbeschrijving](https://geo.ede.nl/admin/v2/kaartviewerapi/bookmark/60/bookmarkpresentation/9073/presentation). In deze laag is geen afzonderlijke hergebruiklicentie gevonden. Controleer die vóór verdere publicatie. Voor de overige bronnen staan de [vermeldingen en voorwaarden](map-and-assets.md#tree-species-predictions-for-gm0228) bij de bouwstappen.
