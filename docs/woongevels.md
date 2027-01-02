# Woongevels voor de gemeente Ede

[Open de gevelcatalogus](../exports/ede-woongevels.html) en filter op wijk, buurt, woningtype of bouwperiode. Vier cijfers zoeken op oorspronkelijk bouwjaar. Een volledig BAG-pandnummer selecteert één pand. De kaart toont het herhaalbare ontwerp. De 3D-weergave past het aantal geveldelen en de plaats van de deuren aan de beschikbare muren aan. Een pand kan meer dan één woning bevatten.

De [automatische Panoramax-analyse](panoramax-gevels.md) verfijnt afzonderlijke blokken en panden. Kies **Bekijk AI-verfijningen** voor de vergelijking. De [fotoronde door Ede](../exports/ede-fotoronde.html) laat zien waar betere foto’s van woongevels en muurschilderingen welkom zijn.

## Welk profiel krijgt een pand?

De [BAG-woonselectie](../assets/ede-residential-units.SOURCES.md) bevat 37.452 panden in 17 wijken en 71 buurten. Het eerste gekoppelde woonobject bepaalt de CBS-buurt. De 1.289 aanwezige combinaties van buurt, type en periode delen 20 bestaande [getekende gevelpatronen](../assets/ede-facades.SOURCES.md#residential-façade-catalogue). Begane grond en verdieping kunnen verschillende patronen krijgen. De [ontwerpregels](../js/ede-housing-profiles.js) bepalen de kleur, kozijnen, raammaten en verdiepingshoogte. Die kenmerken zijn schattingen.

Gecontroleerde wanddetails, gemeenschappelijke muren en de bestaande deurregels blijven van kracht. Voor de overige gevels geldt de volgende volgorde. De aantallen geven het meest specifieke niveau voor de maat van het herhalende geveldeel aan.

| Niveau | Woonpanden | Selectie |
| --- | ---: | --- |
| Bouwblok | 25.981 | Aangrenzende woningen in dezelfde buurt van hetzelfde type en uit dezelfde periode delen een maat en kleurtint. |
| Buurt en bouwjaar | 4.345 | Minimaal vijf bruikbare maten van hetzelfde woningtype uit het exacte bouwjaar. |
| Buurt en periode | 6.309 | Minimaal vijf panden van het type in de betreffende periode. |
| Wijk en periode | 817 | Grotere referentiegroep bij een kleine buurtgroep. |

In totaal hebben 28.344 panden een passend jaarprofiel. Daarvan krijgen 23.999 de fijnere blokmaat. De 2.347 beschikbare profielen omvatten ook wijkprofielen voor terugval. De acht perioden zijn vóór 1920, 1920–1944, 1945–1964, 1965–1974, 1975–1989, 1990–2004, 2005–2014 en vanaf 2015. De periodegrenzen en de groepsgrootte zijn ontwerpkeuzes.

De vorm van de panden, OSM-gebouwtypen, het aantal woonobjecten en de inschatting van zelfstandige toegang bepalen het woningtype. Bij gestapelde woningen geldt vijf bouwlagen als grens voor hoogbouw. Voor grondgebonden woningen wijst een verbonden groep van drie of meer panden op een rij en een paar op twee-onder-een-kap. De koppeling vereist minimaal 2,8 m aangrenzende grens, met 8 cm tolerantie en hoogstens 1 m² overlap. Aanbouwen en verspringende gevels kunnen de classificatie beïnvloeden. De korte zijde van de georiënteerde omhullende rechthoek levert een schatting van het raamritme. Bij minder dan vijf bruikbare maten in een buurt- of wijkprofiel geldt de ontwerpmaat.

De BAG-weergave zoekt op pandnummer. Voor 36.651 OSM-gebouwen is een eenduidige koppeling beschikbaar. Samengevoegde OSM-gebouwen met meerdere pandprofielen behouden de bestaande terugval. Een geregistreerd profiel betekent niet dat het hele pand als 3D-tegel beschikbaar is, of dat iedere muur dit profiel gebruikt.

## Straatbeelden in De Bossen

Kies **Handmatig beoordeeld blok** of zoek op `0228100000002785`. In deze aaneengesloten rij van 18 woningen uit 2004 laten drie opnamen roodbruin metselwerk en lichte, verticaal verdeelde kozijnen zien. De [blokselectie](../js/ede-housing-blocks.js) koppelt die kenmerken aan bestaande tekeningen. Alleen de geregistreerde pandnummers met hetzelfde bouwjaar, type en buurt en een bijpassende blokmaat komen in aanmerking.

In een proef met 375 openbare straatbeelden bij verkeerslichten en de bestaande 190 basistegels vielen 12 wandsegmenten van negen panden geometrisch in het mogelijke beeldveld van twee opnamen. De controle gebruikt onder meer de kijkrichting, afstand van 3 tot 45 m, wandoriëntatie en minimaal 1,5 m tussen de standpunten. De negen overige woningen delen de stijl op grond van hun positie in de rij. Bomen, perspectief en schaduw verhinderen exacte metingen per raam. Dit is een lokale steekproef. Voor andere wijken is de fotodekking hiermee niet vastgesteld.

Bronbeelden van kOSMofant via Panoramax, 3 september 2025, [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/deed.nl) · [Opname 1](https://panoramax.openstreetmap.fr/images/db/23/26/02/5eb3-4b45-b8f0-69a734a1dab7.jpg) · [Opname 2](https://panoramax.openstreetmap.fr/images/5d/6d/49/31/d01c-41d6-abf4-8116a4304d41.jpg) · [Opname 3](https://panoramax.openstreetmap.fr/images/f8/98/ac/c2/2cab-4017-9a32-d43d84557818.jpg). De catalogus bevat links naar deze foto's. De handmatige proef gebruikte geen fotopixels in de 3D-weergave en omvatte geen modeltraining.

## Bronnen en herhaling

- [CBS Wijken en buurten 2025 via PDOK](https://api.pdok.nl/cbs/wijken-en-buurten-2025/ogc/v1/collections/buurten) voor GM0228 en [Kadaster BAG](https://api.pdok.nl/kadaster/bag/ogc/v2/collections/pand) voor oorspronkelijk bouwjaar en pandcontour.
- [3DBAG](https://docs.3dbag.nl/en/copyright/), 3D geoinformation research group, TU Delft en 3DGI, CC BY 4.0. De lokale CityJSON-selectie v20250903 leverde 36.428 panden. Voor 1.024 aanvullende panden is het BAG-pandnummer rechtstreeks gekoppeld via PDOK.
- [© OpenStreetMap-bijdragers, ODbL](https://www.openstreetmap.org/copyright) voor gebouwkenmerken en de koppeling met de bestaande kaart.

Gebruik de GIS-omgeving van het project met Python 3.12, shapely 2.2.0, pyproj 3.8.0 en numpy 2.6.0. De eerste regel is alleen nodig als de lokale 3DBAG-tegels ontbreken en gebruikt ook de afhankelijkheden van de ervenimport. De tweede leest de gemeentelijke grenzen en ontbrekende panden via PDOK. Later kan `--fetch` achterwege blijven. Voor een nieuwe CityJSON-versie is een verse `--work`-map nodig, omdat daar de afgeleide contouren worden bewaard.

```sh
python tools/fetch-ede-yards.py ~/.cache/ede-in-3d/erven-v1 --layers city
python tools/build-ede-housing-profiles.py --fetch
node tools/report-ede-housing.mjs
python -m unittest tests/test_ede_housing_profiles.py
node --test tests/ede-housing-profiles.test.cjs tests/ede-residential-facades.test.cjs
```

De [generator](../tools/build-ede-housing-profiles.py) schrijft `assets/ede-housing-profiles.json.gz`. Een profiel bevat gebiedscode, type, periode-index, geschatte deelbreedte in cm, groepsgrootte en eventueel bouwjaar. Een pand bevat BAG-nummer, OSM-nummer, jaar, profielindex, buurtcode en eventueel blokbreedte en kleurindex. Twee berekeningen met dezelfde bronbestanden leverden SHA-256 `bbbbd3c747e1918852e28cec0ace34d7ccd42d971cb5450944be961b721e331d` op. Voor het toevoegen van een beoordeeld bouwblok volstaan de selectie in `js/ede-housing-blocks.js`, de controles en de herbouw van de catalogus.
