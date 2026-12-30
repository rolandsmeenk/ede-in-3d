# Ede aerial lane review

[Per-lane decisions and scores](ede-lane-ai.review.json) cover the original 516 distinct pairs of street key and lane number. Seven appeared in both BGT categories. A separate surveyed approach update on Keesomstraat cleared one of the original flags before the aerial pass. The comparison below uses the same updated traffic graph on both sides. Scheduled bus lanes are included.

| Visible traffic audit | Original selection | Before AI | After AI |
| --- | ---: | ---: | ---: |
| Beside motor pavement | 236 | 235 | 228 |
| No nearby motor pavement | 287 | 287 | 286 |
| Unique flagged lanes | 516 | 515 | 508 |

The pass shifted 33 lanes and kept 483 fixed. Seven lanes cleared all flags. Twenty-six adjusted lanes still trigger a BGT review. Missing polygons remain missing. An audit warning is insufficient evidence of misplaced traffic by itself.

| On the 33 adjusted lanes | Before | After |
| --- | ---: | ---: |
| Mean whole-lane score | 73.2% | 82.1% |
| Centres inside BGT motor polygons, out of 1,939 | 115 | 298 |
| Centres with image support ≥ 0.5, out of 1,939 | 1,811 | 1,861 |
| Side probes inside BGT motor polygons, out of 3,878 | 402 | 530 |

The comparison samples at most 1 m apart. The traffic audit samples at most 4 m apart. The model helps choose candidates, so its score increase is an internal metric. Neither these data nor the available BGT labels establish real-world lane-centre accuracy.

## Model and interpretation

The local PyTorch U-Net reads RGB and the first channel of the colour infrared orthophoto. It predicts one binary motor-surface mask. Each 256 m square has a 16 m border. The output grid has 25 cm pixels in EPSG:28992. The imagery comes from Beeldmateriaal Nederland via PDOK, [2026 high resolution orthophotos](https://www.pdok.nl/-/hoge-resolutie-luchtfoto-2026-nu-beschikbaar-bij-pdok), [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). The two layers are `2026_orthoHR` and `2026_orthoHRIR`. The WMS year does not identify a flight date. Existing BGT ground-level road polygons provide training masks. OpenStreetMap provides the original routes and directions.

* The 249 target blocks are excluded from 170 training blocks, 50 calibration blocks and 50 test blocks. The latter three sets use separate interiors. Training crops keep another 16 m inside the core. Labels use polygon interiors with holes, omitting raised or underground levels.
* Calibration uses 245 control sections and 13 offsets per section from −4.5 m to +4.5 m. Isotonic bins map mean sampled image support to the observed frequency of at least 90% centre coverage by a BGT motor polygon. This is the `score` on a 0–1 scale. `support` and `localSupport` are raw model means on the complete lane and the moved portion respectively.
* On 212 spatially separate test sections, 357 of 369 probes scoring at least 0.9 met the coverage criterion. The 2,756 probes share underlying roads. They are correlated. The Brier score was 0.117. Test-block pixel precision was 59.2% and recall 82.8% at 0.5. The same test blocks were inspected for the earlier training run. In coverage gaps, construction areas and deep shadows these estimates may transfer poorly. The score is a proxy for pavement support, not a measured probability of correct lane placement.
* The fitter evaluates 25 cm steps across ±7 m of each existing lane. It preserves protected fits, shared approaches, signals, cycle lanes, structures and complex lane counts. It requires improved image evidence, no loss of sampled BGT centres, no reduction in total BGT side support and at least 1.82 m lateral clearance between opposing paths. Ends and tangents stay pinned. A stationary opposite lane still has to match its anchor.
* Eight changes use BGT agreement, 21 also check the existing OSM corridor in a gap, and four meet the higher imagery threshold. With BGT agreement, a whole-lane score in [0.50, 0.75) requires local support ≥ 0.90 and at least 60% final motor coverage. With no such agreement, the fitter requires better flank support and whole-lane score ≥ 0.90 or ≥ 0.75 inside the mapped corridor with a maximum 1.25 m shift. The review records a rejection reason for each other lane.
* The browser loads only the small `assets/ede-lane-ai.json.gz` pass when lane fitting is enabled. Missing aerial data leave the earlier fits intact. The optional compact graphics mode uses `?laneFits=on`. The AI pass changes driving paths, not the municipality's paving polygons.

## Reproducing the bake

Run from the repository root with Node 25 and uv. Use a fresh working directory. To reuse the fixed original cohort, extract `before.json` from `exports/ede-lane-ai.zip` into that directory. Otherwise the commands select the current pre-AI flags. The cached photos are local only. The optional `--offline` switch on the photo step prohibits downloads.

```sh
work=/tmp/ede-lane-ai
mkdir -p "$work"
lane_python() {
  uv run --python 3.12 --with pyproj==3.8.0 --with numpy==2.6.0 --with scipy==1.18.1 \
    --with pillow==13.0.0 --with shapely==2.2.0 --with torch==2.15.0 python -B "$@"
}
node tools/audit-ede-lane-alignment.mjs --debug-only --before-ai --report "$work/current-before.json"
if [ ! -f "$work/before.json" ]; then cp "$work/current-before.json" "$work/before.json"; fi
node tools/ede-lane-ai-input.mjs "$work/before.json" "$work/input.json"
lane_python tools/ede_lane_photos.py "$work"
lane_python tools/train_ede_lane_ai.py "$work"
lane_python tools/score_ede_lane_ai.py "$work"
node tools/build-ede-lane-ai.mjs "$work" assets/ede-lane-ai.json.gz
node tools/audit-ede-lane-alignment.mjs --debug-only --report "$work/after.json"
lane_python tools/report_ede_lane_ai.py "$work"
lane_python tests/test_ede_lane_ai.py
node --test tests/ede-lane-ai.test.cjs tests/ede-lane-profiles.test.cjs
```

The final step exports the searchable local `exports/ede-rijstroken.html`, including photo overlays for the changed sections, and `exports/ede-lane-ai.zip` with weights, WMS checksums, splits, inference strips and audits. Reusing the archived inference strips with the same graph avoids hardware-dependent variations during retraining. The input anchor check stops the bake if target geometry changes.
