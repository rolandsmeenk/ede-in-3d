# Erven en agrarische bebouwing in Ede

**347 stallen krijgen in 3D geen automatisch getekende woonramen of woonlicht meer.** Daarvan hadden 334 alleen het OSM-label `yes`. De gemeenteverwerking vond 796 mogelijke erven met 4.569 panden. Voor 329 daarvan bleef de klasse onbekend. Een erfgrens is een schatting. De indeling zegt niets over huidig gebruik, eigenaar of veestapel.

Open de volledige kaart met **M → Erven → Voorbeeld Ederveen**. Kies de oranje stal en daarna de blauwe woning. De witte lijn volgt de selectie. Een groene erfgrens betekent dat ten minste één pand de 3D-aanpassing krijgt. Geel betekent alleen inspectie. Klik tussen gebouwen voor informatie over het erf. Schakel **Erven** uit om weer te teleporteren.

[Uitvoercommando’s en bronlicenties](erven-verwerking.md#opnieuw-uitvoeren) · [Inspectie in de stadsatlas](erven/inspectie.jpg) · [Dekking, klassecijfers en matrices als JSON](ede-yards-report.json) · [Referenties en beeldlocaties](../tools/data/ede-yard-reference.json) · [Correcties](../tools/data/ede-yard-corrections.json)

| Drieënhuizerweg, zelfde camera per paar | Voor | Na |
| --- | --- | --- |
| 3DBAG vanaf straat | ![Stal met woonramen](erven/3dbag-street-voor.jpg) | ![Stal met behouden dakvorm en gesloten gevel](erven/3dbag-street-na.jpg) |
| Voor het laden van 3DBAG | ![Automatische ramen op de lange gebouwen](erven/aerial-voor.jpg) | ![De woning rechts houdt haar ramen](erven/aerial-na.jpg) |
| Overige beelden | [Straat](erven/street-voor.jpg) · [3DBAG van boven](erven/3dbag-voor.jpg) | [Straat](erven/street-na.jpg) · [3DBAG van boven](erven/3dbag-na.jpg) |

## Dekking

De proef in de vijf benoemde gebieden gaf 429 kandidaat-erven en liet alle automatische wijzigingen uit. Daarna volgde de gemeente als geheel. De gebieden zijn vaste vensters in lokale meters uit [region](../tools/ede_yards.py), geen administratieve buurten. Een pand telt bij zijn binnenpunt, een erf bij zijn eerste kernpand op sleutelvolgorde.

| Gebied | Pandrecords | Mogelijke erven | Panden op erven | Daarvan onbekend | Stalvoorstellen | In 3D aangepast |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Binnenveld | 1.028 | 56 | 349 | 18 | 75 | 4 |
| Ederveen | 3.384 | 127 | 672 | 46 | 143 | 58 |
| Noord bij Lunteren, Wekerom en Harskamp | 8.553 | 244 | 1.406 | 97 | 246 | 143 |
| Frankeneng | 429 | 1 | 2 | 0 | 0 | 0 |
| Woonwijken | 12.507 | 1 | 1 | 0 | 0 | 0 |
| Rest gemeente | 60.333 | 367 | 2.139 | 168 | 382 | 142 |
| **GM0228** | **86.234** | **796** | **4.569** | **329** | **846** | **347** |

Op erven zijn verder 753 woningen, 51 historische boerderijen, 1.558 loodsen, 18 kassen, 914 kleine bijgebouwen, 8 gemengde en 92 overige panden voorgesteld. Buiten én binnen erven samen bleven 42.639 panden onbekend. Van alle records hebben er 77.855 een BAG-ID, 76.855 bruikbare dakvlakken, 59.215 een kleurmonster en 3.179 een aanvullende AHN6-hoogte. Bij 2.187 is de koppeling onzeker. De inspectielaag bevat alle erfpanden plus 39 controles, correcties en handgemaakte panden buiten erven.

## Toets en keuze voor 3D

De vooraf vastgelegde steekproef bestaat uit visueel beoordeelde vormen op de orthofoto van 2026 en gedocumenteerde historische locaties. Van 58 beeldlocaties zijn er vier uitgesloten wegens sloop of twijfel. Twee foto's tonen elk twee aparte erven. Nieuw Reemst komt uit de bestaande fotosurvey. De controles omvatten bedrijfshallen, maneges, sporthal, tuinhuisjes en recreatiepark. Dit is een gerichte steekproef met veel stallen en één beoordelingsronde, geen onafhankelijke terreinopname. Zeldzame klassen zijn ondervertegenwoordigd.

Het lokale random forest gebruikt 160 bomen, minimaal twee voorbeelden per blad, zaad 228, geometrie, dak-, omgevings- en bronkenmerken en de mediane kleur van een vlak van circa 3 × 3 m uit 2025. De 2026-beelden blijven buiten de invoer. De [evaluatie](../tools/ede_yard_validation.py) controleert dat een pand, foto of herkend erf nooit over groepen verdeeld is. Alle 36 trainingsvoorbeelden en 41 kalibratievoorbeelden liggen buiten Noord (`z < -6500`, `-2400 ≤ x < 7000`). De eindtoets telt 54 panden. De handmatige correcties komen pas na het meten.

| Methode | Goed op kalibratie | Goed op eindtoets | Onbekend op eindtoets |
| --- | ---: | ---: | ---: |
| OSM-bronlabels | 7/41 | 11/54 | 36 |
| Regels | 29/41 | 36/54 | 5 |
| Lokaal model | 34/41 | 44/54 | 0 |

Het model vond alle 24 stallen, maar wees ook acht andere panden als stal aan. Daarom blijft de modeluitkomst alleen zichtbaar bij inspectie. De regelscore is een optelsom van aanwijzingen op een schaal tot 100, geen kanspercentage. Per klasse is de laagste grens van 75, 80, 85, 90 of 95 gezocht met nul fouten en ten minste vijf vertegenwoordigde referentiegroepen. Dezelfde eis gold op de eindtoets. Alleen herkenbare stallen en geregistreerde woningen kwamen in aanmerking. Voor andere klassen ontbreekt een veilige automatische gevelingreep. Bij woningen bleef één fout in zes gevallen tot en met 90, bij 95 bleef geen geval over.

**Alleen de stalregel vanaf 75 haalde beide toetsen.** Vereist zijn onder meer een eenduidige OSM/BAG-koppeling, dakhoogte en helling, fotodekking, een BGT-voedersilo binnen 15 m, geen woonregistratie en geen tegenbewijs. Kalibratie leverde 9/9 juiste selecties op vijf erven op. In Noord waren alle 16 selecties op elf erven juist, met 8 gemiste stallen. Dat geeft voor deze selectie precisie 1,000, recall 0,667 en F1 0,800. Het geringe aantal onafhankelijke erven laat geen garantie voor alle 347 toe.

Op de 12 referentie-erven voor kalibratie miste de groepering het herbestemde Nieuw Reemst en splitste ze één erf bij Ederveen (beeld 8). Twee controlegroepen kregen ten onrechte een erf. In Noord werd één van 17 erven gemist (Memelinkhoeve), geen gesplitst en geen samengevoegd. Drie controles kregen een erf (materiaalopslag, rijhal en laadhal). Ook bij kalibratie was er geen samenvoeging. Dit zijn tellingen op de gelabelde panden. Een erf telt als gevonden zodra één referentiepand eraan is gekoppeld. De aangrenzende erven op beelden 10 en 49 bleven gescheiden. Het erf op beeld 11 ligt aan beide zijden van de tegelrand bij x = −5.632 m en heeft één sleutel `e-0228100000003189`.

[Bekijk de precisie, recall, F1 en verwarringsmatrices per klasse](erven-verwerking.md#eindtoets-per-klasse).

## Kaart en regressies

De twee gebouwrenderers lezen dezelfde [sleuteltabel](../assets/ede-yards-v1.json) van 14.757 bytes. [De inspectielaag](../assets/ede-yards-review-v1.json.gz) van 487.310 bytes laadt pas na aanklikken. De OSM-weergave en 3DBAG gebruiken respectievelijk het OSM-ID en de BAG-feature. De ingreep beperkt zich tot de automatisch berekende raamindeling en verlichting. De bestaande kleine-schuurregel, dakprofielen, gemeten gevelopeningen, materialen, toegangen en botsingsvormen blijven intact. Er worden geen extra gebouwen geplaatst. Bij ontbrekende gegevens blijft het bestaande model zichtbaar.

De negen [historische locaties](map-and-assets.md#reusable-farm-buildings-hallehuis-and-barn), Boerderij Hoekelum, De Lange Weide en Nieuw Reemst hebben voorrang. Voor 15 gekoppelde historische contouren vult de laag de BAG-uitsluitingen aan of bevestigt ze. Voor de getekende aanbouwen bij Pothoven, Oud Willigerweg en Heuvelseweg is de koppeling onvoldoende voor een extra uitsluiting. Een grotere gemeten schil kan daar deels overlappen. Het hallehuis wordt nergens automatisch toegevoegd.

**Controle in Chrome** met WebGPU, 1280 × 720, snelle kwaliteit, warme cache, 45 frames per standpunt en stilgezet verkeer. De oorspronkelijke nulmeting startte in 35,00 s bij 3,85 GB piek. Tijdens het werk wijzigden andere kaartlagen. De getoonde paren vergelijken daarom dezelfde camerastanden met de erflaag uit en aan. In verse tabs duurde de start 26,48 s uit (3,84 GB) en 28,45 en 24,89 s aan (3,79 en 3,77 GB). Dit is de gecombineerde piek van JavaScript-heap en achtergrondbuffers tijdens laden, zonder GPU-geheugen. Het 95e percentiel van de frametijd was 34,6–35,4 ms. De verschillen zijn te klein ten opzichte van de spreiding voor een conclusie over snelheid. Bij meerdere volledige herladingen in één tab bereikte Chrome een keer de geheugenlimiet. De verse runs voltooiden zonder fouten en bevestigden 3DBAG-dekking op beide laatste beelden. Een klik op stal `w271592286` gaf 98/100 en op woning `w271592931` 94/100 met behoud van het bestaande model.

**Tests op 28 december 2026.** Vooraf slaagden 81 Python-tests en 764 van 781 Node-tests. Zestien Node-tests misten een testimport voor `./ede-roof-surface.js` en één miste het lidar-boommanifest. De import is aangevuld voor de boerderijen en de uitbreiding met Nieuw Reemst. Het boommanifest kwam gedurende het werk beschikbaar. Na afloop slaagden 99 Python-tests en 777 van 791 Node-tests. De 14 resterende fouten zijn dezelfde ontbrekende testimport in bestaande tests. Een extra tijdsoverschrijding bij `ede-live-signals` onder volle belasting verdween bij afzonderlijke uitvoering en met drie parallelle testprocessen. Zonder gedownloade bronnen vond een proef 531 mogelijke erven en activeerde geen enkel pand. De herbouw uit cache gaf vier byte-identieke projectbestanden.
