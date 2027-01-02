# Running Ede in 3D

Local setup, GitHub Pages behavior and browser profiling. [Simulation and live feeds](simulation.md) · [Map and asset builds](map-and-assets.md)

## Run locally

Run the local server and open [localhost:8000](http://localhost:8000). Live road data matching uses Node.js 22 or later.

```sh
python3 tools/serve-ede.py
```

Add `--offline` to skip upstream traffic, rail and weather feeds. A plain static server such as `python3 -m http.server 8000` also runs the offline traffic model. Three.js, OpenStreetMap geometry, posted limits, and the timetable are local. The simulator streams LoD 2.2 buildings when 3DBAG is reachable and uses OpenStreetMap footprints otherwise.

## GitHub Pages and live data

GitHub Pages serves the game and its bundled assets. Live features that use Ede in 3D’s server require a separate deployment. [GitHub Pages hosting model](https://docs.github.com/en/pages/getting-started-with-github-pages/what-is-github-pages)

| Feature | On GitHub Pages |
| --- | --- |
| Environment clock and seasons | Live calculates the sun position and seasonal date in the browser and displays the current date and time in Europe/Amsterdam. |
| Weather | Live fetches current Ede conditions directly from Open-Meteo if the game’s weather endpoint is absent. Live can also fetch NOAA's aurora forecast when the sky is dark and clear enough. Custom and Photo scenes work offline. |
| Frankeneng water levels | Live fetches the waterschap’s gauge values directly. Preset mode and unavailable readings use bundled levels. |
| Fuel prices | Street-side signs show estimates from the latest published CBS national average. The browser refreshes the reference hourly while visible and uses a dated bundled value offline. |
| Road traffic | Uses bundled posted speed limits and Amsterdam time-of-day demand. Live NDW counts, speeds, closures and temporary limits require the feed server. |
| Salt spreaders | Live requires a recent [RWS Strooikaart](https://rijkswaterstaatstrooit.nl/) report via the traffic feed server. Custom and Photo scenes simulate occasional passages in snow or freezing rain. |
| Emergency responses | Live P2000 dispatches require the traffic feed server. Ambulances continue their simulated rounds while it is unavailable. |
| Buses and trains | Follow bundled timetables. Level-crossing barriers respond to timetable-based trains. Live bus positions, NS GPS and RS34 service updates require the feed server. |
| Parking | Uses local occupancy profiles. Live readings for supported garages require the feed server and authorised NPR credentials. |

The game can stay on GitHub Pages while the feed server runs separately over HTTPS. For live road traffic, buses and P2000, start the server with `--cors-origin https://yourname.github.io` and set `data-traffic-endpoint="https://feeds.example.org/api/ede-traffic"` on `#canvas-container` in `index.html`. To try a feed server without editing the page, append `?trafficApi=https://feeds.example.org/api/ede-traffic` to the game URL. The train and parking endpoints use the game's own origin.

## Graphics and profiling

If a laptop struggles to open the game, append `?quality=compact` to its URL. **Try Compact mode** also appears on the loading screen after 30 seconds or if startup fails. On desktop, **Compact** uses WebGL 2 and the smaller town map described below. It keeps a separate player position so you can return to your full-map location.

Choose **Compact**, **Fast** (default) or **Standard** under **Menu → Graphics quality** on desktop. Fast and Standard use color grading, the 12 m AHN town grid, streamed outer terrain, bloom and dynamic shadows. Both scatter sunlight through the haze when looking toward the sun. Standard adds multisample antialiasing. Fast renders screen-space reflections at a lower resolution with shorter rays.

| Desktop setting | Fast | Standard |
| --- | ---: | ---: |
| Shadow resolution per cascade | 2048 px | 3072 px where supported, otherwise 2048 px |
| Shadow range at street level near Oude Kerk | 220 m | 300 m |
| Maximum shadow range in flight | 600 m | 720 m |
| Bloom width and height relative to the scene | 35% | 50% |
| Ground-truth ambient occlusion (GTAO) | Off | Half width and height |

Fast and Standard estimate sky exposure from nearby buildings and terrain. They add fine asphalt grain, sloped natural banks and shallow water along mapped pond edges. Standard also shades contacts between nearby surfaces using scene depth and normals. Compact skips both surface maps and GTAO.

The compact profile (also used by Fast on iPhone and iPad) uses WebGL 2 at reduced resolution. It draws directly to the screen, uses planar clouds, and submits the starting view in small batches as the GPU finishes each one. The town retains the 12 m AHN grid, surveyed paving with a 12 MiB cache, building footprints and collisions. The town centre keeps its custom landmarks. Most other buildings use the mapped footprints with simpler roofs and façades. This profile skips the parking inventory, fitted lanes and seasonal fields. Auto starts with fewer distant trees and can increase detail as frame times improve. Roadside signs prioritize speed limits, stops and yield signs. Standard on iPhone and iPad uses WebGL 2 with the full municipality, regional paving, detailed scenery and post-processing.

If the browser restores the same tab within five minutes of an interrupted startup, the game tries the compact profile without scheduled buses, surveyed street features or pedestrian and cycling traffic. Player controls remain available. A second interruption pauses loading until you tap **Retry**. This protection uses session storage and clears when the game opens or you navigate away.

At street level the camera draws up to 650 m in the compact profile, increasing to 2.5 km at 320 m above ground. Other configurations draw up to 2.6 km at street level and 13 km at the same altitude.

Append `?debug=1` and choose **Debug → Traffic lanes** to see the motor traffic graph near the camera. `?laneDebug=on` opens the game with the overlay enabled. Arrows show the travel direction, thin lines show junction connections, cyan marks fitted paths, amber marks fallback paths, and purple marks paths used only by scheduled buses.

Amber includes lane centres inferred from BGT road boundaries. Multiple arrows can share a lane until a turn pocket opens. Use `?laneDebug=on&laneFits=on` to include the full fitted lane data and BGT corrections even in compact graphics mode.

Amber paths can follow mapped bends and roundabouts even when the offline fit lacks enough evidence for vehicle clearance. Run `node tools/audit-ede-lane-alignment.mjs --debug-only` to check the overlay lanes against the shipped pavement and stripes. Omit `--debug-only` to include unused lanes. Add `--all` for every flagged section, including its road key and lane index.

Use `--report lane-review.json` to save the flags and the main surface found at the affected samples. Add `--before-repairs` to compare with the first BGT fitting pass. A missing motor surface can coincide with a rendered OpenStreetMap road or a mapped driveway.

The **Debug** menu also has three independent route overlays. **Walking paths** are turquoise (`?walkDebug=on`), **Cycling paths** are blue (`?bikeDebug=on`), and **Mountain bike routes** are lime (`?mtbDebug=on`). To show all three alongside traffic lanes, use `?laneDebug=on&walkDebug=on&bikeDebug=on&mtbDebug=on`. Start the query with one `?` and separate options with `&`. The layers draw the route graph near the camera. Mountain bike routes only appear near signed trails and their connections.

Arrows show permitted directions on longer segments. Gold marks crossings and violet marks connections between paths. A red diamond marks a reachable endpoint with no onward route in that network. It can indicate a genuine dead end or a gap in the map. Toggle layers individually to check which network stops at a shared crossing.

Choose **Debug → BGT paving** to compare paths with the ground-level survey. Green shows footpaths, blue shows cycle paths, brown shows carriageways, yellow shows islands and purple shows parking and driveways. Pink highlights walking or cycling segments on another mapped surface. Some are shared paths. Crossings, connectors and on-road bike lanes on carriageways keep their usual colors.

**View Rembrandtlaan** opens an overhead view of the Frans Halslaan roundabout with BGT, walking and cycling enabled. To compare all three layers at your current position, use `?bgtDebug=on&walkDebug=on&bikeDebug=on`. The overlay uses the paving available in your graphics profile.

Open [traffic controls on localhost](http://localhost:8000/?trafficDebug=on) or choose **Debug → Traffic controls** with `?debug=1`. Choose **View Keesomstraat signals** for a fixed overhead camera at Einsteinstraat. This leaves your player in place. Choose **3rd-Person Chase** from the camera menu to return to your player. Select a moving or waiting vehicle to inspect its speed, road limit, intended turn, signal source, distance to the line and current decision. Tap an empty spot to clear the selection.

Green marks a green signal. Red marks red lights or mandatory stops. Orange marks amber or give-way approaches, including flashing and inactive lights. White bars show stopping points. Red shading follows occupied junction paths. Magenta dashes flag inferred approaches and unlinked lights or B6/B7 signs for review. Combine both overlays with `?laneDebug=on&trafficDebug=on`.

At mapped roundabouts, select an approaching car to see **Yielding to roundabout** while it waits for circulating traffic. Waiting longer does not give it priority. Vehicles on the roundabout still stop at occupied crossings or when the next lane is blocked.

Append `?perf=1` to collect a rolling frame history. Open the browser console and run `await __slopwaw.perf.report()` for median and p95 frame time, subsystem CPU time, and render pass statistics. Pass `{frames: true}` for individual samples. GPU times are available on WebGPU devices with timestamp queries. `__slopwaw.perf.reset()` starts a fresh sample.

In profiling mode, append any of `shadows`, `ssr`, `bloom`, `msaa`, `gtao`, `skyView`, `pondEdges`, `buildingDetail`, `vegetation`, `murals`, `trafficDraw` and `trafficUpdates` with `=on` or `=off` to override one setting. `pondEdges=off` disables the shoreline tint while retaining bank geometry. `scale=0.75` tests a lower internal resolution, and `bag=eager` restores the original all-tiles startup path for comparison. You can freeze existing traffic with `__slopwaw.perf.setTrafficUpdates(false)` and independently hide it with `__slopwaw.perf.setTrafficDraw(false)`.

On the test device, serve the game locally and start a separate Chrome profile with `--remote-debugging-port=9297`. The script replays the station, Kuiperplein, Kolkakkerweg, helicopter and camera-jump views at 1600 × 900. Use the offline server to fix external traffic, weather and parking observations. The public 3DBAG tiles remain enabled. The script fixes the random seed, simulation timestep and service clock. It reports network bytes from DevTools and sampled V8 heap plus backing storage. Browser/GPU process memory is a separate metric.

```sh
EDE_BENCH_TRAFFIC=active node tools/benchmark-ede.mjs /tmp/ede-benchmark.json http://127.0.0.1:8000 9297 'perf=1&quality=standard' 'perf=1'
```

The frame budget is 33.3 ms for 30 FPS. Use p95 for recurring dips and the maximum interval for single-frame jumps. The [performance report](../tools/data/ede-performance.md) records the comparison and terrain budget.

Set `EDE_BENCH_SCENARIOS=surfaces` to follow the five standard views with close-ups at Oude Kerk, Victoriavijver and the N224. Set `EDE_BENCH_SCREENSHOTS` to a separate directory for each quality setting to save JPEGs.

Run the expansion suite with active traffic to check the 800-draw average for each view. It includes the shadow and post-processing passes. The report also records peak streamed geometry and p95 frame time. The delay option exercises terrain and canopy fallback during loading.

```sh
EDE_BENCH_SCENARIOS=expansion EDE_BENCH_TRAFFIC=active EDE_BENCH_CACHE=cold \
  EDE_BENCH_TILE_DELAY_MS=600 EDE_BENCH_RUNS=1 \
  node tools/benchmark-ede.mjs /tmp/ede-expansion.json http://127.0.0.1:8000 9297 'perf=1'
```

The municipality suite covers newly playable villages, the former cutoff, the eastern terrain edge and the Veenendaal building fringe. It reports one draw count and triangle count for the terrain each frame. Set `EDE_BENCH_BACKEND=webgl` to check fallback initialization and rendering.

```sh
EDE_BENCH_SCENARIOS=municipality-coverage EDE_BENCH_TRAFFIC=active EDE_BENCH_RUNS=1 \
  node tools/benchmark-ede.mjs /tmp/ede-municipality.json http://127.0.0.1:8000 9297 'perf=1&quality=fast'
```

Use a second variant with `forestCanopy=off` to compare the individual-tree rendering.
