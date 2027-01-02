# Fountains and water art in Ede

The local coordinates in [ede-fountain-sites.js](../../js/ede-fountain-sites.js) use metres east and south from the Oude Kerk. The meshes, effects and camera approaches are reconstructions. The locations and descriptions below do not establish that a given pump is currently in service.

## Operating times

- **Marktplein** uses the existing summer schedule. The municipality gives 09:00–21:00 on Tuesday through Friday and Sunday, with closures for the market on Monday and Saturday, certain holidays and other events. The game also checks frost, snow, heavy rain and its calendar of centre events. [Municipal statement quoted by EdeStad, 10 July 2026](https://www.edestad.nl/lokaal/recreatie/1293299/wanneer-spuiten-de-fonteintjes-op-het-marktplein-in-ede-)
- **The 13 locations added here** use an estimated daily 08:00–22:00 window. In Live and dated previews the model uses April through October. Undated presets use the selected season, with pumps off in winter. Frost, snow and ice suppress the effects. The [municipal winter maintenance notice from November 2021](https://112ede.nl/ede-maakt-fonteinen-winterklaar/) describes shutting down through November, a spring restart and possible closures due to harmful algae. Exact dates, daily hours, private park schedules and individual closures could not be verified. No sensor feed is used for pumps.
- **Nevelstenen** produces intermittent mist. The 21 seconds on and 9 seconds off are an animation choice. [Local description of intermittent mist](https://www.geocaching.com/geocache/GC4GJ0C_kunst-in-ede-nevelstenen)
- **Stuwen** respond to estimated or measured water levels independently of the clock. Only the two reaches at Frankeneng use live gauges. See [water levels](../../docs/simulation.md#frankeneng-water-levels) and [water works source and licensing](../../docs/map-and-assets.md#refresh-water-works).

## Artworks

| Map entry | Reference and model |
| --- | --- |
| Waterkunstwerk · Raadhuis | [Piet Slegers, Bezoek Ede](https://www.bezoek-ede.nl/locaties/3827732072/waterkunstwerk). Orange spray rail, steel deflector, mist and two flowing faces on the upper terrace. |
| Maanderwaterbed | [Marry Overtoom, Bezoek Ede](https://www.bezoek-ede.nl/locaties/372465151/matras-maanderwaterbed). Quilted granite and six nozzles. |
| Watergoot Museumplein | [Local construction report](https://xon.nu/nieuws/tweede-boombak-museumplein-ede-klaar/) and [municipal 2025 accounts](https://ede.jaarverslag-2025.nl/p35842/resultaten). Narrow running channel in the edge of a planter. |
| ENKA-fontein | [ENKA Historie](https://enkahistorie.nl/bank-en-fontein/) and [BOEi](https://www.boei.nl/projecten/enka-monumenten/). Four corner outlets and central jet share the existing EHBO site model in both graphics modes. |
| Nevelstenen | [Paul Poelmans, Atlas van Ede](https://www.atlasvanede.nl/mooi-ede/cultuur/onderweg/kunst-onderweg-tot-1995). Stone ring with drifting mist. |
| Day and Night | [Jaroslav Brož, Atlas van Ede](https://www.atlasvanede.nl/mooi-ede/cultuur/land-art/day-and-night). Two seated figures, a dove and four spouts oriented by the compass. |

## Other fountains

Site references are [© OpenStreetMap contributors, ODbL](https://www.openstreetmap.org/copyright). Coordinates and the additional Zonneoordlaan water outline were fitted using [PDOK aerial imagery, 2026 RGB HR](https://www.pdok.nl/ogc-webservices/-/article/pdok-luchtfoto-rgb-open-) from Beeldmateriaal Nederland, CC BY 4.0. No imagery is bundled.

| Location | OSM node | Modeled water |
| --- | --- | --- |
| Proosdijvijver | [280937462](https://www.openstreetmap.org/node/280937462) | water26 |
| Van Steenbergenvijver | [279928788](https://www.openstreetmap.org/node/279928788) | water172 |
| Zonneoordlaan | [9863074723](https://www.openstreetmap.org/node/9863074723) | zonneoord-pond |
| De Scheleberg, Lunteren | [11159328121](https://www.openstreetmap.org/node/11159328121) | north-water42 |
| Berkenrhode, Wekerom | [10119517095](https://www.openstreetmap.org/node/10119517095) and [10119517096](https://www.openstreetmap.org/node/10119517096) | north-water113 |
| Selterskampweg, Bennekom | [11221274309](https://www.openstreetmap.org/node/11221274309) | Small estimated basin |

The Proosdijvijver fountain was [reported broken in 2020](https://www.edestad.nl/lokaal/politiek/353365/fontein-in-proosdijvijver-niet-meer-repareerbaar). Replacement and current operation remain unconfirmed. Jet heights, basin dimensions, spray patterns and flow rates are estimates. At Day and Night, Zonneoordlaan and De Scheleberg the model estimates a flat water surface from the terrain when a measured pond level is unavailable.
