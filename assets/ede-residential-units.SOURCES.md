# Residential dwelling evidence

The November 2026 LV-BAG extract supplies the active verblijfsobject (VBO) identifiers, residential use, representative points, parent pand identifiers and surveyed pand footprints. A VBO can have several addresses and can belong to several pands. The bake reads the VBO records themselves and assigns each residential ID to at most one footprint. For a VBO linked to several pands, it requires the point to fall inside exactly one available parent. [Kadaster BAG Extract](https://www.kadaster.nl/zakelijk/producten/adressen-en-gebouwen/bag-extract) · [PDOK download](https://service.pdok.nl/kadaster/bag/atom/downloads/lvbag-extract-nl.zip)

The included snapshot is dated 8 November 2026. Its downloadable national ZIP has SHA-256 `e29494bacf101231f692c449583de1913985ccfb8f7fbc3106a206100600d30c`. Run `python tools/build-ede-residential-units.py lvbag-extract-nl.zip` with that local ZIP and the repository GIS environment to reproduce the asset offline. The PDOK download URL advances with each monthly delivery.

Each row in `ede-residential-units.json.gz` holds the pand ID, matching OSM building ID (or null), an optional exterior ring, residential VBO records, total linked active VBO count across uses, and a 0/1 estimate of eligibility for private ground-floor access. Each VBO record contains its identifier and scene X/Z. A fourth field, where present, contains the exterior ring of the dwelling’s ground parcel intersected with its pand. Coordinates are absolute integer decimetres in the Oude Kerk frame. Exterior rings are present when several residential pands share one OSM shell. The overlap test uses full polygons, including any holes, before quantizing the exterior ring.

Ground-floor eligibility uses one active residential-only VBO in a pand and checks the available OSM type and height. For multiple VBOs in one pand, it requires all-residential use, a single low-rise OSM house footprint and horizontally separated VBO points arranged in a plausible row. An explicit OSM terrace or semi-detached type supports this interpretation. Generic OSM houses also require a distinct cadastral ground parcel for each VBO. The parcel must contain the VBO point away from its boundary, cover a substantial part of the pand and continue outdoors. Together the parcels must cover at least 94% of the pand. The registered points represent units. Entrance and garden-door positions are inferred from the building and street geometry.


The offline parcel cache stores the clipped current land polygons around qualifying candidate pands. It includes cadastral identifiers and polygon rings in scene centimetres. The published BAG VBO positions and cadastral areas contain no observation of door positions. Run the builder with `--refresh-parcels` to replace the bundled cache with a fresh query. [Kadaster, BRK Kadastrale Kaart](https://api.pdok.nl/kadaster/brk-kadastrale-kaart/ogc/v1/collections/perceel) · [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) · [OpenStreetMap contributors, ODbL](https://www.openstreetmap.org/copyright)

## Local checks

| Building | Registration and ground evidence |
| --- | --- |
| Pieter van Varklaan, OSM w634989726 and w634989677 | Two adjoining semi-detached OSM house outlines share a 10.65 m wall. BAG pands 0228100000082367 and 0228100000082369 each contain one residential VBO. |
| Buurtweg, OSM w267693772 | One pand, 0228100000048184, contains VBOs 0228010000041467 and 0228010000058206. Their points lie 9.3 m apart on BRK ground parcels 79500366870000 and 79500366970000. |
| Houtkampweg, OSM w1567145781 | A single OSM outline covers BAG pands 0228100000018401 and 0228100000092309. The first has two active VBOs across uses and only one residential VBO. The second has one residential VBO. |
| Ede centre, OSM w1294739311 | Apartment pand 0228100000087698 has ten residential VBOs and one shared entrance group. |
