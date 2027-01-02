# Gemeentelijke kaartlagen in Ede

[Bronnengids per onderwerp en per bron](bronnen.html#kaartlagen) · [GeoVisia en de bomen](bomen.md) · [Bestanden en controlesommen](../assets/ede-atlas/bronnen.json)

Open de stadsatlas met **M** en kies **Lagen**. Kies een kaartlaag en zoek bijvoorbeeld op een kunstenaar, straatnaam, type of bron-ID. De pijlen springen naar het vorige of volgende resultaat. Klik op een stip, lijn of vlak om de velden en het bron-ID te bekijken. Klik opnieuw als meerdere registraties op dezelfde plek liggen. **Toon alles** past de kaart aan de huidige selectie aan. Wis de zoekterm voor het volledige overzicht. Sluit **Lagen** om weer via de kaart te reizen.

De onderstaande negen bronnen vullen de [GeoVisia-bomen](bomen.md) aan. Ze leveren 21 afzonderlijk te laden kaartlagen. De atlas gebruikt de bestaande kaart en coördinaten van de simulatie. De ACV-gegevens verbeteren ook de uitvoering van bestaande 3D-containers. Andere toevoegingen zijn raadpleegbaar als kaartinformatie. Zo telt een historische woning niet als een huidig pand en ontstaat er geen tweede bank bij een bestaande 3D-bank.

## Van bron naar toepassing

Opname van 30 december 2026 via [Gemeente Ede, KaartViewer](https://geo.ede.nl/). Het [bronbestand per laag](../assets/ede-atlas/bronnen.json) vermeldt de directe gemeentelijke laagbeschrijving, bronvelden, aantallen vóór en na selectie, bestandsnamen en SHA-256-controlesommen. De aantallen in de tabel gelden na begrenzing op GM0228. De gemeentelijke gegevens zijn een momentopname.

| Bron | Laag in de atlas | Wat is overgenomen |
| --- | --- | --- |
| [Kunst in Ede](https://geo.ede.nl/?@Kunst-in-Ede) | Kunst en gedenktekens | 156 locaties met titel, kunstenaar, materiaal, jaar, afmetingen en route waar beschikbaar. Foto’s en begeleidende teksten zijn weggelaten. |
| [ACV Containers](https://geo.ede.nl/admin/v2/kaartviewerapi/bookmark/60/bookmarkpresentation/10911/presentation) | ACV-containers | 1.109 registraties met afvalcategorie, uitvoering, inworp en locatienummer. Verschillende afvalstromen kunnen dezelfde positie delen. |
| [Fietsparkeerlocaties](https://geo.ede.nl/?@Fietsparkeerlocaties) | Fietsparkeren centrum | 17 vlakken met in totaal 1.682 plaatsen. De capaciteit beschrijft de voorziening. De bezetting in de simulatie wordt apart berekend. |
| [Terrassen extern](https://geo.ede.nl/admin/v2/kaartviewerapi/bookmark/60/bookmarkpresentation/5284/presentation) | Terrassen | 296 contouren met bedrijfsnaam, adres, oppervlakte en verdeling tussen gemeentelijke en eigen grond. Eén bedrijf kan meer vlakken hebben. |
| [Zitbanken](https://geo.ede.nl/admin/v2/kaartviewerapi/bookmark/60/bookmarkpresentation/14501/presentation) | Zitbanken en picknicktafels | 1.501 banken, 211 picknicktafels en vier onbekende typen. De oriëntatie is niet vastgelegd. |
| [Openbare laadpalen](https://geo.ede.nl/?@Openbare_laadpalen) | Gerealiseerd en overige statussen | Van 783 punten zijn 534 gerealiseerde en 247 overige locaties binnen Ede getoond. Twee liggen buiten de grens. De tweede laag bevat ook opties, voorbereidingen en semi-publieke locaties. Aantallen vakken zijn geen live beschikbaarheid. |
| [Cultuurhistorische waardenkaart](https://geo.ede.nl/?@Cultuurhistorische_waardenkaart_extern) | Historische objecten, woningen en boerderijen, erven, rijksmonumenten, wallen | 1.211 objecten met functie of bouwperiode, 951 historische locaties van het type ‘woning of boerderij’, 2.566 erfvlakken met grondgebruik, 224 rijksmonumenten en 4.976 wallen met type en datering. De lagen overlappen. |
| [Recreatieve routes](https://geo.ede.nl/?@Recreatieve_Routes) | Wandelen, MTB, ruiterpaden, fietsknooppunten | 12 wandelroutes, zeven MTB-records inclusief aanrijroutes, 321 ruitertrajecten en 62 fietsknooppunten. Zeven ruiterrecords missen een geometrie. De lijnen geven de bron weer en veranderen de routeplanner of toegangsregels niet. |
| [Groen-blauwe dooradering](https://geo.ede.nl/admin/v2/kaartviewerapi/bookmark/60/bookmarkpresentation/14392/presentation) | Houtwallen, water, bos en bomenrijen, solitaire bomen, overige elementen | De indeling van NEO, geometrie, meetbron, hoogte en kroonoppervlakte waar aanwezig. Solitaire bomen staan als punt binnen het kroonvlak op de kaart. Deze punten zijn ongeschikt als extra stam zonder afzonderlijke controle. |

## Welke 3D-containers zijn veranderd?

Van de 483 bestaande objecten hadden er 327 een generiek model. We koppelen de nieuwe bron op maximaal 15 cm van de oorspronkelijke RD-positie uit het [plaatsingsverslag van MOR](../tools/data/ede-municipal-detail.review.json.gz). Alleen als alle nabije registraties dezelfde uitvoering aangeven, nemen we het model over. De 321 wijzigingen betreffen 223 bovengrondse, 76 ondergrondse en 22 halfondergrondse containers. Bij vijf plaatsen verschillen de uitvoeringen en bij één ontbreekt een match. De eerdere schatting van 316 gebruikte de getekende posities. Vijf verschoven containers zijn nu ook herkend.

De oorspronkelijke ID’s, posities, maten, botsingsvlakken en BGT-vervangingen blijven gelijk. De 156 bestaande specifieke modellen blijven behouden. Het veld `atlasIds` in [het 3D-bestand](../assets/ede-municipal-detail.json.gz) verwijst naar de betreffende ACV-records. Er zijn geen extra containers geplaatst. Voor 215 containers is een doorstortopening en voor 60 een inworp met volumeaanduiding gemodelleerd. Bij de overige 46 is de opening generiek. Bij 132 objecten vullen we de kleurmarkering aan uit de afvalcategorie. De vorm, kleuren en maten van deze details zijn benaderingen.

## Gebiedsselectie en beperkingen

We toetsen geometrie in RD New (EPSG:28992) aan de gemeentegrens. Paden en vlakken die de grens kruisen behouden hun vorm buiten de grens. De atlas vereenvoudigt detail tot 15 cm en bij de landschapslaag tot 1 m. De schermcoördinaten zijn afgerond op 10 cm in het Oude Kerk-stelsel. De gemeente blijft de bron voor precieze metingen.

De laag van NEO is opgevraagd in 372 kilometervakken. Na splitsing van drukke vakken zijn 414 reacties verwerkt. In 122 vakken zijn alle snijdende objecten opgehaald. Bij de overige 292 is na time-outs gekozen voor volledig ingesloten objecten in overlappende vakken met 75 tot 125 meter extra ruimte aan elke kant. Lange waterlopen en grote bosvlakken kunnen daardoor ontbreken. De vakken bestrijken de gemeente, de objectlijst is niet volledig.

Van 249.590 rijen waren 59.244 herhalingen van hetzelfde ID in overlappende vakken. Nog eens 23.992 objecten lagen buiten de gemeente. Er blijven **166.354 landschapselementen** over. De atlas verdeelt die over 7.824 houtwallen, singels en hagen, 16.599 waterelementen, 31.002 andere houtachtige elementen zoals bomenrijen en bos, 90.470 solitaire kronen en 20.459 overige elementen. Deze aantallen tellen niet mee bij het aantal bomen in 3D.

## Herhalen

Gebruik de lokale opname als de inhoud gelijk moet blijven. De bestanden met ruwe reacties staan buiten de repository. Na een nieuwe basisimport van gemeentelijk straatmeubilair voert de tweede stap de ACV-verrijking opnieuw uit.

```sh
export EDE_ATLAS_CACHE="$HOME/.cache/ede-in-3d/kaartlagen-2026-12-30"
run_ede_atlas() {
  uv run --python 3.12 --with pyproj==3.8.0 --with shapely==2.2.0 \
    --with numpy==2.6.0 --with scipy==1.18.1 python -B "$@"
}
run_ede_atlas tools/ede_atlas_sources.py "$EDE_ATLAS_CACHE" --download
run_ede_atlas tools/build-ede-atlas.py "$EDE_ATLAS_CACHE"
node --test tests/ede-atlas.test.cjs
```

Zonder `--download` gebruikt de eerste stap alleen de cache. Kies bij een nieuwe opname een nieuwe map en controleer de wijzigingen in bronvelden, aantallen en kaartobjecten. De [inleescode](../tools/ede_atlas_sources.py) controleert aantallen en CRS. De [verwerking](../tools/build-ede-atlas.py) controleert de identiteit van overlappende records. De [atlas](../js/ede-atlas.js) laadt alleen de gekozen laag. Een zoekactie doorzoekt de bron-ID en de getoonde gegevens van die laag.

**Bronvermelding en hergebruik.** Gemeente Ede via KaartViewer, ACV, NEO, de cultuurhistorische waardenkaart en de in de bronlagen genoemde registraties. Voor gebruik buiten deze lokale toepassing moet per laag de hergebruiklicentie worden nagegaan. De openbare laagbeschrijvingen geven geen algemene licentie voor alle negen bronnen.
