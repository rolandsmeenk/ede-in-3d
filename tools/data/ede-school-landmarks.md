# Five school exteriors

The scene geometry comes from classified LoD 2.2 wall and roof surfaces. The offline bake uses the pinned RDNAPTRANS2018 transformation and the Oude Kerk affine. All heights are relative to the scene origin of 22.54 m NAP. The site records list the surveyed building IDs and the matching OpenStreetMap footprints. The approach points are on the visible entrance forecourts. [BAG address search](https://www.pdok.nl/introductie/-/article/basisregistratie-adressen-en-gebouwen-ba-1) · [PDOK orthophotos](https://www.pdok.nl/introductie/-/article/pdok-luchtfoto-s)

| Site | Survey | Exterior references |
| --- | --- | --- |
| Dulon College, Reehorsterweg 80 | Kadaster 2025 tile, BAG `0228100000043976`, OSM `r18708079` with overlapping part `w1220023433` | Renovated comb outline, bronze ribbed cladding, glazed entrance/storefronts and connecting corridors. Six photovoltaic fields are fitted to the photographed panel regions and clipped to surveyed roof planes. [Cepezed](https://www.cepezed.nl/projecten/dulon-college/) · [College](https://www.duloncollege.nl/hoofdlocatie-dulon-college) |
| De Ontdekking, Sterkerij 14 | 3DBAG `0228100000062511`, OSM `w271473671` | Eighteen-cell concrete cassettes with blind centre rows, blue glazed brick in running bond at the ends, glass-block panels on the recessed top storey, and two retained elevated bridges. The lower portals are photo-fitted to restore the open space underneath the surveyed bridges. [Rijksmonument 527070](https://monumentenregister.cultureelerfgoed.nl/monumenten/527070) · [BOEi](https://www.boei.nl/projecten/enka-kantinegebouw-ede/) · [School](https://www.ontdekking.cnsede.nl/contact/) |
| Het Streek Lyceum, Bovenbuurtweg 1 | Kadaster 2025 tile, BAG `0228100000086951`, OSM `w1195880088` | Completed 2024 building with deep brick piers, regular tall windows and a champagne-framed glazed Technasium at the forecourt. [Ector Hoogstad](https://www.ectorhoogstad.com/en/project/het-streek-lyceum-ede) · [Bouwbedrijf Kreeft](https://bouwbedrijfkreeft.nl/projecten/csg-het-streek-ede/) |
| Het Streek College, Zandlaan 25 | 3DBAG `0228100000073498` and detached sports hall `0228100000073499`, OSM `w271376071` and `w271467893` | Dark masonry base, ribbon glazing, folded lime-green upper panels and multicolored main entrance. [Kleissen](https://www.kleissen.nl/projecten/nieuwbouw-csg-het-streek/) · [School guide](https://www.hetstreek.nl/wp-content/uploads/250579-het-streek-college-pro-schoolgids-2025-2026-A4.pdf) · [Atlas van Ede façade photos](https://www.atlasvanede.nl/toen-en-nu/dienstverlening-1/onderwijs/streeklyceum/locatie-zandlaan) |
| Aeres MBO and Al Amana College, Bovenbuurtweg 27 | 3DBAG `0228100000000828`, OSM `w271377178` | The two schools share the existing building. The photograph-led model includes the pale spandrels, buff brick piers and the current Al Amana entrance sign beneath the roof tower. [Gemeente Ede](https://www.ede.nl/in-de-gemeente-ede/ede-in-ontwikkeling/al-amana-college) · [Al Amana exterior](https://ede.alamanacollege.nl/onze-school/onze-school-in-beeld/) · [Aeres MBO](https://www.aeresmbo.nl/locaties/ede) |

Kadaster’s 2025 tile uses 2025 AHN6 at the Dulon and Lyceum locations. It captures Dulon after renovation and contains the 2024 Lyceum, whose ID has no 3DBAG CityJSON feature. Façade fittings are model geometry and procedural lettering, traced from published views. The reference photographs are used for measurement and are outside the runtime assets. [Kadaster 2025 release](https://www.pdok.nl/-/mijlpaal-3d-basisvoorziening-publiceert-gebouwen-en-terreinen-met-hoogtesituatie-2025) · [CityJSON tile selection](https://api.pdok.nl/kadaster/3d-basisvoorziening/ogc/v1/collections/basisbestand_gebouwen?f=html)

Survey data adapted into the simulation frame. © 3DBAG by tudelft3d and 3DGI. 3D Basisvoorziening by Kadaster, via PDOK. © OpenStreetMap contributors for the mapped footprints. [3DBAG attribution](https://docs.3dbag.nl/en/overview/copyright/) · [Kadaster 3D Basisvoorziening](https://www.pdok.nl/introductie/-/article/3d-basisvoorziening-1) · [OpenStreetMap attribution](https://www.openstreetmap.org/copyright)

## Refresh the school surveys

Start from the reviewed [school survey](../../js/ede-school-survey.js). The importer uses its face order to keep entrances, signs and glazing on the same walls. Use a fresh cache for each release because `--fetch` only downloads missing files. For a new PDOK year, update the tile URL in [the importer](../build-ede-school-survey.py) first.

```sh
cache=$(mktemp -d)
uv run --with pyproj==3.8.0 python -B tools/build-ede-school-survey.py "$cache" --fetch --check
```

The importer compares wall and roof polygons at the scene’s centimetre precision. It ignores vertex and face numbering, ring starting points and hole order. If the check passes, the current models already match the download.

If geometry, winding, surface type, footprint or ground height changes, both the normal import and `--check` stop before writing the project file. Generate a separate candidate for review using the same cache.

```sh
uv run --with pyproj==3.8.0 python -B tools/build-ede-school-survey.py "$cache" --review
diff -u js/ede-school-survey.js "$cache/ede-school-survey.candidate.js"
```

Changed buildings in the candidate use the incoming face order. Check **all** their face indices in [the façade code](../../js/ede-school-landmarks.js), including indices for unchanged walls. Review the site heights and approaches, then adopt the candidate together with any fitting changes. Rerun `--check` against the same cache and `python3 -B tests/test_ede_school_survey.py`.
