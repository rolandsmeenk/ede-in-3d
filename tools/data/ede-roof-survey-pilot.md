# Ede roof survey pilot

## Frankeneng frontage

The [Frankeneng review manifest](ede-roof-frankeneng.json) adds six surveyed
buildings on Frankeneng. The original Brocacef survey at number 18 is separate.
The new records use the 2025 PDOK imagery and cached 3DBAG LoD 2.2 roof planes.

| Frankeneng address | What the renderer uses |
| --- | --- |
| 15 | Dark grey finish on the two low hall roofs. The 25 cm image did not establish the surface material. |
| 20/20A | Pale corrugated sheet on the measured 15° bays, with observed rib direction and one fitted skylight. |
| 51A | Two long translucent rooflights and a charcoal roof with probable membrane. |
| 100 | Grey control roof. The 8 cm crop found no fitting in the sampled area and left the substrate unknown. |
| 110A–C | Two solar banks on the light north roof tier. |
| 114 | Three translucent rooflights. The imagery is offset by about 2 m, so the 3DBAG crowns locate the outlines. |

The stream matches the exact BAG IDs and fits each fitting to the loaded roof
triangles. Outlines that cross a step or leave the roof are skipped. The simple
footprint path carries the tints and seven fittings on compatible flat roofs.
The bay shape and skylight at 20/20A depend on LoD 2.2. Adjacent roof features
and fittings with uncertain placement stay out of the rendering.

The fit check used the six cached LoD 2.2 items and the matching local
footprints. It accepted eight placements on measured faces and seven on the
flat fallback. The full city, village and Frankeneng rerun reused 59 images
from the local cache.

## Surrounding villages

The [village review manifest](ede-roof-villages.json) records the first passes,
detail decisions and measured 3DBAG matches. Shared profiles apply to the
reviewed rows. They keep each building's aerial colour where available and
leave individual roof windows and panels out of the reuse rules.

| Village or hamlet | Road | Result |
| --- | --- | --- |
| Bennekom | Spinakker | Warm brown tile, about 30° |
| Lunteren | Bisschopweg | Warm reddish-brown tile, about 30°. This is a separate row from the original Dorpsstraat pilot. |
| Ederveen | Goudenregenstraat | Charcoal tile, about 52° |
| De Klomp | Veenendaalseweg | Warm tile on one semidetached pair, about 43°. The separate Jufferswijk control remained unclear in shadow. |
| Harskamp | Harskamper Engweg | Charcoal tile, about 35° |
| Otterlo | H.P. Prangsmalaan | Grey tile, about 52° |
| Wekerom | De Riemt | Grey tiles on the measured pitched faces. The slope does not fit a full-width gable at the measured height, so no simple gable layout is inferred. |
| De Valk | Hoge Valkseweg | First pass shows mixed roof layouts. |
| Deelen | Brinkhorsterweg | First pass shows varied detached roofs with tree cover. |

Two models use individual finishes. Kulturhus Wekerom at Dorpsplein keeps its
stepped roof and uses distinct greys on the hall and lower surfaces. Maalderij
De Klomp on Stationsweg uses blue-grey corrugated sheet on its two shallow
slopes, with the rib direction taken from the image. One solar segment fits
the measured plane. The rooflight image crosses the modeled ridge and its
placement is recorded as unknown.

The full-map selector finds 48 village profile candidates, including 42 eligible
simple gable footprints. The six gable layout holdouts differ from their
measured pitch by at most 0.1°. A separate Wekerom holdout passes the finish
selector on its measured shell. The combined city and village rerun used
all 48 cached photos.

## Residential district expansion

The first pass now includes the eight main residential districts. It uses
[PDOK 2025 RGB imagery](https://www.pdok.nl/-/luchtfoto-2025-nu-beschikbaar-bij-pdok)
at 25 cm, with small 8 cm crops when the surface or fittings needed a closer look.
The [review manifest](ede-roof-expansion.json) records the roads, crop bounds,
detail decisions and individual roof planes.

| District | Road to visit | Initial result |
| --- | --- | --- |
| Ede-Oost | Arnhemseweg | Mixed roof layouts and finishes |
| Veluwse Poort | Spinnerij and Oversteek, Enka | Charcoal tile gables, about 42° |
| Ede-West | Kolkakkerweg | Mixed tile colours and rear additions |
| Ede-Veldhuizen | Vanenburg | Flat grey apartment roofs with probable gravel ballast |
| Kernhem | Houtrakbos and Cannenburgerbos | Warm tile gables, about 37° |
| Ede-Zuid | Prins Bernhardlaan | Shallow opposing planes, about 5° to 10°. Finish unclear |
| Maandereng | Judith Leysterstraat | Grey tile gables, about 47° |
| Rietkampen | Trumandreef | Grey tile gables, about 52° |

Nearby houses qualify only if they belong to the reviewed row and match its
shape. LoD 2.2 keeps its measured geometry. Where the simple fallback lacks a
roof height, a compatible four-corner footprint can use the row's measured
ridge axis and median pitch. A profile tint supplies colour when a per-building
sample is unavailable. Fittings and distinctive finishes remain individual.

The ENKA Westhal on Akulaan keeps its measured sawtooth planes and fits three
representative solar strips where the 8 cm image and 3DBAG faces agree. Edge
registration differs by about 1–2 m around some seams, so those segments are
partial. Waterzoom on Bemmelsewaard has a lower grey-green roof tier and a
dark upper tier with probable membrane. Its tier geometry comes from the
existing BAG footprint and imagery fit.

Run the pilot and then `node tools/validate-ede-roof-profiles.mjs` to check row
eligibility and held-out LoD 2.2 pitches. Candidate counts describe the local
map footprints. Runtime eligibility also depends on the loaded geometry or
fallback ridge alignment.

## Original pilot

The offline-first pilot checks BAG 0228100000047411 at Dorpsstraat 115A, about 31 m
from the Wilbrinkstraat entrance, and no-feature control 0228100000022501 at
Dorpsstraat 86D. Both Lunteren roofs are nearest to Dorpsstraat. The flat target is
Brocacef DC at Frankeneng 18 (BAG 0228100000086666), reached from Frankeneng. The warehouse building has a PDOK BAG
footprint but no current 3DBAG item (lookup returned 404), so its roof has no 3DBAG
plane indices. Wilbrinkstraat roof indices refer to faces in the local 3DBAG LoD 2.2
survey module; face_index is the index in the full face array.

## Run

Fetch only the 25 cm first pass, then inspect the cached JPEGs:

~~~sh
python3 tools/run-ede-roof-survey.py --first-pass-only
~~~

The full run fetches the selected 8 cm crops, writes compact renderer data, and
reuses both images and sidecars on subsequent runs:

~~~sh
python3 tools/run-ede-roof-survey.py
~~~

The default is to reuse each cached crop if its JPEG and metadata sidecar exist.
To refresh an individual crop, call tools/fetch-ede-aerial.py with the same
scene-bounds, layer, and pixel-size arguments plus force.

The full run also rebuilds assets/ede-roof-profiles-v1.json from the surveyed
records. The normal 3DBAG loader applies a profile only to compatible residential
roof planes in its Lunteren scope, excludes survey-source buildings, and leaves
the current geometry and per-building sampled tint in place. Profile matches are
visible in the loader's roofProfileBuildings and roofProfileTriangles counters.
Run the leave-one-roof-out selector check and inspect how many matching row planes
could use the profile with:

~~~sh
node tools/validate-ede-roof-profiles.mjs
~~~

## Evidence and decisions

The first pass uses PDOK's 2025 25 cm layer, 2025_ortho25. Detail uses the 2025
high-resolution layer, 2025_orthoHR, at 8 cm. Each crop is aligned to local scene
metres and records its scene bounds, WGS84 bounds, source layer, output dimensions,
and requested and actual ground sampling distance. The WMS request uses EPSG:4326
with latitude-longitude axis order.

The Lunteren target's high-resolution crop resolves an orange-red tile surface and
a likely solar array. The array centre is fitted to its 3DBAG roof plane. The nearby
control had no flagged feature at 25 cm; its 12 m high-resolution crop contains dark
rectangles that remain unknown. A clear solar array in the same image belongs to
adjacent BAG 0228100000041696, outside the control footprint, and is not assigned
to it. The Brocacef first pass shows a light-grey warehouse roof and several
photovoltaic banks. The 8 cm crop checks the module grid and a representative roof
seam. Array outlines are approximate 25 cm placements; the detail crop verifies
one array edge. The surface remains unknown between membrane and smooth coated
metal, with no confirmed corrugation. Older Johannus crops remain in the cache but
are not referenced by this pilot.

Ridge candidates are shared high edges between opposing pitched 3DBAG planes.
Three dark-tile ridges visible in the control crop were reviewed. Their cap finish
is too shadowed to transfer. The target has a narrow terracotta cap strip at its
short main ridge; the finish is reused only on that target's connected ridge/hip
lines and marked estimated where the strip blends into the roof. No ridge finish
is inferred for other roofs in the row.

Every plane records a material family and a concrete type when imagery supports
one. Supported types are clay tile, concrete tile, smooth metal, corrugated sheet,
membrane, gravel, vegetation, and unknown. Ambiguous material is explicitly
unknown; corrugation is only recorded with tint and rib direction when confirmed.
Large surface zones and painted markings use optional plane-attached outlines.
This pilot has no confirmed zone or marking; a paved terrace remains a surface zone.
Lukkien's helipad is a future marking sample, not a surveyed pilot roof.

The pilot is limited to surface finishes, roof windows, solar panels, surface
zones, markings, and ridge caps. Rooftop furniture and people are excluded from
annotations, JSON, and rendering. A flat roof with no visible feature has empty
feature, zone, and marking arrays. Imagery source files remain in
assets/ede-roof-survey/cache/; survey data is in
assets/ede-roof-survey/roof-survey-v1.json.

## Shared surface profiles

The two pitched Lunteren samples support a hipped tile-course profile. The shared
profile requires a residential building kind and a matching hipped roof shape;
the normal BAG loader derives that shape from the loaded 3DBAG roof-plane
directions, using the OSM shape tag only as a fallback.
Its shader follows each target 3DBAG plane's downhill direction and preserves the
target's own sampled or 3DBAG tint. Three other roofs in the Wilbrinkstraat custom
roofscape were checked as transfer candidates; compatible candidates remain on
that custom path, so the normal BAG loader skips them to prevent double rendering.
The same profile selector serves compatible unprocessed 3DBAG roofs and the
simple OSM fallback when the building kind, location, height, and roof shape match.
There are no unprocessed local map footprints inside this row's profile scope;
the measured row fallback is the two custom unsurveyed roofs above (10 planes).
Individual solar panels, windows, markings, zones, and ridge strips stay attached
to roof-specific evidence. The same profile is applied to
the two compatible unsurveyed hipped shells in the existing custom roofscape:
four planes on BAG 0228100000007283 and six on BAG 0228100000048700. The BAG
loader excludes those replacements to avoid drawing them twice.

The warehouse does not train a flat-roof profile: its material remains unknown,
so the current roof treatment stays in place. No membrane, gravel, or corrugated
profile is inferred from this pilot. The normal 3DBAG stream styles compatible
roof planes; when that stream is absent, compatible mapped OSM fallback roofs use
the same profile and shader. This is conditional coverage, not a one-to-one fallback
for every LoD 2.2 building. The shared shader fades course relief below pixel scale
to prevent distant aliasing.

Imagery: [PDOK RGB WMS](https://service.pdok.nl/hwh/luchtfotorgb/wms/v1_0),
Beeldmateriaal Nederland, CC BY 4.0. Geometry: [3DBAG](https://docs.3dbag.nl/en/copyright/),
CC BY 4.0.
