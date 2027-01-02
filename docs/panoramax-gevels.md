# Gevelanalyse met Panoramax

[Gevelcatalogus](../exports/ede-woongevels.html) · [Controlebestand](../tools/data/ede-panoramax-report.json) · [Basisprofielen](woongevels.md) · [Fotofietsroute](../exports/ede-fotoronde.html)

Kies **Bekijk AI-verfijningen** voor één kaart per aangepast blok of los pand. De kaart vermeldt per kenmerk hoeveel bruikbare foto's de schatting ondersteunen. Onder **Bronfoto’s** staan de individuele opnamen. Met **Toon vóór AI** vergelijk je de schatting met het bestaande ontwerp. De knop past alleen het voorbeeld aan. De 3D-weergave gebruikt de nieuwe schattingen automatisch op de daarvoor geselecteerde gevels. De foto's en modelgewichten blijven buiten de webmap.

## Resultaat

Op 30 december 2026 stonden er **5.264 openbare beeldvermeldingen** met een camerapositie binnen de gemeentegrens in de index. Van de 9.104 treffers in de omhullende rechthoek vielen er 3.840 buiten de gemeente. Alle **5.263 beschikbare foto’s** zijn opgehaald in standaardresolutie en geanalyseerd. De [overige vermelding](https://api.panoramax.xyz/api/collections/8bf909e5-b10f-4637-bd4f-c7760d67679d/items/6bdf0790-8775-4a38-b2f9-a17f64982d1b) gaf HTTP 404 op de oorspronkelijke server voor alle drie de afbeeldingsformaten en het bijbehorende bronrecord. De import controleert dit opnieuw bij een volgende uitvoering. Een tijdelijk mislukte download kan geen compleet eindrapport opleveren.

De 2.015 panorama’s en 3.248 gewone foto’s leverden 11.308 perspectieven op. Bij 3.350 foto’s herkende het model onvoldoende gebouwoppervlak. Voor 1.128 was er geen bruikbare projectie op een woonpand en voor 390 bleef er na de zichtcontrole te weinig gevel over. Bij één overige opname ontbrak de kijkrichting. Voor de resterende 394 foto’s bleven 625 mogelijke geveluitsneden over, verdeeld over 154 van de 16.898 groepen woonpanden.

**110 verschillende foto’s verfijnden 47 van de 37.452 woonpanden (0,13%).** Dit zijn vijf blokken met ieder twee panden en 37 afzonderlijke panden. Van de 47 vielen er 46 volgens de projectie zelf in beeld. Eén pand kreeg het profiel van zijn buur. De profielkoppeling is voor alle 47 gecontroleerd in zowel de BAG- als de OSM-weergave. In de overige 112 groepen met kandidaten ging het om 63 groepen met onvoldoende bruikbaar beeld, 48 zonder voldoende overeenstemming en één handmatig beoordeelde rij in De Bossen. Het profiel van die rij bleef behouden.

| Buurt | Groepen aangepast | Woonpanden | Kleur | Materiaal | Raamritme |
| --- | ---: | ---: | ---: | ---: | ---: |
| Meulunteren/De Valk | 14 | 14 | 12 | 7 | 1 |
| Wekerom dorp | 12 | 15 | 12 | 10 | 1 |
| Wekeromse Meent | 11 | 13 | 10 | 3 | 0 |
| Eschoter Veld | 5 | 5 | 5 | 2 | 0 |
| **Totaal** | **42** | **47** | **39** | **22** | **2** |

De drie laatste kolommen tellen groepen en kunnen overlappen. Het materiaal werd bij 20 groepen als baksteen en bij twee als pleisterwerk ingeschat. Zoek in de catalogus op `0228100000016097` voor het geschatte raamritme van 2,98 m uit drie van drie geschikte opnamen en op `0228100000056854` voor 2,79 m uit drie van vier. Dit zijn geschatte afstanden tussen raamcentra, geen landmeetkundige maten. De 67 overige buurten kregen geen automatische wijzigingen. De [fotofietsroute](../exports/ede-fotoronde.html) richt zich op woonstraten in Ede waar in deze inventarisatie geen camera dichtbij staat en op ontbrekende referentiefoto’s van straatkunst.

## Van foto naar blok

1. De [federatieve Panoramax-index](https://api.panoramax.xyz/api) levert de openbare straatbeelden in de rechthoek rond Ede. De import controleert de status en licentie, verwijdert dubbele beeld-ID's en selecteert de cameraposities binnen de unie van de 17 [CBS-wijken van GM0228](https://api.pdok.nl/cbs/wijken-en-buurten-2025/ogc/v1/collections/wijken). Een volle pagina leidt tot opsplitsing van het zoekgebied. Het betreft een momentopname van de gekoppelde instanties. De selectie omvat ook afbeeldingen waarop geen woongevel te zien is.
2. De invoer is de standaardversie van de foto. Per 360°-beeld worden vier perspectieven van 90° uitgepakt rondom de horizon. [SegFormer B0 op ADE20K](https://huggingface.co/nvidia/segformer-b0-finetuned-ade-512-512) onderscheidt gebouwen van onder andere voertuigen, bomen en lucht. Alle vier de perspectieven samen leveren per kenmerk maximaal één stem per foto en bouwblok.
3. De projectie volgt per beeldkolom de eerste doorsnede met een BAG-contour. Niet-woonpanden houden zichtlijnen tegen. Het vloerental, een geschatte camerahoogte en de afstand begrenzen het verwachte geveloppervlak. Alleen BAG-woonpanden uit de huidige profielen komen in aanmerking voor aanpassing. Aaneengesloten panden moeten buurt, type en bouwperiode delen. Een losstaand pand vormt een eigen groep. GPS-fouten, onjuiste kijkrichtingen en schaduw kunnen de schatting verstoren.
4. De lokale classificatielaag van [de eerdere gevelproef](ai-gevelanalyse.md) onderscheidt wand, ramen en deuren binnen het zichtbare vlak. De gevelkleur volgt uit wandpixels na weglaten van randen, zeer donkere of overbelichte pixels en kleuruitbijters. [SigLIP 2](https://huggingface.co/google/siglip2-base-patch16-224) vergelijkt een zo veel mogelijk door de gevel gevulde uitsnede met omschrijvingen van baksteen, pleisterwerk, hout, plaatbekleding, beton en storende voorgrond. Alleen een duidelijke voorkeur telt. De materiaalkeuze is indicatief.
5. Raamritme komt uit paren openingen op vergelijkbare hoogte. Hun afstand, hoogte en aandeel in de gevelbreedte worden voor de perspectiefhoek gecorrigeerd. Alleen opnamen met bekende beeldhoek komen hiervoor in aanmerking. Bij de 1.946 foto's zonder bekende beeldhoek gebruiken we voor de andere kenmerken een benadering van 70° en eisen we een kijkrichting die hoogstens 24° afwijkt van de beweging in de reeks. Een zijwaarts gerichte camera kan hierdoor buiten de selectie vallen.
6. Minstens twee verschillende foto’s, minimaal drie meter uit elkaar, moeten overeenkomen. De grens per kenmerk is 60% van de bruikbare waarnemingen. De kleurafstand mag maximaal 40 eenheden in RGB bedragen. Voor het materiaal geldt een relatieve modelscore van minimaal 0,55, een verschil van minstens 0,17 met de tweede keuze en steun van minstens 45% van alle bruikbare beelden van het blok. Voor ramen gelden onder andere maximaal 30% verschil in ritme en 0,52 m verschil in hoogte. Het veld `eligible` telt de bruikbare beelden voor dat kenmerk. Het veld `agreement` meet het aandeel daarvan dat de schatting ondersteunt en is geen gekalibreerde kans op juistheid.
7. Het model mengt de waargenomen kleur met het bestaande of materiaalgebonden palet, past de afwerking aan en selecteert een passend verdiepingspatroon uit de bestaande atlas. Het basisprofiel blijft per onbevestigd kenmerk beschikbaar. Er worden geen exacte raamcoördinaten toegevoegd. De beganegrondindeling, ingangen, handmatig beoordeelde blokken en de bestaande voorrang van ingemeten wanddetails blijven behouden. De handmatige selectie van De Bossen blijft apart herkenbaar.

## Controle en bronvermelding

De 378 gelabelde voorbeelden uit het basisarchief van de [CMP Facade Database](https://cmp.felk.cvut.cz/~tylecr1/facade/) zijn gebruikt voor de lokale classificatielaag. De gepubliceerde, reeds getrainde CMP-variant leverde bij de eerste 32 geselecteerde beelduitsneden geen raamcomponenten op. De hertraining gebruikt de bestaande vaste beginwaarde 228 en dezelfde bevroren encoder als de eerdere proef. Op de aparte set van 228 afbeeldingen meten we 0,7203 precisie en 0,7769 recall voor raam- en zonweringspixels. Die toets geeft geen absolute nauwkeurigheid voor bouwblokken, materialen, raamafstanden of posities in Ede. Er zijn geen foto's van Ede gebruikt om de modellen te trainen.

- Panoramax, CC BY-SA 4.0 voor de foto's in deze inventarisatie. Per gebruikt beeld staan maker, datum, bronlink en licentie in het controlebestand. [Gebruiksvoorwaarden van de beeldlicentie](https://creativecommons.org/licenses/by-sa/4.0/deed.nl) en [Panoramax-metadata](https://docs.panoramax.fr/pictures-metadata/). De catalogus bevat verwijzingen en afgeleide kenmerken. De analyse gebruikt automatisch geselecteerde uitsneden.
- Radim Tyleček en Radim Šára, *Spatial Pattern Templates for Recognition of Objects with Regular Structure*, GCPR, 2013. CMP Facade Database, CC BY-SA.
- De lokale modelproef is bedoeld voor niet-commercieel onderzoek en evaluatie, conform [NVIDIA-licentie, onderdeel 3.3](https://github.com/NVlabs/SegFormer/blob/master/LICENSE). De gewichten maken geen deel uit van de distributie. De geografische gegevens en de geveltekeningen staan bij de [basisprofielen](woongevels.md).

## Reproduceren

Begin met de caches uit de [woningprofielbouw](woongevels.md). Gebruik Python 3.12 met `tools/requirements-ede-facade-ai.txt` en voer de opdrachten uit vanuit de projectmap. De opbouw verifieert de SHA-256 van de twee gedownloade modellen, de tokenizer en de twee CMP-archieven. Houd de lokale werkmap buiten de projectmap. Een volgende inventarisatie met `--refresh` kan andere beelden bevatten.

```sh
set -e
D="$HOME/.cache/ede-in-3d/woninggevels/panoramax"
mkdir -p "$D/ade" "$D/siglip"
for f in config.json model.safetensors
do
  curl -fLsS "https://huggingface.co/nvidia/segformer-b0-finetuned-ade-512-512/resolve/489d5cd81a0b59fab9b7ea758d3548ebe99677da/$f" -o "$D/ade/$f"
  curl -fLsS "https://huggingface.co/google/siglip2-base-patch16-224/resolve/75de2d55ec2d0b4efc50b3e9ad70dba96a7b2fa2/$f" -o "$D/siglip/$f"
done
curl -fLsS "https://huggingface.co/google/siglip2-base-patch16-224/resolve/75de2d55ec2d0b4efc50b3e9ad70dba96a7b2fa2/tokenizer.json" -o "$D/siglip/tokenizer.json"
for group in base extended
do
  curl -fLsS "https://cmp.felk.cvut.cz/~tylecr1/facade/CMP_facade_DB_$group.zip" -o "$D/$group.zip"
done
python tools/ede_facade_head.py "$D" "$D/base.zip"
python tools/check-ede-facade-model.py "$D" "$D/extended.zip"
python tools/fetch-ede-panoramax.py --refresh
python tools/ede_panoramax_seg.py
python tools/analyse-ede-panoramax.py
python tools/build-ede-panoramax.py
node tools/report-ede-housing.mjs
python -m unittest tests/test_ede_panoramax.py
node --test tests/ede-panoramax.test.cjs tests/ede-housing-profiles.test.cjs
```

De drie verwerkingsstappen kunnen hun cache hervatten. Bij een lopende download kunnen `ede_panoramax_seg.py --follow` en `analyse-ede-panoramax.py --watch` gelijktijdig worden gestart. Herhaal de opdrachten zonder deze opties na een onderbreking. Gebruik `build-ede-panoramax.py --preview` voor een tussenrapport buiten het project. De definitieve stap controleert de versie van de invoer, de relatie tussen foto, segmentatie en meting en het aantal perspectieven. Pas een volledige uitvoering mag de gevelprofielen vervangen. Bij andere CityJSON-bronbestanden is een nieuwe cache nodig. Een nieuwe inventarisatie met onbekende leveranciers of licenties vereist controle van de bronlijst in de import.
