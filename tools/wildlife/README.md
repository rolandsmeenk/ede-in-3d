# Wildlife models for Ede in 3D

[Blender scene](../../exports/ede-wildlife.blend) · [Ten playback scenes](../../exports/ede-wildlife-encounters.blend) · [Ten additions](../../exports/ede-wildlife-selection.png) · [All 31 models](../../exports/ede-wildlife.png) · [In-game ponies](../../exports/ede-wildlife-in-game.jpg) · [Game files](../../assets/ede-wildlife/)

Each [checklist entry](../../js/ede-wildlife-activity.js) has an original rigged GLB. The two gadwall use separate plumages. The heathland butterfly is a generic design. The domestic sheep remain instanced. All geometry, markings, surface textures and animation are generated locally in Blender.

The [before and after comparison](../../exports/ede-wildlife-comparison.png) shows the former models on the left and the current models on the right. Each pair uses the same camera angle, lighting, animation frame and scale.

The [foot and leg comparison](../../exports/ede-wildlife-paws.png) shows the wolf, fox and roe deer one eighth of the way through their old and new stride cycles.

## Inspect or edit

Open the scene in Blender 5.3. Each collection contains one armature with its weighted mesh and a looping action. Select a collection's armature and frame it with Numpad Period. Use Material Preview to see the packed textures. Play the 288-frame timeline or use Pose Mode to adjust individual joints. Wingbeats loop every 24 frames, walks and bounds every 48, grazing every 96 and the kingfisher dive every 288. The game controls playback speed.

The [15-second motion study](../../exports/ede-wildlife-motion.mp4) shows two cycles per shot in slow motion. The camera tracks the fox, buzzard, wolf, kestrel, red deer and peregrine in turn. Use **Menu → Wildlife → Preview** to see them at game speed.

The `Coat` vertex colours carry species markings and short-range occlusion. The material multiplies these colours by a texture using either the `Grain` or `Detail` UV map. [Pelt](pelt.py) adds fine hair and tufts weighted to the underlying bones. [Surfaces](surfaces.py) supplies feather patterns, wing membranes, scales and skin. Preserve the active UV map and colour attribute when editing.

To see the complete movement, open **ede-wildlife-encounters.blend**, select a Dutch animal name from the Scene menu and press Space. The ten scenes include branches, a simple ground or water plane, and a camera. The herd members have separate animation tracks. These examples bake the local movement paths into the armatures. The main library and game exports keep those paths separate so Ede can align each encounter with the terrain and water levels.

The editable rigs are laid out in rows at actual scale. The overview image frames each species separately. To export a manual edit, work in a copy, clear the armature location, and select the rig and all its meshes. Export the selection to glTF Binary with the active action, vertex colors, custom properties and animation start at zero. Keep the existing file and bone names, including the separate `Antlers` mesh on the red deer.

## Regenerate from the profiles

From the repository root, run these commands using Blender 5.3 with its bundled glTF extension. The first command overwrites the editable scene and the GLBs. Save manual edits separately before rebuilding.

```sh
blender --background --factory-startup --python-exit-code 1 -P tools/wildlife/build.py
blender --background --factory-startup --python-exit-code 1 -P tools/wildlife/preview.py
blender --background --factory-startup --python-exit-code 1 -P tools/wildlife/encounters.py
blender --background --factory-startup --python-exit-code 1 -P tools/wildlife/motion.py
node --test tests/ede-wildlife*.test.cjs tests/boot.test.cjs
```

On macOS the Blender executable is typically `/Applications/Blender.app/Contents/MacOS/Blender`. The preview reimports the game files. Append `-- fox wolf` to render only those species into `ede-wildlife-selection.png`. The optional playback build runs [paths.mjs](paths.mjs) with Node.js on PATH, using the same `registerHooks` API as the loader tests. It samples the [game's paths](../../js/ede-wildlife-encounters.js) at 24 fps and requires the library from the first command.

To compare a previous export with the current one, append `-- --compare /path/to/old/glbs` to the preview command. Optional species IDs after the directory select the pairs to render.

## Runtime

The [rig loader](../../js/ede-wildlife-rigs.js) replaces the simple mesh at the first encounter and keeps the original if loading fails. The scene retains the same spotting target and perch. Each individual has its own animation mixer. Axes in the game are +Y up, +Z forward. Dimensions are in metres. The pivot sits at ground level for walkers, at the waterline for pond birds and near the body centre for flying and perched species.

Each GLB contains one in-place loop. The [walking solver](gait.py) bakes joint rotations and shoulder travel for six mammals. The armature's `strideLength` gives metres per cycle. The `stanceFraction` and `hindLead` properties specify the support time and footfall order in fractions of a cycle. The game advances this animation by distance travelled and aligns the walker and its contact shadow with the terrain slope. The hare, squirrel and pine marten use separate bounds in [woodland.py](woodland.py).

The five open-wing birds use shoulder, elbow, wrist and primary feather bones. [Flight](flight.py) controls the downstroke, recovery and feather twist. The game varies cadence, blends the two soaring raptors into glides and folds the nightjar's wings when it settles. The kingfisher has a separate dive and return action in [woodbirds.py](woodbirds.py). The compact map includes ten species.
