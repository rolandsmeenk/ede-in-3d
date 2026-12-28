# Ede in 3D performance verification

## Phase 2 · Sky visibility, contact shading, banks and asphalt

All eight views held a **33.3 ms median** with each build and preset. The mean of the per-view 95th percentiles increased by 0.24 ms on Fast and 0.68 ms on Standard. The observed 30 FPS cadence can hide changes in GPU headroom. Keep Fast as the default. Standard adds half-resolution GTAO and a depth-aware filter.

| View | Fast p95 before → after (ms) | Standard p95 before → after (ms) |
| --- | ---: | ---: |
| Ede-Wageningen | 34.6 → 35.4 | 34.7 → 35.2 |
| Kuiperplein | 34.9 → 35.3 | 34.7 → 35.2 |
| Kolkakkerweg | 35.1 → 35.3 | 34.8 → 35.2 |
| Helicopter | 35.2 → 35.3 | 34.2 → 35.1 |
| Camera jump | 35.1 → 35.3 | 34.6 → 35.1 |
| Oude Kerk shade | 35.2 → 35.3 | 34.8 → 35.2 |
| Victoriavijver bank | 35.2 → 35.3 | 34.6 → 35.1 |
| N224 asphalt | 35.3 → 35.3 | 33.4 → 35.1 |
| Mean | 35.075 → 35.313 | 34.475 → 35.150 |

| Measurement | Fast before → after | Standard before → after |
| --- | ---: | ---: |
| Startup (s) | 25.89 → 26.57 | 26.03 → 25.95 |
| Peak sampled V8 heap and backing storage (MiB) | 4,840 → 4,940 | 5,103 → 5,004 |
| Mean draws per frame | 870 → 823 | 940 → 934 |
| Mean triangles per frame (millions) | 4.20 → 4.01 | 4.40 → 4.41 |
| Mean per-view median scene GPU time (ms) | 8.79 → 9.43 | 9.05 → 8.59 |
| Longest frame (ms) | 333.3 → 66.7 | 35.4 → 35.3 |

The scene timing excludes post-processing. The extra Standard passes averaged 5.23 ms for GTAO and 5.16 ms for its filter across per-view median GPU timestamps. Passes can overlap, so adding those numbers would overstate the measured frame impact. Both presets load 8,401,405 bytes of [compressed maps](../../docs/map-and-assets.md#sky-visibility-and-natural-banks), which expand to 39.8 MiB including page tables. Compact skips these assets and both passes.

On December 28, 2026, Chrome 159 WebGPU on an Apple M4 Pro rendered 1600 × 900 in an isolated profile. Each build ran once per preset in a fresh tab, in Fast before/after then Standard after/before order. The baseline includes Phase 1. Both snapshots exclude concurrent unrelated edits. The harness used its warm-cache setting, active simulated traffic, a fixed seed, midday and a fixed simulation step. Each view contributed 90 measured frames, 2,880 in total. The public 3DBAG stream and traffic can vary. The two largest baseline Fast stalls occurred at the pond and the N224. One paired run cannot establish a trend in stalls, startup, draws or memory. An earlier shader experiment produced a blank frame and was discarded before the four runs above.

Use the same [local profiling setup](../../docs/running.md#graphics-and-profiling) for each snapshot. Run once with each quality setting in a fresh tab and give each output a distinct name.

```sh
EDE_BENCH_SCENARIOS=surfaces EDE_BENCH_RUNS=1 EDE_BENCH_FRAMES=90 \
  EDE_BENCH_CACHE=warm EDE_BENCH_TRAFFIC=active \
  node tools/benchmark-ede.mjs /tmp/ede-surfaces-standard.json http://127.0.0.1:8000 9297 'perf=1&quality=standard'
```

The comparison screenshots use Standard, fixed cameras and summer midday with traffic and the HUD hidden. They were captured separately from the active-traffic benchmark.

## Fast shadows, bloom, sunlight and minimap — December 2026

On an Apple M4 Pro in Chrome 159 WebGPU at 1600 × 900, **Fast submitted 5.8% fewer draws and 6.7% fewer triangles per frame** across the five standard views. Median frame time held at 33.3 ms in every run. The mean of the per-view p95 frame times was 33.89 ms before and 33.90 ms after. The test shows less rendering work at the same observed frame rate.

| View | Mean draws before → after | Mean triangles (millions) | Render submission p95 (ms) | Frame p95 (ms) |
| --- | ---: | ---: | ---: | ---: |
| Ede-Wageningen | 932 → 855 | 4.07 → 3.94 | 13.55 → 12.00 | 33.85 → 34.10 |
| Kuiperplein | 905 → 823 | 4.85 → 4.29 | 16.35 → 14.70 | 33.85 → 33.95 |
| Kolkakkerweg | 964 → 929 | 4.94 → 4.62 | 15.00 → 13.35 | 33.85 → 33.75 |
| Helicopter | 1,144 → 1,100 | 5.03 → 4.81 | 18.95 → 17.80 | 34.05 → 33.85 |
| Camera jump | 953 → 906 | 4.80 → 4.44 | 13.00 → 12.40 | 33.85 → 33.85 |
| All views | 980 → 922 | 4.74 → 4.42 | 15.37 → 14.05 | 33.89 → 33.90 |

Two runs per build in baseline, updated, updated, baseline order. Each used a fresh tab in the same isolated browser profile, a static localhost server, active simulated traffic, the public 3DBAG stream, fixed midday, seed and simulation step. The snapshots differ only in the Phase 1 changes against `75851222`. Each view sampled 100 frames per run. Each table cell averages the corresponding run statistics. Traffic and streamed geometry can vary between runs. An earlier same-tab reload stalled during startup and was abandoned before collecting frames.

The worst baseline frame was 34.4 ms. The first updated station run had a 200.1 ms frame, with a 34.3 ms maximum on the repeat. A preliminary baseline run also had a 200 ms station frame. Startup took 24.87–25.01 s before and 24.78–27.46 s after. These samples do not establish an improvement in startup or isolated stalls.

Fast uses 2048 px shadow tiles with a shorter reach. Mean per-view median GPU timestamps fell from 2.24 to 1.55 ms for the near cascade and from 2.38 to 1.72 ms for the far cascade. Bloom starts at 560 × 315 instead of 800 × 450. Its high-pass GPU timestamps varied substantially and averaged higher (1.22 → 1.96 ms). The smaller target alone does not demonstrate a bloom timing win. GPU passes can overlap. The timings cover the combined changes including directional sunlight in the haze.

To repeat a single run, serve the selected snapshot at the URL below and open a fresh tab as the only page in the [isolated benchmark browser](../../docs/running.md#graphics-and-profiling).

```sh
EDE_BENCH_RUNS=1 EDE_BENCH_CACHE=warm EDE_BENCH_TRAFFIC=active EDE_BENCH_FRAMES=100 \
  node tools/benchmark-ede.mjs /tmp/ede-fast.json http://127.0.0.1:8000 9297 'perf=1&quality=fast'
```

For the seven tree views, set `EDE_BENCH_SCENARIOS=trees` and `EDE_BENCH_FRAMES=75`. Two runs per build averaged 958 → 923 draws and 4.29 → 4.17 million triangles per frame. Median intervals again held at 33.3 ms. The woodland landing averaged 1,247 → 1,225 draws with p95 intervals of 34.1 ms in both baseline runs and 34.0 and 33.8 ms after the change.

The fast sideways pan warrants further monitoring. Baseline p95 intervals were 33.4 and 33.6 ms, with a worst frame of 66.7 ms. The first updated run had a 1,200 ms stall and a 66.7 ms p95. The repeat measured 33.6 ms p95 and 34.2 ms maximum. The cause of the outlier remains unresolved.

At Kuiperplein, a stationary player and fixed camera kept three nearby moving car markers in the 286 × 182 minimap. After 50 settling frames, counting canvas `drawImage` calls for 120 animation frames gave 120 → 12 redraws with traffic running and 120 → 0 with traffic paused. Marker positions accumulate relative to the last draw until they move at least 0.4 device pixels on either axis. Camera turns, player motion, zoom, map updates and resizing can independently trigger a redraw.

Visual checks covered a low sun looking west from Ginkelse Heide and a midnight aerial view of the centre. Compact reached the first playable frame on WebGL 2 and Standard on WebGPU. The timed comparisons above used desktop Fast.

## Earlier renderer and streaming comparison

Measured on an Apple M4 Pro in Chrome WebGPU at 1600 × 900 and device scale 1. Both the original and revised builds used the 12 m AHN grid. The script fixed the service clock, midday lighting, random seed and camera path. The paired renderer runs used a fixed simulation timestep with traffic and parking active, clear weather and the public 3DBAG feed. The static server supplied local data without live traffic and weather overrides. The profiler follows Geneva's independent switches. [Geneva profiler](https://github.com/emmanpi/slop-geneva/blob/main/js/perf.js#L3-L18)

## Startup and memory

Three cold and three warm navigations per build. Cold runs clear the browser's HTTP cache. The GPU driver's shader cache is shared. Times run from navigation to the first playable frame after the GPU finishes. Transfer counts bytes reported by DevTools up to that frame. Memory tracks sampled V8 heap plus backing storage. GPU process and whole-system memory were outside the measurement.

| Measure | Original | Revised Fast |
| --- | ---: | ---: |
| Cold startup, median (range) | 11.94 s (11.47–12.15) | 9.28 s (9.25–9.31) |
| Warm startup, median (range) | 11.29 s (11.25–11.34) | 9.21 s (9.12–9.26) |
| Cold transfer before play | 80.40 MB | 23.75 MB |
| Cold peak heap plus backing storage, median (range) | 2.54 GB (2.14–2.81) | 2.20 GB (2.20–2.21) |
| Cold peak backing storage, median | 2.00 GB | 1.42 GB |

Replaying all five views used 2.37–2.50 GB peak combined V8 memory in the revised Fast build. Resident baked BAG geometry peaked at 47.8 MiB under the 48 MiB limit. The façade mask texture adds up to 10.5 MB separately. Fallback buildings, terrain, streets, textures and renderer allocations account for the rest of the game's memory.

Independent observations:

- Comparing eager BAG with streaming using the same Fast renderer and packed map cut cold startup from 11.89–11.97 s to 10.68–10.81 s. Warm startup fell from 11.44–11.53 s to 10.68–10.83 s. Cold transfer before play fell from 67.99 MB to 23.73–23.75 MB. The eager build waited for all 42 selected tiles. The cold streaming runs entered play using OSM fallback. Only two GLB downloads and one mesh build can run concurrently. Moving away evicts geometry and restores the same fallback buildings while keeping colliders in place. Façade mask generation yields between batches, with byte-identical output. [Helsinki tile prioritization and eviction](https://github.com/kinotus/slop-helsinki/blob/main/js/helsinki-tiles.js#L423-L446)
- The gzip map decodes byte-for-byte to the original map payload, preserving coordinates, IDs, polygon holes, access and levels. A seven-run isolated Chrome test measured 64 ms median map readiness versus 132 ms for the HTTP-gzipped JavaScript module. The map payload went from 15.43 MB to 2.99 MB on the raw static server. On hosts that already gzip JavaScript, the transfer sizes are about equal. [Wuhan packaging benchmark](https://raw.githubusercontent.com/LightYearZh/slop-wuhan/main/docs/LOADING_OPTIMIZATION.md)
- Retaining existing indices in homogeneous terrain batches cut geometry buffers from 76.7 MB to 38.5 MB across the same 84 terrain draws. Expanding both versions gave identical positions, normals, UVs and colors in triangle order. The isolated merge took 43–50 ms before and 15–22 ms after. The height grid and triangle layout are identical.
- A startup CPU profile put roughly 1.5 s of self time in nearest-span lookup. Indexing the nearby rail queries by cell produced identical results at 11,960 queries on the AHN and ProRail data. Six paired standalone runs fell from 272–273 ms to 61–64 ms. In the browser the stage for grade surfaces and BGT structures fell from about 1.6 s to 0.13 s. The index keeps track order on equal distances.

## Frame pacing

Each number is median / p95 frame interval in milliseconds. The isolated renderer comparison used two alternating runs per preset with 75 sampled frames per view. The final Fast column used three runs with 90 frames per view. The ranges show variation between runs. The 30 FPS budget is 33.3 ms per frame.

| View | Matched Standard | Matched Fast | Final Fast | Final worst frame |
| --- | ---: | ---: | ---: | ---: |
| Ede-Wageningen | 16.7 / 16.7–16.8 | 16.7 / 16.7–16.8 | 16.7 / 16.7 | 16.8 |
| Kuiperplein | 16.7 / 16.7 | 16.7 / 16.8 | 16.7 / 16.7 | 16.8 |
| Kolkakkerweg | 16.7 / 16.7 | 16.7 / 16.8 | 16.7 / 16.7–16.8 | 16.8 |
| Helicopter pass | 33.3 / 50.0 | 16.7 / 16.7–16.8 | 16.7 / 16.8 | 50.0 |
| Camera jump | 16.7 / 33.3–50.0 | 16.7 / 33.3 | 16.7 / 16.8–33.4 | 66.8 |

Fast skips screen-space reflections, their auxiliary attachments and multisample antialiasing. Isolated earlier passes on this Mac held bloom and color grading fixed. At Oude Kerk, the baseline, reflections off, and reflections plus MSAA off measured 50.0, 33.4 and 16.7 ms median. From above they measured 66.7, 66.6 and 33.3 ms. Dropping resolution to 75% by itself helped the aerial view and was within run variation at street level. Fast keeps full resolution and shadows. The tree update measured no more than about 1.2 ms p95 in the matching runs, so the refresh behavior stays at its existing travel-distance threshold.

The largest remaining regular cost is submitting and drawing the world. The helicopter pass recorded about 1,850 draws and 7.9 million submitted triangles including shadows. In Fast, the scene GPU timestamp was about 8–9 ms at the median and render submission reached 14–15 ms at p95. GPU pass times can overlap. The largest startup stage remains building city geometry, about 3.5 s. Aerial vertex color sampling, surface clipping, and terrain-conforming road and paving mesh construction accounted for a substantial part of that stage. Single slow frames still occur during camera jumps while new view geometry arrives.

Browser checks covered walking and driving on Kolkakkerweg, an Oude Kerk wall collision before and after an Oude Kerk → Ede-Wageningen → Oude Kerk teleport sequence, and the same collision using the fallback alone. The return teleport reproduced the original car position, and the wall response was identical in all three states. The profiling switch test also kept SSR enabled with MSAA, bloom, shadows, vegetation and BAG disabled. Visible frozen traffic and hidden moving traffic both worked. All 347 JavaScript tests passed. Python reported 21 passes and three dependency-related skips.

## Budget for future terrain patches

The camera-jump p95 already reaches the 30 FPS budget. Keep future high-resolution AHN tiles off the first-playable path and avoid synchronous tile work on the jump frame. Start with at most 1 ms p95 of added steady-frame work and 16 MiB of resident decoded terrain geometry, less than half the measured terrain buffer savings. Repeat the same five views before accepting a patch. Steady p95 must stay within 33.3 ms, and the jump p95, worst-frame interval, cold startup and peak memory should stay within the measured variation.

## Expanded terrain and Ginkelse Heide

The expansion suite ran in Chrome WebGPU on Fast at 1600 × 900 with traffic, shadows and post-processing active. Each view sampled 60 frames or 120 for a ground arrival. The HTTP cache was disabled and terrain and canopy tiles received an artificial 600 ms delay.

| View | Average draws | p95 draws |
| --- | ---: | ---: |
| Doesburgermolen approach | 376 | 380 |
| Veenendaal-De Klomp rail and forecourt | 204 | 279 |
| N224 to Ginkelse Heide | 152 | 265 |
| Ginkelse Heide sheepfold walk | 274 | 276 |
| Juffrouw Tok arrival | 473 | 482 |
| De Mossel woodland landing | 356 | 459 |
| Planken Wambuis approach | 382 | 466 |

Frame time was at most 16.8 ms at p95 across these runs. The worst sampled frame was 33.2 ms. Streamed terrain, canopy and building geometry peaked at 30.7 MiB. The collision heightfield is tracked separately. A matched cold comparison with canopy meshes disabled averaged 437 draws at De Mossel and 150 on the N224 flight, compared with 356 and 152 with the meshes enabled.

The delayed-tile run reached the first playable frame in 14.7 s. In the standard comparison on the same device and Fast preset, the expansion took 14.1 s against 12.1 s for the original revision, 16.4% longer. Kolkakkerweg and the camera jump rose from 16.8 to 33.4 ms p95. The station, Kuiperplein and helicopter views stayed within the 10% p95 tolerance.

The browser resolved all seven arrivals to their configured ground positions. The De Mossel helicopter settled at the expected 0.25 m clearance with zero vertical speed. The draw-call target passed. The startup and legacy frame-time targets remain open. [Run the comparison](../../docs/running.md#graphics-and-profiling)
