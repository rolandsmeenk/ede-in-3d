# Ede carriageway fitting

The [PDOK aerial lane pass](ede-lane-ai.md) follows the BGT profiles. Use `--before-ai` in the alignment audit to isolate its contribution. The [lane review](ede-lane-ai.review.json) includes a score and decision for each of the 516 original targets.

The 2026-11-19 1GIS marking snapshot, 2026-11-18 BGT road surfaces and selected 2026 PDOK aerial traces feed an offline RD New bake. OSM supplies the direction, junctions, turn restrictions and lane access. NWB and WEGGEG corroborate motorway sections, counts and offsets. The existing NAP road and deck profiles still provide height, and the 12 m AHN grid still provides background terrain.

The compact asset stores each polyline against its original logical edge or junction station, with cumulative physical distance and local width. Traffic, generated paint, bus positioning and parking approaches sample the same geometry. Posted limits, crossings, signs, stop lines and other station-indexed references use their original keys and stations. The renderer retains the original surveyed 1GIS paint.

## Lane overlay recheck on the expanded map

The expanded graph has 19,089 directed edges. The offline asset contains 5,547 fitted lanes on 4,719 edges and 4,696 fitted junction paths. The current graph keeps 4,542 of those junction paths and replaces 154 where the lane assignments or endpoints have changed. The offline check rejected no records. Amber indicates mapped geometry, which has no offline vehicle clearance guarantee.

The live graph can differ because scene obstacles remove streets and change junction insets. Binding checks the original connector stations, isolates invalid records and rejoins affected turns using the active lane endpoints. In a WebGPU run with fast graphics, 5,478 fitted lanes on 4,650 edges and 4,481 fitted junction paths bound to the 18,665-edge live graph. All 28,088 lane connections met their endpoints within 8 cm.

### Weerdesteinflat, Merlijnflat and motorway connections

The 2026 PDOK orthophoto at junction 12 shows separate left, through and right arrows on the northbound Proosdijerveldweg and westbound Molenstraat. The stop bars span about 10 m each. The 3.5 m BGT width samples covered only part of each approach. The left and through paths stay separate across the median until the second junction node. The ten connections on these approaches and their median links stayed on BGT motor pavement at 101 points per curve in the live check.

On Keesomstraat at the Merlijnflat, the northbound approach follows the median and curb to the surveyed Galvanistraat stop bar. Southbound, the two through lanes retain their order as the turn lanes open. The reviewed cross sections supersede two automatically generated profiles. The regression test checks the lateral step at five short joins in both directions.

At 11 A30 and eight A12 entries a single ramp supplies an extra right-hand lane. Nine previously targeted a through lane. The test checks the lane assignments with and without the fitted asset. At Ede-West the ramp follows the solid edge lines into the rightmost lane. At Maanderbroek the second westbound exit lane opens on the left of the existing exit lane. Both follow the 1GIS divider into the bend with no leftward reversal.

### All motorway entrances and exits

The expanded graph has 20 ramp entries, 20 ramp exits and two direct A12–A30 connections. The latter count as one additional entry and one additional exit. Each through lane keeps its index. The outer lanes continue in order onto a right exit or from a ramp into the added lanes. The first ramp section departs along the tangent of the actual exit lane. Using the shared node at the carriageway axis previously pulled the lane left at both Ede-West and Ede-Noord.

The WebGPU check followed 45 lane paths across the 42 connections. All 4,545 sampled centres on the connectors and adjoining ramp sections were on BGT motor pavement. The largest leftward excursion from an exit tangent was below 1 mm. The graph exposed 35 connections to ambient cars. The check sampled the geometry of the other seven as well. On the ramps themselves, 16 short transitions now open or close along the wider section. All 1,761 sampled centres on those sections were on BGT motor pavement. Three signed merges already had long setbacks.

### Lagewoud

From the northern bend to Ermerzand the two directions follow parallel lines across the side streets. Across 24 directed edges and 22 joins the maximum deviation from those lines was below 1 mm. This measures straightness in the simulation. The reference line comes from the aerial image and the surrounding BGT road edges.

### Rijksweg turn lanes

On the N224, the road axis changes when a turn lane opens or a median starts. Straight movements match through lanes in travel order, including short links between two stop lines. On approaches with a changing lane count, the turn path starts on the adjoining through lane and opens over up to 36 m. Both paths reserve the shared space until they separate. West of Meikade the left pocket opens beyond the raised median.

The live check covered 19 splits and five merges. Across their 45 lane connections the largest lateral displacement from the incoming tangent was 1.63 cm. All 6,207 lane-centre samples taken at intervals of at most 1 m along the wider sections were on BGT motor pavement. Another 16 joins at dividers and along the Meikade approach had less than 3 cm of lateral displacement. The regression checks in `tests/ede-fitted-lanes.test.cjs` exercise both the full and compact geometry.

### BGT cross sections and bends

Run `node tools/build-ede-lane-fallbacks.mjs` after rebuilding the road graph or pavement packs. It writes `assets/ede-lane-fallbacks.json.gz`. The loader requests it alongside the main asset when lane fitting is enabled. The first pass checks both directions together against the five local BGT packs. It skips marked ways, bridges, tunnels, roundabouts, competing carriageways and roads with pinned connections. It requires improved lateral clearance, ordered opposing paths and motor pavement at every sampled centre. After interpolation it builds the graph again and rejects corrections introducing a sharp kink at a neighbouring join.

The first pass covers 2,326 directed sections across 518 distinct street names and unnamed roads. All 229,866 centre samples at intervals of at most 1 m were on motor pavement. The overlay had 1,106 flagged sections beside motor pavement without the asset and 938 after this pass.

The second pass in `tools/ede-lane-repairs.mjs` measures narrow streets at 2 m intervals and checks both directions at 1 m intervals. It preserves surveyed joins and tries the original junction insets and headings when extending to a merged node would introduce a kink. It rejects new centre misses at the sampled stations, opposing paths closer than 1.82 m and persistent off-road runs. Short interruptions such as cycle crossings are allowed. Of 184,805 samples on the 1,304 adjusted directions, 183,480 were on motor pavement. This includes both directions and lanes outside the traffic overlay.

For comparison use `--without-fallbacks` to skip all generated passes, `--before-repairs` for the first pass only or `--before-profiles` for the first two. Use `--report lane-review.json` for the individual flags, including road keys, sample counts and surface evidence.

### Local BGT profiles

The third pass in [ede-lane-profiles.mjs](../ede-lane-profiles.mjs) follows the bends of eligible streets across all five pavement packs. It uses the [Zwolle cross-section approach](https://fietsendoorzwolle.nl/src/life.js) with exact BGT intersections. Each station is at most 3 m from the next. Left and right probes stop at the edge of the continuous motor surface in 25 cm steps up to 5 m. The 40th percentile on each side over up to seven stations limits the influence of side streets. At short flares the estimator needs reliable cuts on both sides. A gap in motor pavement provides no width measurement.

The bake checked 5,566 additional directions and accepted 1,893 lane paths on 1,812 directions across 571 street names plus unnamed roads. It preserves primary fits, reviewed sections, the two earlier passes, dedicated cycle lanes, structures and surveyed markings. The compact profiles store lateral shifts in centimetres. The loader applies a pair only when both baseline geometries still match their anchors. A cubic spline fades the displacement at each end and retains the original connector tangents. The traffic and paint systems use the same path.

![BGT comparison on Van Hardevelderf, Lorentzstraat and Meentweg](ede-lane-profiles.png)

The [municipal regression test](../../tests/ede-lane-profiles.test.cjs) samples the adjusted lanes at intervals of at most 1 m. Centre misses fell from 26,303 to 8,212 out of 222,493 samples. No previously supported centre was lost at these stations. Side misses at ±0.8 m fell from 105,365 to 36,532 out of 444,986 probes. These tests cover points along the path. Long vehicles can still overhang the pavement on turns.

| Audit scope | Centre samples beside motor pavement before → after | Flagged sections before → after | Sections without nearby motor pavement |
| --- | ---: | ---: | ---: |
| Traffic overlay | 10,358 → 6,684 | 280 → 235 | 287 → 287 |
| All lanes | 14,167 → 9,577 | 369 → 310 | 506 → 506 |

The lateral search rotates with the lane tangent, so individual samples can change category. Including the samples without nearby pavement, all-lane misses fell from 24,383 to 19,822 out of 442,982. The offline comparison uses the same graph with `--before-profiles` and `--before-ai` to isolate the third pass. The live checks below predate that pass.

The 129 reviewed sections in `js/ede-lane-sections.js` include turn pockets, asymmetric roads and parking strips. The guides at Lagewoud and Ermerzand route turns through the entrance between two junctions collapsed into one graph node. At tight bends, extra room on either side keeps the inside lane from curling backwards. Traffic and generated road paint share the geometry. Multiple turn lanes can share space before a pocket opens.

In the live run, samples outside BGT motor pavement dropped from 764 to 58 of 22,280 after the loader fix and subsequent road adjustments. The baseline already includes the loader fix. The comparison covers ambient, van and refuse lanes on Lagewoud, Doctor W. Dreeslaan, Jan Th. Tooroplaan, Van der Hagenstraat, Dick Ketstraat, Apolstraat, Rembrandtlaan, Veenderweg, Raadhuisstraat and Molenstraat. All 975 Lagewoud samples were on motor pavement. A cycle path crossing can interrupt the motor surface. A centre inside the road polygon alone does not establish exact alignment with the paint.

![Before and after lane paths on Rembrandtlaan, the Frans Halslaan roundabout, the A30 and the A12](ede-lane-alignment.png)

The following earlier comparison predates the aerial and ramp changes. It uses the debug mesh viewed from above, with BGT pavement and 1GIS stripe positions. Dash spacing is illustrative. Run `node tools/audit-ede-lane-alignment.mjs --debug-only` for the lanes included in the overlay. A section is flagged if at least three samples and at least half the comparable samples meet the condition.

| Overlay check | Flagged before | Flagged after | Affected samples after |
| --- | ---: | ---: | ---: |
| Opposing lane centres less than 1 m apart | 35 | 0 | 15 / 31,920 |
| A30 lane centre within 0.6 m of a longitudinal stripe | 49 | 0 | 5 / 7,675 |
| A12 lane centre within 0.6 m of a longitudinal stripe | 31 | 0 | 23 / 13,224 |
| Other striped roads, including ramps | 2 | 0 | 34 / 857 |
| Circulating roundabout paths beside motor pavement | 13 | 0 | 0 / 2,178 |
| Other ground-level lane centres beside motor pavement | 2,716 | 236 | 6,727 / 342,031 |
| No mapped motor pavement detected within 6 m laterally | 349 | 287 | 5,407 / 349,616 |

The stripe check compares same-way, same-level dashed and block markings. The opposing check samples five stations per pair. The pavement check samples lane centres at intervals of up to 4 m, or 1 m on circulating lanes and their connecting turns. It excludes bridges and tunnels. The offline vehicle footprint check remains separate. The subsequent ramp check cleared the three unused A12 lanes on ways w659395223 and w712374669. After the changes both the overlay and all-lane runs flag zero sections for longitudinal stripes. In the overlay, 0 of 7,674 A30 samples and 16 of 13,466 A12 samples were within 0.6 m of a stripe.

### Remaining overlay flags

With the Rijksweg changes, the second pass clears 657 of the 938 sections beside motor pavement. Local profiles clear another 45. The same 287 sections still lack nearby BGT motor pavement. Seven are flagged in both categories, leaving 516 distinct sections out of 1,218.

For a surface label at least 80% of a section’s failing samples must have the same evidence. Of the 287 sections without nearby motor pavement, 173 follow an uncovered OSM strip on the same road, 26 follow BGT entrances, 31 footpaths, 23 cycle paths, four parking areas and one a pedestrian area. Another 26 have mixed evidence and three are unverified. The OSM check uses the game’s road width and covered-segment mask. Neither a fallback strip nor an entrance counts as BGT motor pavement. Three reviewed directions on Seringstraat and the gravel access off Mosselseweg now follow their entrances. Long sections of Laarweg, Maanderdijk and Dijkgraaf still have narrow or conflicting surfaces.

## Original town survey and fallback

The following measurements and in-game captures describe the earlier 9,203-edge map.

| Check | Result |
| --- | --- |
| Published RDinfo geographic and RD values, 34 controls including the map edges | 16.3 mm mean, 31.4 mm maximum |
| Independent ETRS89 control | 0.13 mm |
| Export rounding on the controls | 0.37 mm mean, 0.69 mm maximum |
| Existing 1GIS paint export versus the pinned transform | 21.2 mm mean, 31.9 mm maximum over 16,786 vertices |
| Maanderbroek upper A30 divider, 59 comparable longitudinal samples | 0.232 m median, 1.715 m maximum lateral source disagreement |
| Maanderbroek eastbound A12 blocks, 39 comparable samples | 0.703 m median, 1.087 m maximum lateral source disagreement |

The last two rows compare georeferenced independent source features. The aerial pixels are georeferenced in RD from the raster transform. Manual tracing and which part of a marking is visible contribute to the feature comparisons. [Projection, controls and attribution](ede-gis-v1.md) · [Aerial pixels, review decisions and attribution](ede-lane-aerial-traces.json)

| Fitting outcome | Directed edges |
| --- | ---: |
| 1GIS markings | 292 |
| 1GIS and reviewed aerial trace | 2 |
| BGT motor pavement | 2,179 |
| BGT and reviewed aerial trace | 1 |
| Original geometry already aligned | 92 |
| Original geometry retained pending evidence or clearance | 6,637 |
| Total | 9,203 |

Published NWB/WEGGEG corroborates 238 accepted motorway edges. The asset is 957,297 compressed bytes and contains 2,818 lanes and 2,270 validated connectors. A second offline bake reproduced both the asset and review byte for byte. The largest accepted lateral change is 6.154 m. The common fallback reasons are intermittent or ambiguous cross-sections (4,234), and a swept footprint extending beyond the usable pavement (2,132). An additional 5,161 junction-pair checks required the original join or an earlier return to the original lane centre.

The offline footprint audit covers 4,698 edges with usable matching evidence. Of these, 2,447 original swept envelopes extended outside the mapped usable pavement, including mapped islands, cycle space and protected polygons. The updated network retains 2,079 such results, all on the original geometry. Every shipped fitted lane and connector cleared the offline footprint checks after millimetre rounding. The outside-envelope metric includes incomplete and conflicting pavement geometry. A physical curb needs corroboration from imagery or surveyed pavement. [Per-edge review and source IDs](ede-fitted-lanes.review.json.gz)

The existing traffic pool previously dropped directed motorway through routes from its town-loop selection. Cars and vans can now use legal lane transitions to a motorway clip endpoint or an existing town connection. This applies to 181 A12/A30 mainline edges and 233 motorway-link edges accessible to cars. The OSM directed edge roster remains at 9,203 and the browser still binds all 304 GTFS route slices. A12 east, A12 west and A30 north have existing graph ends near the map margin. An actor retires after passing the end of its lane. The west A12 end is about 500 m inside the rectangular map bounds, so its last modeled segment can end visibly when the camera is nearby.

## In-game route checks

| Site | Captured result |
| --- | --- |
| Maanderbroek | Paired actual tracks on the fitted upper A30 and ramp. All 100 fitted-run poses cleared same-level pavement. The A30 grade profile was available for all 44 on-edge height samples. The accepted eastbound A12 lane is plotted. Its actor track was captured in the baseline. |
| A12 exit 24 | Paired actual tracks on fitted ramp w469675212 and original eastbound mainline w723962252. All 100 fitted-run poses cleared the mapped motor surface. The accepted westbound mainline fit is shown in the overlay. |
| Akulaan | Paired tracks in the fitted turn pocket on w1156964960. The paired start positions moved about 1.5 m toward the mapped lane centre. All 50 fitted-run poses cleared the pavement and the bus-only lane retained its permission. |
| Nachtegaallaan | Paired tracks on the unmarked residential carriageway. All 50 fitted-run poses fit inside the mapped pavement alongside the separately mapped parking area. |
| Frans Halslaan | Paired tracks in the fitted direction on the upper bridge deck, w840619077. All 50 fitted-run poses cleared the same-level pavement and matched the fitted deck profile. |
| Albertstunnel | Paired tracks on the retained lower road. All 50 fitted-run poses lack enough level −1 BGT motor pavement for a lateral clearance verdict. |
| Kolkakkerweg | The original westbound path overlapped the north sidewalk near X −890 to −903, Z 860–862. Preserving the shallow mapped bend allowed a 95.5 m westbound fit. The rounded fit cleared the full swept-envelope check. All 66 in-game sedan footprints sampled in the reported stretch stayed inside the same-level BGT motor pavement. The short approach to the next west junction uses fallback geometry. |

Across the fitted build's 400 captured sedan poses, 350 cleared same-level motor pavement and reviewed exclusion areas. The remaining 50 are the concealed Albertstunnel samples. The figures combine the PDOK aerial raster, same-level BGT pavement, 1GIS markings, reviewed traces, nominal lanes and actual sedan paths. [Aerial and overlay source notes](ede-lane-aerial.sources.md)

### Restored roundabouts

The map preserves the short one-way links at Kernhemseweg / Doesburgerdijk, Schaapsweg / Veenderweg, Jan Th. Tooroplaan / Bovenbuurtweg, Schutterweg / Franklinstraat, Molenstraat / Raadhuisstraat, Klinkenbergerweg / Ericalaan, Laan der Verenigde Naties / Van Steenbergenweg, Akulaan / Polar Bearsplein, and Veenderweg / Klaphekweg. Chrome loaded all nine rings offline. The sampled car connectors stayed clear of their centre islands, and every entry that allows ordinary cars yields to the circulating lane. A sedan entered the Schaapsweg ring and drove through six consecutive arcs. Rebinding the same timetable and stops gave 316 connected slices, down from 321 as five former breaks joined.

The repair rechecked the affected street-feature records against the new approaches. It retained the mapped signs and 32 crossing records. Five signs remain in review for a motor-traffic match. NDW uses the current graph when the feed server starts. [Posted speeds and feed matching](ede-traffic-sources.md)

## Reproduce

Run the offline bake using the command in the README. Serve the checkout and open an isolated Chrome tab with remote debugging on port 9297. These commands record the same directed lane on each paired camera route, and drive a pooled sedan through the normal traffic update. The before view disables the fitted asset while keeping the same graph, traffic eligibility, time, weather and parking. The sample includes automatic steering, existing yielding, and collisions with other traffic.

```sh
node tools/verify-ede-fitted-lanes.mjs before
node tools/verify-ede-fitted-lanes.mjs after
uv run --python 3.12 --with pyproj==3.8.0 --with rasterio --with pillow --with 'shapely>=2.1' \
  python tools/render-ede-lane-overlays.py /tmp/ede-lane-evidence/before.json \
  /tmp/ede-lane-evidence/after.json --cache /tmp/ede-lane-aerial --out /tmp/ede-lane-evidence/overlays --fetch
```

## Paired performance

Chrome 152 on Apple Silicon, WebGPU, Fast preset, 1600 × 900. Two alternating repeats per option used the same seeded traffic, parking, midday camera paths and viewport. Startup is navigation to the first playable GPU frame. The startup figures are the midpoint of the two cold or two warm repeats. The route ranges cover both warm repeats of 75 sampled frames. Traffic CPU measures the full camera-local update, including bus, car, bike, pedestrian and parking activity.

| Startup | Fitted geometry off | Fitted geometry on |
| --- | ---: | ---: |
| Cold | 9.683 s | 9.818 s |
| Warm | 9.654 s | 9.743 s |

| Camera route | Frame p95 off → on | Traffic CPU p95 off → on |
| --- | ---: | ---: |
| Maanderbroek A12 east | 16.7–33.4 → 16.7–16.8 ms | 0.70–0.80 → 0.70 ms |
| Maanderbroek A30 | 16.7–16.8 → 16.7 ms | 0.60 → 0.60 ms |
| A12 exit 24 | 16.7–16.8 → 16.8 ms | 0.60–0.70 → 0.70–0.80 ms |
| Akulaan turn pocket | 16.7 → 16.7–16.8 ms | 0.70 → 0.70–0.80 ms |
| Nachtegaallaan | 16.7–16.8 → 16.8 ms | 0.50 → 0.50–0.60 ms |
| Frans Halslaan | 16.7–16.8 → 16.7 ms | 0.70 → 0.70–0.80 ms |
| Albertstunnel | 16.8 → 16.8 ms | 0.80–0.90 → 0.90 ms |

Median frame time was 16.7 ms at every site in both options. The highest traffic CPU p95 was 0.90 ms in both. At Akulaan, median draw calls were 2,168–2,173 off and 2,171–2,177 on. Median triangles were 10.544–10.548 million off and 10.548–10.559 million on. The startup stages show roughly 20–33 ms for the additional traffic initialization and 46–75 ms for generating curved paint. This comparison isolates the fitted geometry with motorway traffic enabled in both options. A later long-running headless capture session became unresponsive after repeated navigations. The targeted captures finished in a fresh browser. These timing results cover short paired runs.

```sh
EDE_BENCH_SCENARIOS=lane-fits EDE_BENCH_RUNS=2 EDE_BENCH_FRAMES=75 EDE_BENCH_TRAFFIC=active \
  node tools/benchmark-ede.mjs /tmp/ede-lane-evidence/paired.json http://127.0.0.1:8995 9297 \
  'perf=1&laneFits=off' 'perf=1&laneFits=on'
```
