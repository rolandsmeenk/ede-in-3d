import * as THREE from 'three/webgpu';
import { pass, mrt, rtt, output, normalView, positionView, metalness, roughness, float, Fn, vec2, vec3, smoothstep } from 'three/tsl';
import { ssr } from 'three/addons/tsl/display/SSRNode.js';
import { createPostProcessing } from './post-processing.js?v=20261228-fast';
import { loadSurfaceField } from './ede-surface-fields.js';
import { ClusteredLighting } from 'three/addons/lighting/ClusteredLighting.js';
import { getLocationLabel, isTypingInField, containsPlayablePoint, constrainToTravelArea, blockAt, waterAt, EDE_DATA, ROADS, NYC_LANDMARKS, TELEPORT_LOCATIONS } from './city-config.js';
import { startup } from './ede-geodata.js';
import { buildCityGrid } from './city-grid.js';
import { buildLandmarks, LANDMARK_SOURCE_EXCLUSIONS } from './landmarks.js';
import { loadEdeYards } from './ede-yards.js';
import { createEdeMurals } from './ede-murals.js';
import { buildCityBlocks } from './buildings.js';
import { createBagBuildingStream, loadBagBuildings } from './bag3d.js';
import { buildExteriorBagColliders, createExteriorBagStream, loadExteriorBagFootprints } from './ede-bag-exterior.js';
import { buildStreetDetails, STREETLIGHT_SPOT_CAPACITY } from './street-details.js?v=20261229-verges';
import { loadEdeSignalHardware } from './ede-signal-hardware.js?v=20261126-keesom-junction';
import { createLiveSignalController, loadEdeLiveSignals, watchLiveSignals } from './live-signal-feed.js';
import { buildLiveSignalSystem } from './live-signal-builders.js';
import { createTrafficSystem, createHighwayTraffic } from './traffic.js?v=20261229-paths';
import { loadEdeParking } from './ede-parking.js';
import { loadCompactRoofFittings, loadEdeRoofProfiles } from './ede-roof-profiles.js';
import { loadEdeRoofSurvey } from './ede-roof-survey-renderer.js';
import { buildRoadPaint } from './road-paint.js?v=20261126-keesom-junction';
import { overlapsEdeTravelPavement } from './ede-geometry.js';
import { ThirdPersonControllerManager } from './controllers.js?v=20261122-municipal-coverage';
import { EDE_BIKE_STYLES } from './ede-bikes.js';
import { TouchControls } from './touch-controls.js';
import { GamepadControls } from './gamepad-controls.js';
import { CameraSystem, CAMERA_PRESETS } from './cameras.js';
import { LightingSystem } from './lighting.js?v=20261231-apartments';
import { createLiveWeather, formatWeatherTime, PHOTO_WEATHER_PRESETS, weatherCondition } from './ede-weather.js?v=20261230-spreaders';
import { loadEdePondLevels, resolveFrankenengLevels, watchFrankenengLevels } from './ede-water-levels.js';
import { buildEdeStairs, loadEdeStairs } from './ede-stairs.js';
import { buildEdeFountains } from './ede-fountains.js';
import { fountainSites } from './ede-fountain-sites.js';
import { loadEdeWaterWorks, buildEdeWaterWorks } from './ede-water-works-world.js';
import { createWeatherPrecipitation } from './weather-precipitation.js?v=20261126-wind';
import { setSurfaceFields, updateSceneWind } from './tsl-materials.js';
import { applySnowToModel, setSnowShelters } from './ede-snow.js';
import { createKiteFlyers } from './ede-kites.js';
import { formatEdeTime } from './live-sky.js';
import { NYCMapSystem } from './nyc-map.js?v=20261122-municipal-coverage';
import { createExpansionCulling, renderCompactFirstView, setupSceneCulling, updateSceneCulling, updateViewRange } from './scene-culling.js?v=20261130-iphone-startup';
import { CityAudioSystem } from './audio-system.js?v=20261230-water';
import { getExpansionTerrain, loadTerrain, renderedTerrainHeightAt, setStairTerrain, terrainHeightAt } from './terrain.js';
import { createTerrainTiles } from './ede-terrain-tiles.js';
import { createEdeHeathCover } from './ede-heath.js';
import { createForestCanopy, loadForestCanopy } from './ede-forest-canopy.js';
import { getAerialColors, loadAerialColors, loadExpansionGroundColors } from './aerial-colors.js';
import { loadLidarTrees, createLidarStream } from './ede-lidar-trees.js';
import { loadEdeTrees, loadEdeTreeTypes, loadEdeWoodland } from './ede-tree-data.js?v=20261122-safari-cache';
import { TREE_SEASONS, setTreeSeason, getTreeSeason, seasonPresetFor } from './tree-seasons.js';
import { loadTreeAI } from './ede-tree-ai.js';
import { loadStreetClearance } from './ede-street-clearance.js';
import { loadEdeLamps } from './ede-lamp-data.js?v=20261122-safari-cache';
import { buildEdePosters } from './ede-posters.js';
import { setEdeAdCampaign } from './ede-advertising.js';
import { edeEventCampaign, edeEventPreviewMinute, upcomingEdeEvents } from './ede-event-calendar.js';
import { clockTime, createEdeCityActivity, parseAmsterdamPreview } from './ede-city-clock.js';
import { createEdeSportActivity } from './ede-sport-activity.js';
import { createEdeHabitatSampler, EDE_NATURE_BOUNDS, loadEdeNatureHabitats } from './ede-nature-habitats.js';
import { edeFlowerBloom } from './ede-nature-phenology.js';
import { createEdeWildflowers } from './ede-wildflowers.js';
import { createEdeFields } from './ede-fields.js';
import { createEdeWildlife } from './ede-wildlife.js';
import { valenbergViewpoint } from './ede-wildlife-activity.js';
import { createWildlifeSpotting } from './ede-wildlife-spotting.js';
import { buildEdeMarkets } from './ede-market.js';
import { buildEdeCentrum, CENTRUM_LIGHT_CAPACITY } from './ede-centrum.js';
import { buildEdeRecreationRoutes } from './ede-recreation-routes.js';
import { buildEdeSeasonalDecorations } from './ede-seasonal-decorations.js';
import { localClock } from './ede-transit-time.js';
import { buildEdeLunterenPlatforms } from './ede-lunteren-platforms.js';
import { gradeProfileAt, gradeWayAt, loadEdeGrade, setEdeHelipads, setEdePlatforms, setEdeStairCuts, setEdeStructureRoofs, structureGradeAt } from './ede-grade.js';
import { buildEdeSports, loadEdeSports, setEdeSportsIceCover } from './ede-sports.js?v=20261127-black-ice';
import { buildEdeGradeWorld } from './ede-grade-world.js';
import { buildEdeBgtWorld } from './ede-bgt-world.js';
import { loadEdeBusSchedule } from './ede-bus-schedule.js';
import { loadEdeTrainTimetable } from './ede-train-schedule.js';
import { createEdeTrainSystem } from './ede-trains.js?v=20261127-station-bay';
import { createEdeLevelCrossings } from './ede-level-crossings.js';
import { BICYCLE, FOOT } from './road-access.js?v=20261122-startup';
import { createEdeRoadTraffic, loadEdePostedSpeeds, watchEdeTraffic } from './ede-road-traffic.js?v=20261122-p2000';
import { loadEdeStreetFeatures } from './ede-street-features.js?v=20261122-startup';
import { buildEdeStreetFeaturesWorld } from './ede-street-features-world.js?v=20261121-shared-sign-posts';
import { buildEdeBusStops } from './ede-bus-stops.js';
import { loadEdeMotorwayLanes } from './ede-motorway-lanes.js';
import { getEdeRoadSurfaces, loadEdeRoadSurfaces } from './ede-road-surfaces.js';
import { bindEdeCurbPaving, loadEdeCurbs } from './ede-curbs.js';
import { buildEdeRoadFurniture, loadEdeRoadFurniture, roadFurnitureReplacementIds } from './road-furniture-manager.js';
import { loadEdeFittedLanes } from './ede-lane-geometry.js';
import { loadEdeCorridorFallbacks } from './ede-facades.js';
import { bikeRackGround, buildEdeDetail, loadEdeDetail, streamParcelTiles } from './ede-detail.js?v=20261122-truecolor-signs';

// js/main.js
// Main entry point for Ede in Three.js WebGPURenderer & TSL (three.js dev, see index.html)

export async function initApp() {
  const query = new URLSearchParams(window.location.search);
  const { appleMobile, compact: compactGraphics, recovery, quality } = startup;
  const profiling = !recovery && query.get('perf') === '1';
  const fixedStep = profiling && query.get('bench') === '1';
  const bgtStage = profiling ? query.get('bgtStage') ?? undefined : undefined;
  const standard = quality === 'standard';
  const appleBrowser = appleMobile || navigator.vendor === 'Apple Computer, Inc.';
  const enabled = (key, fallback = true) => {
    const value = profiling ? query.get(key) : null;
    return value === 'on' ? true : value === 'off' ? false : fallback;
  };
  const scale = profiling ? Number(query.get('scale')) : 0;
  const graphics = {
    quality,
    msaa: enabled('msaa', standard), ssr: enabled('ssr', !compactGraphics),
    gtao: enabled('gtao', standard) && !compactGraphics,
    bloom: enabled('bloom', !compactGraphics), shadows: enabled('shadows', !compactGraphics), vegetation: enabled('vegetation'),
    buildingDetail: enabled('buildingDetail', !compactGraphics),
    scale: scale >= 0.5 && scale <= 1 ? scale : compactGraphics ? 0.65 : 1,
  };
  const requestedTreeInventory = profiling ? query.get('treeInventory') : null;
  const treeInventory = requestedTreeInventory === 'baseline' || (compactGraphics && requestedTreeInventory !== 'expanded')
    ? 'baseline' : undefined;
  const requestedTreeQuality = profiling ? query.get('treeQuality') : null;
  const treeQuality = ['legacy', 'high', 'auto'].includes(requestedTreeQuality) ? requestedTreeQuality : 'auto';
  const requestedTreeSeason = profiling ? query.get('treeSeason') : null;
  const treeSeasonsEnabled = requestedTreeSeason !== 'off';
  const initialTreeSeason = TREE_SEASONS[requestedTreeSeason]?.day != null ? requestedTreeSeason : seasonPresetFor(new Date());
  if (treeSeasonsEnabled) setTreeSeason(initialTreeSeason);
  let trafficUpdates = enabled('trafficUpdates');
  const container = document.getElementById('canvas-container');
  container.dataset.compact = String(compactGraphics);
  const loadingOverlay = document.getElementById('loading-overlay');
  const loadingStatus = document.getElementById('loading-status');
  const loadingTrack = loadingOverlay ? loadingOverlay.querySelector('.loader-track') : null;
  const loadingFill = document.getElementById('loading-progress');
  // Only shader compilation has measurable progress; other stages use the sweeping bar.
  const setLoadingProgress = (p) => {
    if (!loadingFill) return;
    if (loadingTrack) loadingTrack.classList.remove('is-indeterminate');
    loadingFill.style.transform = `scaleX(${Math.min(1, Math.max(0, p))})`;
  };

  async function showLoadingStage(message) {
    if (loadingStatus) loadingStatus.textContent = message;
    if (loadingTrack) loadingTrack.classList.add('is-indeterminate');
    if (document.hidden) return;
    // Let the label paint before synchronous work. The timeout also lets hidden tabs keep loading.
    await new Promise((resolve) => {
      const timeout = setTimeout(resolve, 100);
      requestAnimationFrame(() => {
        clearTimeout(timeout);
        setTimeout(resolve, 0);
      });
    });
  }

  await showLoadingStage('Starting graphics…');

  // 1. Initialize Three.js WebGPURenderer with 32-bit float reversedDepthBuffer
  const renderer = new THREE.WebGPURenderer({
    antialias: graphics.msaa,
    trackTimestamp: profiling,
    powerPreference: 'high-performance',
    // Compact batches first-frame uploads with WebGL fences, including on desktop.
    forceWebGL: appleMobile || compactGraphics,
    reversedDepthBuffer: true
  });
  renderer.setPixelRatio(graphics.scale);
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.shadowMap.enabled = graphics.shadows;
  // Include the full aerial streetlight pool alongside the other clustered lights.
  renderer.lighting = compactGraphics
    ? new ClusteredLighting(80 + STREETLIGHT_SPOT_CAPACITY + CENTRUM_LIGHT_CAPACITY, 64, 8, 8)
    : new ClusteredLighting(208 + STREETLIGHT_SPOT_CAPACITY + CENTRUM_LIGHT_CAPACITY, 32, 28, 48);
  container.appendChild(renderer.domElement);

  // Start-up phase timings (logged once as "[init] ...") to keep load-time regressions traceable
  let initTimings = [];
  let initMark = performance.now();
  const markInit = (label) => {
    const now = performance.now();
    initTimings.push(`${label} ${Math.round(now - initMark)}ms`);
    initMark = now;
  };

  await renderer.init();
  markInit('renderer');
  const profiler = profiling ? (await import('./ede-perf.js')).createEdeProfiler(renderer) : null;
  const backend = renderer.backend.isWebGPUBackend ? 'WebGPU' : 'WebGL fallback';
  console.info(`[renderer] Three.js r${THREE.REVISION}; ${backend}`);
  container.dataset.renderer = backend;
  document.getElementById('hud-renderer').textContent = renderer.backend.isWebGPUBackend ? 'WebGPU' : 'WebGL 2';
  container.dataset.threeRevision = THREE.REVISION;
  container.dataset.quality = graphics.quality;

  // 2. Scene, atmosphere and lighting
  await showLoadingStage('Setting the sky and lighting…');
  const scene = new THREE.Scene();
  const fast = quality === 'fast' && !compactGraphics;
  const lightingSystem = new LightingSystem(scene, renderer, compactGraphics ? 0 : standard ? 12 : 8, fast);
  lightingSystem.sunLight.castShadow = graphics.shadows;
  const precipitation = createWeatherPrecipitation(scene);
  const kiteFlyers = createKiteFlyers(scene, terrainHeightAt);
  markInit('lighting');

  await showLoadingStage('Reading the map and timetables…');
  const useDetail = enabled('detail', !compactGraphics);
  const surfaceFields = compactGraphics ? [] : [
    enabled('skyView') && loadSurfaceField('sky-view', 2),
    enabled('pondEdges') && loadSurfaceField('pond-edges', 1),
  ];
  const useUtilityDetails = useDetail && enabled('utilityDetail');
  const loadAssets = async () => {
    const first = () => Promise.allSettled([
      loadTerrain({ expanded: !compactGraphics && query.get('terrainTiles') !== 'off', compact: compactGraphics }),
      loadAerialColors({ compact: compactGraphics }),
      loadEdeTrees(treeInventory), loadEdeLamps(), recovery ? null : loadEdeBusSchedule(), loadEdeGrade(),
      loadEdePostedSpeeds(), loadEdeMotorwayLanes(), loadEdeTrainTimetable(),
    ]);
    const second = () => Promise.allSettled([
      recovery ? null : loadEdeStreetFeatures(),
      loadEdeRoadSurfaces({
        north: !compactGraphics && EDE_DATA.meta.north, fringe: !compactGraphics && Boolean(EDE_DATA.meta.travelBounds),
      }),
      compactGraphics ? null : loadEdeParking(),
      useDetail ? loadEdeDetail({ bgt: enabled('bgtDetail', !compactGraphics), bgtStage, municipal: enabled('municipalDetail'),
        motorway: enabled('motorwayDetail'), parcels: enabled('parcelDetail'), utilities: useUtilityDetails,
        directional: enabled('motorwayDetail') && enabled('nbdSigns'), fringe: Boolean(EDE_DATA.meta.travelBounds) }) : null,
      enabled('laneFits', !compactGraphics || query.get('laneFits') === 'on') ? loadEdeFittedLanes() : null,
      enabled('sports', !compactGraphics) ? loadEdeSports() : null,
      compactGraphics ? null : loadEdeCorridorFallbacks(),
      enabled('forestCanopy', !compactGraphics) ? loadForestCanopy(treeSeasonsEnabled) : null,
      useUtilityDetails ? import('./ede-utility-landmarks.js') : null,
      loadEdeSignalHardware(),
      loadEdeLiveSignals(),
      enabled('waterWorks') ? loadEdeWaterWorks() : null,
      compactGraphics ? null : loadExteriorBagFootprints(),
      enabled('roadFurniture', !compactGraphics) ? loadEdeRoadFurniture() : null,
      loadEdePondLevels(),
      enabled('curbs', !compactGraphics) ? loadEdeCurbs(enabled('curbRollout') && !compactGraphics) : null,
      loadEdeWoodland(compactGraphics),
      compactGraphics ? null : loadEdeNatureHabitats(),
      enabled('lidarTrees', !compactGraphics) && graphics.vegetation && treeInventory !== 'baseline'
        ? loadLidarTrees() : null,
      loadStreetClearance(), loadEdeTreeTypes(),
      loadTreeAI(enabled('lidarTrees', !compactGraphics) && graphics.vegetation && treeInventory !== 'baseline'),
      enabled('stairs') ? loadEdeStairs() : null,
    ]);
    if (compactGraphics) {
      const a = await first();
      const b = await second();
      return [...a, ...b];
    }
    const [a, b] = await Promise.all([first(), second()]);
    return [...a, ...b];
  };
  let [terrainResult, aerialResult, treeResult, lampResult, busResult, gradeResult, speedResult, motorwayResult, trainResult,
    featureResult, roadSurfaceResult, parkingResult, detailResult, laneFitResult, sportsResult, corridorFacadesResult, forestCanopyResult, historicUtilitiesResult, signalHardwareResult, liveSignalsResult, waterWorksResult, exteriorFootprintsResult, roadFurnitureResult, pondLevelsResult, curbResult, woodlandResult, natureResult, lidarResult, clearanceResult, treeTypesResult, treeAIResult, stairResult] = await loadAssets();
  if (curbResult.status === 'rejected') console.warn('[curbs] using original pavement:', curbResult.reason);
  else bindEdeCurbPaving(roadSurfaceResult.value?.surfaces ?? []);
  if (terrainResult.status === 'fulfilled') {
    container.dataset.terrain = 'PDOK AHN';
    container.dataset.napOrigin = String(terrainResult.value.napOrigin);
  } else console.warn('[terrain] falling back to level ground:', terrainResult.reason);
  if (aerialResult.status === 'fulfilled') container.dataset.aerialColors = 'PDOK 2025';
  else console.warn('[aerial] using procedural colors:', aerialResult.reason);
  if (treeResult.status === 'rejected') console.warn('[trees] using OpenStreetMap trees:', treeResult.reason);
  if (woodlandResult.status === 'rejected') console.warn('[trees] using default woodland composition:', woodlandResult.reason);
  if (lampResult.status === 'rejected') console.warn('[lamps] using generated street lights:', lampResult.reason);
  let busSchedule = null;
  if (busResult.status === 'fulfilled') busSchedule = busResult.value;
  else console.warn('[buses] timetable unavailable:', busResult.reason);
  if (gradeResult.status === 'rejected') console.warn('[grade] using AHN surface heights:', gradeResult.reason);
  if (motorwayResult.status === 'rejected') console.warn('[motorways] using OSM lanes:', motorwayResult.reason);
  if (roadSurfaceResult.status === 'rejected') console.warn('[road surfaces] using OSM surfaces:', roadSurfaceResult.reason);
  const roadTraffic = createEdeRoadTraffic(speedResult.status === 'fulfilled' ? speedResult.value : undefined);
  const streetFeatures = featureResult.status === 'fulfilled' ? featureResult.value : null;
  if (clearanceResult.status === 'rejected') console.warn('[street] using original positions:', clearanceResult.reason);
  const streetClearance = clearanceResult.value;
  if (treeAIResult.status === 'rejected') console.warn('[tree AI] using existing tree models:', treeAIResult.reason);
  const treeAI = treeAIResult.value, treeTypes = treeTypesResult.value;
  if (treeTypesResult.status === 'rejected') console.warn('[trees] using estimated types:', treeTypesResult.reason);
  const detailData = detailResult.value;
  if (detailData && streetClearance) detailData.features = streetClearance.features(detailData.features);
  const furnitureCells = roadFurnitureResult.value;
  const furnitureReplacements = roadFurnitureReplacementIds(furnitureCells, detailData?.features);
  if (roadFurnitureResult.status === 'rejected') console.warn('[road furniture] using existing signs:', roadFurnitureResult.reason);
  if (featureResult.status === 'rejected') console.warn('[street features] using existing road markings:', featureResult.reason);
  if (trainResult.status === 'rejected') console.warn('[trains] timetable unavailable:', trainResult.reason);
  const [skyView, pondEdges] = await Promise.all(surfaceFields);
  setSurfaceFields(skyView, pondEdges, !compactGraphics);
  markInit('map assets and timetables');

  const nextTask = () => (globalThis.scheduler?.yield ? globalThis.scheduler.yield() : new Promise((resolve) => setTimeout(resolve, 0)));
  // Give Safari opportunities to paint and reclaim temporary geometry between batches.
  let lastYield = performance.now();
  const yieldTask = compactGraphics ? async () => {
    if (performance.now() - lastYield < 50) return;
    await nextTask();
    lastYield = performance.now();
  } : undefined;

  // 3. Build the city, buildings, street details and traffic
  await showLoadingStage('Building streets, parks and water…');
  const loadedTrees = treeResult.status === 'fulfilled' ? treeResult.value : null;
  if (loadedTrees?.inventory === 'expanded') {
    const credit = document.getElementById('ede-tree-inventory-credit');
    credit.href = 'https://geo.ede.nl/geoserver/Ede/wfs?service=WFS&request=GetCapabilities';
    credit.textContent = 'MOR trees by Gemeente Ede';
  }
  const lidar = loadedTrees?.inventory === 'expanded' && lidarResult.value
    ? createLidarStream({ ...lidarResult.value, predictions: treeAI?.lidar }, loadedTrees.records,
      terrainHeightAt, woodlandResult.value?.coverAt) : null;
  let replacedPitches;
  const playableFields = [];
  try {
    if (sportsResult.status === 'rejected') throw sportsResult.reason;
    if (sportsResult.value) replacedPitches = buildEdeSports(scene, sportsResult.value, { playableFields });
  } catch (error) {
    console.warn('[sports] using basic pitch surfaces:', error);
  }
  const sportActivity = playableFields.length ? createEdeSportActivity(scene, playableFields) : null;
  markInit('sports fields');
  await loadExpansionGroundColors();
  const heath = treeSeasonsEnabled ? createEdeHeathCover(EDE_DATA.parks, EDE_DATA.meta.bounds, detailData?.landCover) : null;
  if (natureResult.status === 'rejected') console.warn('[nature] using existing land cover:', natureResult.reason);
  const habitatAt = createEdeHabitatSampler(natureResult.value,
    detailData?.fringeLandCover ?? detailData?.landCover, heath, woodlandResult.value);
  const wildflowers = graphics.vegetation && !compactGraphics ? createEdeWildflowers(scene, {
    bounds: EDE_NATURE_BOUNDS,
    heightAt: terrainHeightAt,
    habitatAt: (x, z) => {
      const habitat = habitatAt(x, z);
      return habitat && !overlapsEdeTravelPavement(x, z, 0, 0.35) ? habitat : null;
    }
  }) : null;
  const fields = graphics.vegetation && enabled('fields', !compactGraphics)
    ? createEdeFields(scene, { heightAt: renderedTerrainHeightAt, compact: compactGraphics,
      aerial: loadExpansionGroundColors({ overview: true }).then(getAerialColors) }) : null;
  const wildlife = createEdeWildlife(scene, terrainHeightAt, (x, z) => {
    const habitat = habitatAt(x, z);
    return {
      heath: habitat === 'dry-heath' || habitat === 'damp-heath',
      woodland: habitat === 'woodland',
      edge: habitat === 'woodland-edge',
      sand: habitat === 'sand',
      grass: habitat === 'grassland',
      pavement: overlapsEdeTravelPavement(x, z, 0, 0.5),
    };
  }, pondLevelsResult.value);
  const exteriorBag = compactGraphics ? null : createExteriorBagStream(scene);
  const forest = getExpansionTerrain() && forestCanopyResult.value;
  if (pondLevelsResult.status === 'rejected') console.warn('[water] using terrain-draped ponds:', pondLevelsResult.reason);
  let bgtWorld;
  try {
    bgtWorld = await buildEdeBgtWorld(scene, structureGradeAt, getExpansionTerrain() ? stairResult.value : undefined);
  } catch (error) {
    console.warn('[bgt] structure layer unavailable:', error);
  }
  let stairs;
  try {
    if (stairResult.status === 'rejected') throw stairResult.reason;
    if (terrainResult.status === 'fulfilled' && stairResult.value) {
      stairs = buildEdeStairs(scene, stairResult.value, bgtWorld);
      applySnowToModel(stairs.group);
      container.dataset.stairs = String(stairs.group.userData.counts.flights);
    }
  } catch (error) {
    stairs?.group.removeFromParent();
    stairs = undefined;
    setStairTerrain();
    console.warn('[stairs] using the original terrain:', error);
  }
  setEdeStairCuts(stairs?.cuts ?? [], stairs?.terrainCells);
  // Give the three previously draped basins one common surface for the banks and spray.
  const pondLevels = pondLevelsResult.value ?? new Map();
  if (terrainResult.status === 'fulfilled') {
    for (const { water, x, z, estimateLevel } of fountainSites(EDE_DATA.meta)) {
      if (estimateLevel && !pondLevels.has(water)) pondLevels.set(water, { y: terrainHeightAt(x, z) - 0.045 });
    }
  }
  const cityGrid = await buildCityGrid(scene, loadedTrees?.records, detailData?.landCover, loadedTrees?.canopyDensity,
    replacedPitches, forest?.cells, EDE_DATA.meta.north ? forest?.northernTreeSamples : undefined,
    heath, pondLevels, { compact: compactGraphics, yieldTask, woodlandComposition: woodlandResult.value,
      weirs: waterWorksResult.value?.version === 1 ? waterWorksResult.value.weirs : undefined,
      streetClearance, treeTypes, treeAI: treeTypes && treeAI?.inventory });
  const terrainTiles = createTerrainTiles(scene, heath, detailData?.fringeLandCover, cityGrid.shorelineCuts,
    compactGraphics ? { maxBytes: 12 * 1024 * 1024, maxActiveTiles: 48 } : undefined);
  markInit('cityGrid');
  await showLoadingStage('Building bridges, tunnels and railways…');
  const gradeWorld = buildEdeGradeWorld(scene, bgtWorld?.bridgeFootprints);
  markInit('grade and BGT structures');
  let waterWorks;
  try {
    if (waterWorksResult.status === 'rejected') throw waterWorksResult.reason;
    if (terrainResult.status === 'fulfilled' && waterWorksResult.value) {
      waterWorks = buildEdeWaterWorks(scene, waterWorksResult.value, EDE_DATA.meta);
      applySnowToModel(waterWorks);
      markInit('water works');
    }
  } catch (error) {
    console.warn('[water works] weirs unavailable:', error);
  }
  const fountains = buildEdeFountains(scene, EDE_DATA.meta, pondLevels,
    waterWorks ? waterWorksResult.value.weirs : [], compactGraphics);
  applySnowToModel(fountains.root);
  await showLoadingStage('Building landmarks…');
  if (historicUtilitiesResult.status === 'rejected') console.warn('[electricity landmarks] using existing buildings:', historicUtilitiesResult.reason);
  const roofSurveyData = compactGraphics ? null : await loadEdeRoofSurvey().catch(error => {
    console.warn('[roof survey] keeping existing roof details:', error.message);
    return null;
  });
  const landmarks = await buildLandmarks(scene, {
    roofSurveyData,
    historicUtilities: historicUtilitiesResult.value, stationPlatforms: bgtWorld?.platforms,
    stairIds: stairs?.ids,
  });
  const lunterenPlatforms = buildEdeLunterenPlatforms(scene);
  setEdePlatforms([...(stairs?.platforms ?? []), ...(bgtWorld?.platforms ?? []), ...landmarks.platforms, ...lunterenPlatforms]);
  setEdeHelipads(landmarks.helipads);
  markInit('landmarks');
  const mappedLamps = lampResult.value && streetClearance
    ? streetClearance.lamps(lampResult.value, terrainHeightAt) : lampResult.value;
  if (mappedLamps) container.dataset.lampPosts = String(mappedLamps.length);
  let importedDetail;
  try {
    if (detailResult.status === 'rejected') throw detailResult.reason;
    if (detailData?.features.length || EDE_DATA.northStreetDetail?.length) {
      const replaced = landmarks.replacements.parcelSources;
      const features = (detailData?.features ?? []).filter(feature => !furnitureReplacements.hectometers.has(feature.id)
        && (feature.source !== 'parcel' || !feature.sourceIds?.some(id => replaced.has(id))));
      features.push(...(EDE_DATA.northStreetDetail ?? []));
      importedDetail = buildEdeDetail(scene, features, {
        deckProfiles: bgtWorld?.deckProfiles, mappedLamps, nbdTexture: detailData?.nbdTexture,
        signalSupportIds: new Set(signalHardwareResult.value?.supports.map(support => support.existingId).filter(Boolean)),
      });
      importedDetail.stats.surveyedMarkings = detailData?.markings.length ?? 0;
      document.getElementById('ede-parcel-credit')?.toggleAttribute('hidden', !importedDetail.stats.parcel);
      document.getElementById('ede-utility-credit')?.toggleAttribute('hidden', !importedDetail.stats.utility);
      markInit('imported street and motorway detail');
    }
  } catch (error) {
    console.warn('[detail] street and motorway detail unavailable:', error);
  }
  const parcelTiles = enabled('parcelTiles')
    ? streamParcelTiles(scene, detailData?.parcelTiles, importedDetail?.resources, renderer.backend.isWebGPUBackend, streetClearance?.keepHedge) : null;
  // Exclude generic buildings only after their local replacement meshes are ready.
  const replacements = landmarks.replacements;
  const detailReplacements = importedDetail?.group.userData.replacements;
  if (detailReplacements) {
    for (const id of detailReplacements.bag) replacements.bag.add(id);
    for (const id of detailReplacements.osm) replacements.osm.add(id);
  }
  if (enabled('yards') && EDE_DATA.meta.fullMunicipality) {
    EDE_DATA.yards = await loadEdeYards(EDE_DATA.buildings, LANDMARK_SOURCE_EXCLUSIONS, replacements);
  }
  const eagerBag = graphics.buildingDetail && profiling && query.get('bag') === 'eager';
  const streamBag = graphics.buildingDetail && !eagerBag;
  let bagBuildings = null;
  if (eagerBag) {
    await showLoadingStage('Loading detailed buildings…');
    try {
      bagBuildings = await loadBagBuildings(scene, {
        roofSurveyData,
        replacementBagIds: replacements?.bag,
        onProgress: (done, total) => { if (loadingStatus) loadingStatus.textContent = `Loading detailed buildings… ${done}/${total}`; }
      });
    } catch (error) {
      console.warn('[bag3d] falling back to OSM buildings:', error);
    }
    markInit('bag3d');
  }
  await showLoadingStage('Adding building façades…');
  if (corridorFacadesResult.status === 'rejected') console.warn('[facades] using basic corridor fallback walls:', corridorFacadesResult.reason);
  const loadFallback = compactGraphics ? loadCompactRoofFittings : loadEdeRoofProfiles;
  const fallbackRoofProfiles = !bagBuildings ? await loadFallback().catch(error => {
    console.warn('[roof profiles] keeping existing fallback roof treatment:', error.message);
    return null;
  }) : null;
  const cityBlocks = await buildCityBlocks(scene, { bag: !!bagBuildings, streamBag, roofProfileData: fallbackRoofProfiles,
    displayLights: landmarks.displayLights,
    roofSurveyData,
    aerialLod: !compactGraphics && Boolean(terrainTiles),
    compact: compactGraphics, yieldTask, corridorFacades: corridorFacadesResult.value, replacementOsmIds: replacements?.osm });
  const murals = createEdeMurals(scene, { enabled: enabled('murals'), isFallbackVisible: cityBlocks.isFallbackVisible });
  if (streamBag) bagBuildings = createBagBuildingStream(scene,
    { fallback: cityBlocks, replacementBagIds: replacements?.bag, roofSurveyData });
  markInit('blocks');
  if (exteriorFootprintsResult.status === 'rejected') console.warn('[exterior BAG collisions]', exteriorFootprintsResult.reason);
  const exteriorColliders = buildExteriorBagColliders(exteriorFootprintsResult.value ?? []);
  const allColliders = [...landmarks.colliders, ...exteriorColliders, ...cityBlocks.colliders, ...(cityGrid.colliders || []),
    ...gradeWorld.colliders, ...(bgtWorld?.colliders || [])];

  await showLoadingStage('Planting trees and adding streetlights…');
  const busStops = buildEdeBusStops(scene, busSchedule, {
    surveyed: importedDetail ? detailData?.features.filter(feature => feature.type === 'shelter') : undefined
  });
  allColliders.push(...busStops.colliders);
  const weatherCovers = [...(bgtWorld?.weatherCovers ?? []), ...landmarks.weatherCovers,
    ...busStops.covers, ...(importedDetail?.weatherCovers ?? [])];
  setEdeStructureRoofs(weatherCovers);
  setSnowShelters(weatherCovers);
  const forestCanopy = terrainTiles && createForestCanopy(scene, forest?.cells, treeSeasonsEnabled,
    { seasons: forest?.seasons, coverAt: woodlandResult.value?.coverAt,
      ...(compactGraphics ? { residentLimit: 24, farLimit: 3000 } : {}) });
  if (forestCanopy) forestCanopy.group.visible = graphics.vegetation;
  if (signalHardwareResult.status === 'rejected') console.warn('[signals] using generated roadside placements:', signalHardwareResult.reason);
  const streetDetails = buildStreetDetails(scene, allColliders, mappedLamps, importedDetail?.gantryLampMounts,
    { quality: treeQuality, compact: compactGraphics, regional: true, season: treeSeasonsEnabled, lidar, canopyCovers: forestCanopy?.covers,
      clearance: [...landmarks.treeClearance, ...fountains.treeClearance] },
    signalHardwareResult.value, importedDetail?.gantries, landmarks.forecourtLights);
  const { treeField } = streetDetails;
  let adDate = localClock(Date.now() / 1000).date;
  const initialCampaign = edeEventCampaign(adDate);
  setEdeAdCampaign(initialCampaign);
  const posters = mappedLamps && buildEdePosters(scene, streetDetails.signSupports, adDate, initialCampaign);
  function refreshAdCampaign(date) {
    if (date === adDate) return;
    adDate = date;
    const campaign = edeEventCampaign(date);
    setEdeAdCampaign(campaign);
    posters?.setCampaign(date, campaign);
  }
  const decorations = buildEdeSeasonalDecorations(scene, mappedLamps);
  treeField.group.visible = graphics.vegetation;
  allColliders.push(...fountains.colliders);
  if (importedDetail) allColliders.push(...importedDetail.colliders);
  markInit('streetDetails');
  await showLoadingStage('Preparing traffic and walking routes…');
  // Buildings turned along non-grid streets have oriented colliders whose world bounds reach past their lots: they stay
  // inside the property line anyway, so the road network (lanes & sidewalks) doesn't need them.
  // Elevated building sections that clear even a bus don't obstruct ground traffic.
  let trainSystem;
  try {
    trainSystem = createEdeTrainSystem(scene, trainResult.status === 'fulfilled' ? trainResult.value : undefined,
      document.getElementById('hud-rail-status'), {
        predictionSeconds: Number(container.dataset.trainPredictionSeconds),
        departureDisplay: landmarks.stationDepartureDisplay,
      });
  } catch (error) {
    console.warn('[trains] rail simulation unavailable:', error);
  }
  const trafficPilot=query.get('trafficPilot')!=='off';
  const levelCrossings=trafficPilot && trainSystem ? createEdeLevelCrossings(scene,trainSystem) : null;
  const railStop=levelCrossings && (query=>levelCrossings.stopDistance({
    ...query, mode:query.mode===FOOT?'foot':query.mode===BICYCLE?'bike':'motor'
  }));
  if (laneFitResult.status === 'rejected') console.warn('Ede fitted lanes could not load:', laneFitResult.reason);
  const liveSignalController = liveSignalsResult.status === 'fulfilled'
    ? createLiveSignalController(liveSignalsResult.value)
    : null;
  if (liveSignalsResult.status === 'rejected') console.warn('[live signals] static signal asset unavailable:', liveSignalsResult.reason);
  const liveSignalVisuals = liveSignalController
    ? buildLiveSignalSystem(scene, liveSignalController, {
      gantries: importedDetail?.gantries,
      groundAt: (x, z, wayId) => (wayId && gradeWayAt(wayId, x, z, 2.5)?.y) ?? terrainHeightAt(x, z),
      includeVriHardware: false,
    })
    : null;
  if (liveSignalController) {
    watchLiveSignals(liveSignalController, { endpoint: query.get('signalsApi') });
    const msiTest = query.get('msiTest') ?? query.get('msitest');
    if (msiTest) {
      const count = liveSignalController.setTestMsiPattern(msiTest);
      liveSignalVisuals?.syncBuffersInPlace();
      console.info(`[live signals] msiTest="${msiTest}" applied to ${count} matrix heads`);
    }
    window.setMsiLegend = (mode = 'demo', laneIndex = null) => {
      const count = liveSignalController.setTestMsiPattern(mode, laneIndex);
      liveSignalVisuals?.syncBuffersInPlace();
      console.info(`[live signals] setMsiLegend("${mode}") applied to ${count} matrix heads`);
      return count;
    };
  }
  const trafficSystem = createTrafficSystem(scene, cityGrid.sidewalks, [
    ...cityGrid.footprints,
    ...streetDetails.footprints,
    ...allColliders.filter((c) => !c.obb && !c.compactBuilding && !c.kind && (c.minY ?? 0) < 3.5),
    ...allColliders.filter(c => (c.obb || c.compactBuilding) && !c.kind && (c.minY ?? 0) < 2).map(c => ({ ...c, pedestrianOnly: true }))
  ], streetDetails.signalIntersections, busSchedule, roadTraffic,
    parkingResult.status==='fulfilled' ? parkingResult.value : undefined,
    {enabled:trafficPilot,streetFeatures,railStop,profile:profiling,laneFits:laneFitResult.value,
      bikeParking: enabled('bikeParking') && detailData?.features, bikeRackGround, signalHeads: streetDetails.signalHeads, liveSignals: liveSignalController});
  if (parkingResult.status==='rejected') console.warn('[parking] inventory unavailable:', parkingResult.reason);
  watchEdeTraffic(roadTraffic, query.get('trafficApi') || container.dataset.trafficEndpoint);
  markInit('traffic');
  const highwayTraffic = createHighwayTraffic(scene, cityGrid.highwayLanes);
  const trafficGroups = [trafficSystem.group, highwayTraffic.group, trainSystem?.group].filter(Boolean);
  function setTrafficDraw(draw) {
    for (const group of trafficGroups) group.visible = draw;
  }
  setTrafficDraw(enabled('trafficDraw'));
  await showLoadingStage('Painting road markings…');
  if (streetFeatures) {
    try {
      const replacedMsiSigns = new Set(liveSignalsResult.value?.replacedSignIds ?? []);
      const allSigns = enabled('signs', !compactGraphics);
      const signs = streetFeatures.signs.filter(sign =>
        (allSigns || ['A1', 'A2', 'B6', 'B7'].includes(sign.rvvCode))
        && !furnitureReplacements.ndw.has(sign.id) && !replacedMsiSigns.has(sign.id));
      await buildEdeStreetFeaturesWorld(scene, { ...streetFeatures, signs }, roadSurfaceResult.value?.surfaces, importedDetail?.gantries,
        [...streetDetails.signSupports, ...(importedDetail?.signSupports ?? [])]);
    } catch (error) {
      console.warn('[street features] unable to build the feature layer:', error);
    }
  }
  const roadFurniture = buildEdeRoadFurniture(scene, furnitureCells, {
    surfaces: roadSurfaceResult.value?.surfaces, detail: detailData?.features,
    reflectors: enabled('reflectors'), railProfiles: importedDetail?.railProfiles,
    gantries: importedDetail?.gantries, surveyedGroup: importedDetail?.group, nbdTexture: detailData?.nbdTexture,
    webgpu: renderer.backend.isWebGPUBackend,
  });
  markInit('street features');
  buildRoadPaint(scene, trafficSystem.network, cityGrid.roadPaint,
    (x, z, edge) => {
      const fitted = edge?.profileId && gradeProfileAt(x, z, undefined, undefined, undefined, edge.profileId, 5);
      const grade = fitted || gradeWayAt(edge?.wayId, x, z, 1.2);
      // Free-standing surveyed strips and the broad asphalt polygons sample the AHN grid at different intervals.
      return grade ? grade.y + 0.055 : terrainHeightAt(x, z) + (edge?.type === 'marking' ? 0.09 : 0.065);
    }, { surveyed: detailData?.markings, preserveGBuffer: graphics.ssr || graphics.gtao, pavementAt: overlapsEdeTravelPavement });
  markInit('roadPaint');
  terrainResult = aerialResult = treeResult = lampResult = busResult = gradeResult = speedResult = motorwayResult =
    trainResult = featureResult = roadSurfaceResult = parkingResult = detailResult = laneFitResult = sportsResult =
    corridorFacadesResult = forestCanopyResult = historicUtilitiesResult = signalHardwareResult = waterWorksResult =
    exteriorFootprintsResult = roadFurnitureResult = pondLevelsResult = curbResult = woodlandResult = lidarResult = clearanceResult = treeTypesResult = null;

  // 4. Initialize Third-Person Controllers (Person, Car, Cyclist, Helicopter) & Multi-Camera System
  await showLoadingStage('Getting your controls ready…');
  const markets = buildEdeMarkets(scene);
  const centrum = buildEdeCentrum(scene);
  buildEdeRecreationRoutes(scene, terrainHeightAt, (x, z) => {
    const block = blockAt(x, z, false);
    return (!block || block.park || block.sidewalk) && !waterAt(x, z) &&
      !overlapsEdeTravelPavement(x, z, 0, 0.35);
  });
  allColliders.push(...markets.colliders, ...centrum.colliders);
  const controllerManager = new ThirdPersonControllerManager(scene, allColliders);
  // A desktop save can be outside the smaller town map. Preserve it when trying Compact.
  const playerKey = quality === 'compact' ? 'slop-ede-player-state-compact' : 'slop-ede-player-state';
  // The old flat-world Y and current saved Y both measure height above local ground.
  try {
    const saved = JSON.parse(localStorage.getItem(playerKey));
    if (saved?.version === 1 || saved?.version === 2) {
      if (saved.bikeStyle) controllerManager.setBikeStyle(saved.bikeStyle);
      const mode = Object.hasOwn(controllerManager.entities, saved.activeMode) ? saved.activeMode : 'car';
      const p = saved.entities?.[mode];
      if (p && [p.x, p.y, p.z, p.heading].every(Number.isFinite)) {
        const { x, z } = constrainToTravelArea(p.x, p.z);
        controllerManager.teleportActiveTo(x, z, p.heading, terrainHeightAt(x, z) + p.y, mode);
      } else {
        controllerManager.setMode(mode);
      }
    }
  } catch { /* Missing or unavailable storage does not prevent playing. */ }

  function savePlayerState() {
    try {
      const entities = Object.fromEntries(Object.entries(controllerManager.entities).map(([mode, entity]) => [mode, {
        x: entity.position.x, z: entity.position.z, heading: entity.heading,
        y: entity.position.y - terrainHeightAt(entity.position.x, entity.position.z)
      }]));
      localStorage.setItem(playerKey, JSON.stringify({
        version: 2, activeMode: controllerManager.activeMode, bikeStyle: controllerManager.entities.cyclist.bikeStyle, entities
      }));
    } catch { /* Storage may be disabled or full. */ }
  }

  const cameraSystem = new CameraSystem(renderer.domElement, controllerManager);
  const touchControls = new TouchControls(controllerManager);
  const soundButton = document.getElementById('btn-sound');
  const audioSystem = new CityAudioSystem({
    controllerManager, trafficSystem, highwayTraffic, streetDetails,
    trainSystem, levelCrossings, heath, habitatAt, turbines: bgtWorld?.turbines
  }, {
    onStateChange: updateSoundButton
  });
  function updateSoundButton() {
    if (!soundButton) return;
    soundButton.disabled = !audioSystem.supported;
    soundButton.setAttribute('aria-pressed', String(audioSystem.enabled));
    soundButton.setAttribute('aria-label', audioSystem.enabled ? 'Mute sound' : 'Enable sound');
    soundButton.title = audioSystem.supported ? `${audioSystem.enabled ? 'Mute' : 'Enable'} sound [N]` : 'Web Audio is unavailable';
    soundButton.querySelector('use').setAttribute('href', audioSystem.enabled ? '#i-sound' : '#i-sound-off');
  }
  soundButton?.addEventListener('click', () => audioSystem.setEnabled(!audioSystem.enabled));
  const touchBikeBell = document.getElementById('touch-bike-bell');
  touchBikeBell.addEventListener('click', () => audioSystem.soundPlayerSignal(controllerManager.getActiveEntity()));
  updateSoundButton();
  // pagehide also covers navigation away on mobile; preserve the context across back-forward cache restores.
  window.addEventListener('pagehide', (event) => {
    savePlayerState();
    if (!event.persisted) {
      bagBuildings?.userData.dispose?.();
      exteriorBag?.dispose();
      parcelTiles?.dispose();
      audioSystem.dispose();
    }
  });
  document.addEventListener('visibilitychange', () => { if (document.hidden) savePlayerState(); });
  markInit('controllers');

  // Island-wide static geometry: chunk & distance-cull the small props, shadow stand-ins for the big casters
  // (scene-culling.js)
  await showLoadingStage('Preparing shadows…');
  const cullingRoots = ['EdeCityGrid', 'EdeCityBlocks', 'EdeStreetDetails', 'EdeGradeWorld', 'Ede BGT structures', 'Ede sports fields',
    'EdeLandmarks', 'Ede BGT stairs', 'Ede Lunteren platforms', 'EdeBoundaryContext', 'RoadMarkings', 'EdeStreetFeatures', 'EdeImportedDetail',
    'EdeBusStops', 'Ede Water Works', 'Ede walking and cycling markers']
    .map((name) => scene.getObjectByName(name))
    .filter(Boolean);
  setupSceneCulling(scene, cullingRoots, graphics.shadows ? lightingSystem.sunLight.shadow : null);

  // Initialize static world matrices once, including the chunks and shadow proxies created above.
  // Crowd, tree and building-detail animation changes instance/pose buffers, not Object3D transforms.
  const dynamicRoots = [
    trafficSystem.group,
    levelCrossings?.group,
    highwayTraffic.group,
    scene.getObjectByName('StoreClusteredLights'),
    scene.getObjectByName('StreetClusteredLights'),
    ...Object.values(controllerManager.entities).map((entity) => entity.mesh),
    controllerManager.entities.cyclist.helmet
  ].filter(Boolean);
  scene.updateMatrixWorld(true);
  scene.matrixWorldAutoUpdate = false;
  const expansionCulling = terrainTiles && createExpansionCulling(
    [...cullingRoots, scene.getObjectByName('EdeLevelCrossings')].filter(Boolean));
  markInit('culling');

  // On WebGPU, small InstancedMeshes (<= 1000 instances) keep their matrices in uniform buffers that three.js
  // re-uploads on every draw of every pass (~2.5 MB/frame with the shadow cascades, stalling the GPU queue).
  // Storage attributes only upload when needed; WebGL2 needs ordinary instanced attributes for correct transforms.
  if (renderer.backend.isWebGPUBackend) {
    scene.traverse((object) => {
      if (object.isInstancedMesh) {
        object.instanceMatrix = new THREE.StorageInstancedBufferAttribute(object.instanceMatrix.array, 16);
      }
    });
  }

  // 5. TSL RenderPipeline with reduced-resolution screen-space reflections, bloom and filmic toning.
  //    Fade out distant and matte surfaces so SSR spends its rays on visible glossy reflections.
  await showLoadingStage('Setting up the map and menus…');
  const directRender = compactGraphics && !graphics.ssr && !graphics.bloom && !graphics.msaa;
  const scenePass = directRender ? null : pass(scene, cameraSystem.camera);
  // The multisampled colour attachments (output, normal, metalRough) only need resolving, never storing: discarding
  // them spares the GPU writing 3 x 4 samples per pixel to memory every frame (transient, memoryless attachments where
  // the browser supports them). The multisampled depth stays stored: SSR reads it.
  if (scenePass) scenePass.renderTarget.storeMultisampledColorBuffer = false;
  const scenePassColor = scenePass?.getTextureNode('output');
  let sceneMRT = null;
  let reflections = vec3(0);
  const maxSSRRoughness = 0.75;
  if (graphics.ssr || graphics.gtao) {
    const ssrFade = smoothstep(standard ? 180 : 90, standard ? 360 : 220, positionView.z.negate()).oneMinus();
    // Supply bare ice reflectivity to SSR without changing its surface lighting.
    const iceReflectivity = Fn(({ material }) => {
      const ice = material.iceCoverageNode;
      return ice ? ice.mul(material.snowCoverageNode?.oneMinus() ?? 1).mul(0.90) : float(0);
    })();
    const reflectivity = metalness.max(iceReflectivity).mul(ssrFade);
    sceneMRT = mrt({
      output, normal: normalView,
      metalRough: vec2(roughness.lessThan(maxSSRRoughness).select(reflectivity, 0), roughness)
    });
    sceneMRT.setBlendMode('normal', new THREE.BlendMode(THREE.MaterialBlending));
    sceneMRT.setBlendMode('metalRough', new THREE.BlendMode(THREE.MaterialBlending));
    scenePass.setMRT(sceneMRT);
  }
  if (graphics.ssr) {
    const surface = scenePass.getTextureNode('metalRough');
    const ssrPass = ssr(scenePassColor, scenePass.getTextureNode('depth'), scenePass.getTextureNode('normal'), {
      metalnessNode: surface.r, roughnessNode: surface.g, camera: cameraSystem.camera
    });
    ssrPass.resolutionScale = standard ? 0.5 : compactGraphics ? 0.25 : 0.35;
    ssrPass.blurQuality = 1;
    ssrPass.maxDistance.value = standard ? 42 : 28;
    ssrPass.thickness.value = 0.85;
    ssrPass.quality.value = 0.25;
    ssrPass.binaryRefine = true;
    ssrPass.intensity.value = 0.50;
    ssrPass.screenEdgeFadeBlack = true;
    const mask = surface.r.greaterThan(0).select(smoothstep(0.55, maxSSRRoughness, surface.g).oneMinus(), 0);
    reflections = ssrPass.mul(mask);
  }
  let litColor = scenePassColor;
  if (graphics.gtao) {
    const [{ ao }, { denoise }] = await Promise.all([
      import('three/addons/tsl/display/GTAONode.js'),
      import('three/addons/tsl/display/DenoiseNode.js'),
    ]);
    const depth = scenePass.getTextureNode('depth'), normals = scenePass.getTextureNode('normal');
    const contact = ao(depth, normals, cameraSystem.camera);
    contact.resolutionScale = 0.5;
    contact.samples.value = 12;
    contact.radius.value = 1.65;
    contact.thickness.value = 0.85;
    const filter = denoise(contact.getTextureNode(), depth, normals, cameraSystem.camera);
    filter.radius.value = 3;
    filter.depthPhi.value = 0.35;
    // Both bloom and grading read this mask. Filter it only once at AO resolution.
    const filtered = rtt(filter, null, null, {
      resolutionScale: contact.resolutionScale, format: THREE.RedFormat, type: THREE.UnsignedByteType, depthBuffer: false
    });
    filtered.name = 'aoFilter';
    litColor = scenePassColor.rgb.mul(filtered.r.mul(0.68).add(0.32));
  }
  const colorGrade = scenePass && createPostProcessing(renderer, litColor, reflections, {
    bloomEnabled: graphics.bloom, bloomScale: fast ? 0.35 : 0.5
  });
  const renderPipeline = directRender ? new THREE.DirectRenderPipeline(renderer) : new THREE.RenderPipeline(renderer, colorGrade.outputNode);
  if (directRender) renderer.toneMapping = THREE.ACESFilmicToneMapping;
  const renderScene = () => renderPipeline.render(scene, cameraSystem.camera);

  // 6. Wire UI Controls (Strictly using safe DOM APIs: textContent, classList, addEventListener)
  const modeButtons = document.querySelectorAll('[data-mode]');
  const modes = Array.from(modeButtons, (button) => button.dataset.mode);
  const cameraButtons = document.querySelectorAll('[data-camera]');
  const binocularsButton = document.getElementById('btn-binoculars');
  const binocularsMask = document.getElementById('binoculars-mask');
  let cameraBeforeBinoculars = 'chase';
  const treeQualityButtons = document.querySelectorAll('[data-tree-quality]');
  const environmentButtons = document.querySelectorAll('[data-environment]');
  const environmentLabel = document.getElementById('environment-label');
  const customControls = document.getElementById('environment-custom');
  const photoControls = document.getElementById('environment-photo-scenes');
  const photoSummary = document.getElementById('environment-photo-summary');
  const liveInfo = document.getElementById('environment-live-info');
  const customTime = document.getElementById('environment-time');
  const customSeason = document.getElementById('environment-season');
  const customWeather = document.getElementById('environment-weather');
  const photoScene = document.getElementById('environment-photo');
  const previewInput = document.getElementById('environment-preview');
  const previewStatus = document.getElementById('environment-preview-status');
  const clearPreviewButton = document.getElementById('environment-preview-clear');
  const agenda = document.getElementById('agenda-popover');
  const agendaMonth = document.getElementById('agenda-month');
  const agendaList = document.getElementById('agenda-list');
  let previewInstant = null;
  let customWeatherId = customWeather.value;
  let activityClock, activitySeason, activityWeather, cityActivity, natureState;
  const snowOption = customWeather.querySelector('[value="snow"]');
  customSeason.value = initialTreeSeason;
  const liveClock = document.getElementById('time-live-clock');
  const liveDate = document.getElementById('environment-live-date');
  const localDate = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Europe/Amsterdam', weekday: 'long', day: 'numeric', month: 'long', year: 'numeric',
  });
  const presetClockMinutes = { golden: 17 * 60 + 30, midday: 12 * 60, twilight: 20 * 60 + 30, midnight: 0 };
  let environmentMode;
  let liveTimeTimer;
  let stopWaterLevels;
  const waterStatus = document.getElementById('live-water-status');
  const weatherStatus = document.getElementById('live-weather-status');
  const weatherClock = document.getElementById('live-weather-time');
  const liveWeather = createLiveWeather({
    onChange({ status, current }) {
      weatherClock.hidden = !current;
      weatherClock.textContent = current ? formatWeatherTime(current.observedAt) : '';
      if (current) weatherClock.dateTime = new Date(current.observedAt).toISOString();
      else weatherClock.removeAttribute('datetime');

      if (status === 'loading') weatherStatus.textContent = 'Loading weather…';
      else if (status === 'unavailable') weatherStatus.textContent = 'Weather unavailable · using lighting default';
      else if (status === 'expired') weatherStatus.textContent = 'Weather expired · using lighting default';
      else if (current) {
        const wind = `Wind ${Math.round(current.windSpeed)} km/h at 10 m`;
        const hub = current.turbineWind ? ` · Maanderbroek hubs ${Math.round(current.turbineWind.windSpeed)} km/h` : '';
        weatherStatus.textContent = `${weatherCondition(current.code)} · ${Math.round(current.temperature)} °C · ${wind}${hub}${status === 'stale' ? ' · Stale' : ''}`;
      } else weatherStatus.textContent = '';
    }
  });
  const teleportButtons = document.querySelectorAll('[data-teleport]');
  for (const btn of teleportButtons) {
    if (btn.hidden || !TELEPORT_LOCATIONS[btn.getAttribute('data-teleport')]) {
      btn.hidden = !TELEPORT_LOCATIONS[btn.getAttribute('data-teleport')];
    }
  }
  const hudToggleBtn = document.getElementById('btn-toggle-hud');
  const modeSwitch = document.getElementById('mode-switch');
  touchControls.onAvailabilityChange = () => placeModeIndicator();

  const elFps = document.getElementById('hud-fps');
  const elMode = document.getElementById('hud-active-mode');
  const bikeStyleControl = document.getElementById('bike-style-control');
  const bikeStyleSelect = document.getElementById('bike-style');
  for (const style of EDE_BIKE_STYLES) bikeStyleSelect.add(new Option(style.label, style.id));
  bikeStyleSelect.value = controllerManager.entities.cyclist.bikeStyle;
  bikeStyleSelect.addEventListener('change', () => {
    if (!controllerManager.setBikeStyle(bikeStyleSelect.value)) return;
    if (elMode) elMode.textContent = controllerManager.entities.cyclist.label;
    bikeStyleSelect.blur();
    savePlayerState();
  });
  const elCamera = document.getElementById('hud-active-camera');
  const elSpeed = document.getElementById('hud-speed');
  const elSpeedMeter = document.getElementById('hud-speed-meter');
  const elAltitude = document.getElementById('hud-altitude');
  const elLocation = document.getElementById('hud-location');
  const elControlsHint = document.getElementById('hud-controls-hint');
  const gamepadControls = new GamepadControls(controllerManager, cameraSystem, {
    onCycleMode: (step) => {
      selectMode(modes[(modes.indexOf(controllerManager.activeMode) + step + modes.length) % modes.length]);
    },
    onCycleCamera: cycleCamera,
    onToggleMap: () => mapSystem.toggleFullMap(!mapSystem.isFullMapOpen),
    onCloseMap: () => mapSystem.toggleFullMap(false)
  });

  // Keyboard guide for each mode: [keys, action]
  const controlHints = {
    person: [[['W', 'S'], 'Walk'], [['A', 'D'], 'Turn'], [['Shift'], 'Sprint'], [['Space'], 'Jump'], [['Drag'], 'Orbit']],
    car: [[['W', 'S'], 'Drive / Reverse'], [['A', 'D'], 'Steer'], [['Shift'], 'Boost'], [['B'], 'Horn'], [['Drag'], 'Orbit']],
    cyclist: [[['W', 'S'], 'Pedal / Brake'], [['A', 'D'], 'Lean & Turn'], [['B'], 'Bell'], [['Drag'], 'Orbit']],
    helicopter: [[['W', 'S'], 'Pitch'], [['A', 'D'], 'Yaw'], [['Space', 'E'], 'Ascend'], [['Q', 'C'], 'Descend'], [['Shift'], 'Boost']]
  };
  const topSpeedKmh = { person: 30, car: 130, helicopter: 188 };

  function renderControlHints(mode) {
    if (!elControlsHint) return;
    const items = (controlHints[mode] || []).map(([keys, action]) => {
      const item = document.createElement('span');
      item.className = 'hint';
      for (const key of keys) {
        const kbd = document.createElement('kbd');
        kbd.textContent = key;
        item.appendChild(kbd);
      }
      const label = document.createElement('span');
      label.className = 'hint-label';
      label.textContent = action;
      item.appendChild(label);
      return item;
    });
    elControlsHint.replaceChildren(...items);
  }

  // The taxi-yellow pill under the selected mode glides from button to button
  function placeModeIndicator() {
    const active = modeSwitch ? modeSwitch.querySelector('.mode-btn.active') : null;
    if (!active) return;
    modeSwitch.style.setProperty('--ind-x', `${active.offsetLeft}px`);
    modeSwitch.style.setProperty('--ind-w', `${active.offsetWidth}px`);
  }

  function selectMode(mode) {
    if (!modes.includes(mode)) return;
    controllerManager.setMode(mode);
    mode = controllerManager.activeMode;
    touchControls.setMode(mode);
    gamepadControls.reset();
    modeButtons.forEach((btn) => {
      btn.classList.toggle('active', btn.getAttribute('data-mode') === mode);
    });
    document.body.dataset.mode = mode;
    bikeStyleControl.hidden = mode !== 'cyclist';
    touchBikeBell.hidden = mode !== 'cyclist' && mode !== 'cargobike';
    binocularsButton.hidden = mode !== 'person';
    if (mode !== 'person' && cameraSystem.activePresetId === 'binoculars') {
      selectCamera(cameraBeforeBinoculars, true);
    }
    placeModeIndicator();
    const ent = controllerManager.getActiveEntity();
    if (elMode) elMode.textContent = ent.label;
    renderControlHints(mode);

    // If currently on a static scenic camera, switch to 3rd-Person Chase so user sees their selected character/vehicle
    const currentCam = cameraSystem.getActivePreset();
    if (currentCam.category !== 'follow') {
      selectCamera('chase', false);
    }
  }

  function selectCamera(camId, snap = false) {
    const previous = cameraSystem.activePresetId;
    if (!cameraSystem.setCameraPreset(camId, snap)) return;
    const binoculars = camId === 'binoculars';
    if (binoculars && previous !== camId) cameraBeforeBinoculars = previous;
    binocularsButton.setAttribute('aria-pressed', String(binoculars));
    binocularsMask.hidden = !binoculars;
    spotting.setActive(binoculars);
    if (!binoculars) renderer.toneMappingExposure = 1;
    cameraButtons.forEach((btn) => {
      btn.classList.toggle('active', btn.getAttribute('data-camera') === camId);
    });
    const preset = cameraSystem.getActivePreset();
    if (elCamera) elCamera.textContent = preset.name;
  }

  function toggleBinoculars() {
    if (controllerManager.activeMode !== 'person' || mapSystem.isFullMapOpen) return;
    selectCamera(cameraSystem.activePresetId === 'binoculars' ? cameraBeforeBinoculars : 'binoculars', true);
  }

  // Steps through CAMERA_PRESETS (V / Shift+V, and the arrows either side of the camera name)
  function cycleCamera(step) {
    const n = CAMERA_PRESETS.length;
    const current = cameraSystem.activePresetId === 'binoculars' ? cameraBeforeBinoculars : cameraSystem.activePresetId;
    const idx = CAMERA_PRESETS.findIndex((p) => p.id === current);
    selectCamera(CAMERA_PRESETS[(idx + step + n) % n].id, true);
  }

  const previewingDate = () => environmentMode === 'custom' && previewInstant !== null;

  function refreshCityActivity() {
    activityWeather = liveWeather.activityWeather;
    cityActivity = createEdeCityActivity(activityClock, {
      calendar: environmentMode === 'live' || previewingDate(),
      season: activitySeason,
      daylight: lightingSystem.sky.sunPosition.value.y > 0,
      ...activityWeather,
    });
    const year = Number(cityActivity.date.slice(0, 4));
    const presetDay = TREE_SEASONS[activitySeason]?.day;
    const date = cityActivity.calendar || presetDay == null ? cityActivity.date
      : new Date(Date.UTC(year, 0, 1 + presetDay)).toISOString().slice(0, 10);
    const skyElevation = THREE.MathUtils.radToDeg(Math.asin(lightingSystem.sky.sunPosition.value.y));
    const sunElevation = !cityActivity.calendar && lightingSystem.activePresetId === 'twilight' &&
      lightingSystem.presetSunElevation === undefined ? -3 : skyElevation;
    const temperature = liveWeather.activeReading?.temperature ??
      (activitySeason === 'summer' ? 21 : activitySeason === 'winter' ? -4 : 12);
    natureState = {
      ...cityActivity, date, month: Number(date.slice(5, 7)), sunElevation,
      daylight: sunElevation > 0, temperature, windSpeed: liveWeather.windReading?.windSpeed,
      windGusts: liveWeather.windReading?.windGusts, cloudCover: liveWeather.windReading?.cloudCover,
      storm: liveWeather.windReading?.code >= 95,
      bloom: natureState?.date === date ? natureState.bloom : edeFlowerBloom(date),
    };
  }

  function applyDatedEnvironment(date) {
    const { from, to, weight } = lightingSystem.applyLive(date);
    colorGrade?.applyBlend(from, to, weight);
    if (treeSeasonsEnabled) setTreeSeason('today', date);
    activityClock = localClock(date.getTime() / 1000);
    activitySeason = seasonPresetFor(date);
    const minute = Math.floor(activityClock.seconds / 60);
    decorations.update(activityClock.date);
    landmarks.setMillLighting(activityClock.date, minute);
    landmarks.setClockMinutes(minute);
    refreshAdCampaign(activityClock.date);
    liveClock.textContent = formatEdeTime(date);
    liveClock.dateTime = date.toISOString();
    liveClock.title = localDate.format(date);
    refreshCityActivity();
  }

  function refreshLiveTime() {
    const now = new Date();
    applyDatedEnvironment(now);
    liveDate.textContent = localDate.format(now);
    liveDate.dateTime = liveClock.dateTime;
    liveWeather.refreshPhotoEffects();
    if (!document.hidden) {
      liveTimeTimer = setTimeout(refreshLiveTime, 60000 - Date.now() % 60000);
    }
  }

  function setPresetActivity(time, season) {
    activityClock = { date: localClock(Date.now() / 1000).date, seconds: presetClockMinutes[time] * 60 };
    activitySeason = season;
    refreshCityActivity();
  }

  function applyEnvironmentTime(time, sunElevation) {
    lightingSystem.applyPreset(time, false, sunElevation);
    colorGrade?.applyPreset(lightingSystem.activePresetId);
    landmarks.setClockMinutes(presetClockMinutes[lightingSystem.activePresetId]);
  }

  function applyEnvironmentSeason(season) {
    if (treeSeasonsEnabled) setTreeSeason(season);
    decorations.update(undefined, season);
    landmarks.setMillLighting(undefined, undefined, season);
  }

  function applyCustomWeather(season) {
    snowOption.disabled = snowOption.hidden = season !== 'winter';
    const effectiveWeather = snowOption.disabled && customWeatherId === 'snow' ? 'default' : customWeatherId;
    if (!previewingDate()) customWeatherId = effectiveWeather;
    customWeather.value = effectiveWeather;
    liveWeather.setPreset(effectiveWeather, season, { preview: previewingDate() });
  }

  function applyCustomEnvironment() {
    const preview = previewingDate();
    customTime.disabled = customSeason.disabled = preview;
    clearPreviewButton.hidden = !preview;
    environmentLabel.textContent = preview ? 'Preview' : 'Environment';
    liveClock.hidden = !preview;
    if (preview) {
      applyCustomWeather(seasonPresetFor(previewInstant));
      applyDatedEnvironment(previewInstant);
      return;
    }
    liveClock.textContent = '';
    liveClock.removeAttribute('datetime');
    liveClock.removeAttribute('title');
    applyEnvironmentTime(customTime.value);
    applyEnvironmentSeason(customSeason.value);
    applyCustomWeather(customSeason.value);
    setPresetActivity(customTime.value, customSeason.value);
    refreshAdCampaign(activityClock.date);
  }

  function previewDateTime(value) {
    const date = parseAmsterdamPreview(value);
    if (!date) {
      previewStatus.textContent = 'Choose a valid Amsterdam date and time. The clocks skip an hour in spring.';
      return false;
    }
    previewInstant = date;
    previewInput.value = value;
    previewStatus.textContent = `${localDate.format(date)} at ${formatEdeTime(date)} in Ede`;
    if (environmentMode === 'custom') applyCustomEnvironment();
    else selectEnvironment('custom');
    return true;
  }

  function clearDatePreview() {
    previewInstant = null;
    previewInput.value = '';
    previewStatus.textContent = '';
    if (environmentMode === 'custom') applyCustomEnvironment();
  }

  function applyPhotoScene() {
    const photo = PHOTO_WEATHER_PRESETS[photoScene.value];
    applyEnvironmentTime(photo.time, photo.sunElevation);
    applyEnvironmentSeason(photo.season);
    liveWeather.setPreset(photoScene.value, photo.season);
    setPresetActivity(photo.time, photo.season);
    refreshAdCampaign(activityClock.date);
    photoSummary.textContent = `${TREE_SEASONS[photo.season].label} · ${photo.summary}`;
  }

  function updateWaterLevels(levels) {
    cityGrid.setWaterLevels(levels);
    const liveCount = levels.filter(level => level.publishedAt !== null).length;
    waterStatus.textContent = liveCount ? `Frankeneng water · ${liveCount}/${levels.length} gauges live`
      : 'Frankeneng water · reference levels';
  }

  function selectEnvironment(mode) {
    if (mode === environmentMode) return;
    const photo = mode === 'photo';
    const photoChanged = photo || environmentMode === 'photo';
    environmentMode = mode;
    clearTimeout(liveTimeTimer);
    const live = mode === 'live';
    setPressed(environmentButtons, 'environment', mode);
    customControls.hidden = mode !== 'custom';
    photoControls.hidden = !photo;
    liveInfo.hidden = !live;
    environmentLabel.textContent = live ? 'Live' : 'Environment';
    liveClock.hidden = !live;
    liveWeather.setEnabled(live);
    if (photoChanged) liveWeather.resetEffects();
    if (live) {
      refreshLiveTime();
      waterStatus.hidden = cityGrid.waterLevels.length === 0;
      if (!waterStatus.hidden && !fixedStep) stopWaterLevels = watchFrankenengLevels(updateWaterLevels);
    } else {
      liveClock.textContent = '';
      liveClock.removeAttribute('datetime');
      stopWaterLevels?.();
      stopWaterLevels = undefined;
      if (cityGrid.waterLevels.length) updateWaterLevels(resolveFrankenengLevels());
      if (photo) applyPhotoScene();
      else applyCustomEnvironment();
    }
  }

  function selectTime(timeId) {
    if (timeId === 'live') return selectEnvironment('live');
    customTime.value = Object.hasOwn(presetClockMinutes, timeId) ? timeId : 'golden';
    clearDatePreview();
    if (environmentMode !== 'custom') selectEnvironment('custom');
  }

  document.addEventListener('visibilitychange', () => {
    if (environmentMode !== 'live') return;
    clearTimeout(liveTimeTimer);
    if (!document.hidden) refreshLiveTime();
  });
  window.addEventListener('pagehide', event => {
    if (event.persisted) return;
    clearTimeout(liveTimeTimer);
    liveWeather.setEnabled(false);
    stopWaterLevels?.();
  });

  // Popovers (native [popover]: light dismiss & Esc for free) open against the control that toggles them: data-anchor
  // names the element they sit above / below, data-align the one whose right edge they line up with
  const popovers = document.querySelectorAll('.popover[popover]');
  const supportsPopover = typeof HTMLElement.prototype.togglePopover === 'function';
  function closePopovers() {
    if (!supportsPopover) return;
    popovers.forEach((pop) => {
      if (pop.matches(':popover-open')) pop.hidePopover();
    });
  }
  popovers.forEach((pop) => {
    const invoker = document.querySelector(`[popovertarget="${pop.id}"]`);
    pop.addEventListener('beforetoggle', (e) => {
      const open = e.newState === 'open';
      if (invoker) invoker.classList.toggle('is-open', open);
      if (!open) return;
      const anchor = document.getElementById(pop.dataset.anchor) || invoker;
      const align = document.getElementById(pop.dataset.align) || invoker;
      if (!anchor || !align) return;
      const r = anchor.getBoundingClientRect();
      const spaceAbove = Math.max(0, r.top - 20);
      const spaceBelow = Math.max(0, window.innerHeight - r.bottom - 20);
      let above = pop.dataset.side === 'above';
      // The camera control moves to the top on touch screens; open toward the available space.
      if ((above ? spaceAbove : spaceBelow) < 160) above = spaceAbove > spaceBelow;
      pop.style.right = `${Math.max(8, window.innerWidth - align.getBoundingClientRect().right)}px`;
      if (above) {
        pop.style.top = 'auto';
        pop.style.bottom = `${window.innerHeight - r.top + 8}px`;
        pop.style.maxHeight = `${spaceAbove}px`;
      } else {
        pop.style.bottom = 'auto';
        pop.style.top = `${r.bottom + 8}px`;
        pop.style.maxHeight = `${spaceBelow}px`;
      }
    });
  });

  const viewingDeck = landmarks.platforms.find(platform => platform.id === 'valenberg-deck');
  const spotting = createWildlifeSpotting({
    hasLineOfSight: (from, to) => controllerManager.hasLineOfSight(from, to),
    canVisit: ({ landmark, viewpoint, town }) => (viewpoint || TELEPORT_LOCATIONS[landmark]) && (!compactGraphics || town)
      && (landmark !== 'valenberg' || viewingDeck),
    onPreview({ landmark, viewpoint, preview, heading, pitch = 0 }) {
      customWeatherId = 'clear';
      previewDateTime(preview);
      // Start on the viewing platform above the trees along the approach.
      const { x, z, y } = viewpoint ?? (landmark === 'valenberg' ? valenbergViewpoint(viewingDeck) : TELEPORT_LOCATIONS[landmark]);
      teleportTo(x, z, heading, y ?? null, null, 'person');
      wildlife.resetEncounters();
      selectCamera('binoculars', true);
      cameraSystem.binocularPitch = pitch;
      closePopovers();
    },
  });

  const agendaDate = new Intl.DateTimeFormat('en-GB', {
    day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC',
  });
  const monthLabel = new Intl.DateTimeFormat('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' });
  agendaMonth.addEventListener('change', () => {
    for (const row of agendaList.children) {
      row.hidden = Boolean(agendaMonth.value) && row.dataset.month !== agendaMonth.value;
    }
    agendaList.scrollTop = 0;
  });
  agenda.addEventListener('beforetoggle', ({ newState }) => {
    if (newState !== 'open') return;
    const { date, seconds } = localClock(Date.now() / 1000);
    const events = upcomingEdeEvents(date, Math.floor(seconds / 60));
    const months = new Set(events.map(event => event.start.slice(0, 7)));
    agendaMonth.replaceChildren(new Option('All months', ''));
    for (const month of months) {
      agendaMonth.add(new Option(monthLabel.format(new Date(`${month}-01T00:00:00Z`)), month));
    }
    agendaMonth.hidden = months.size < 2;
    agendaList.replaceChildren();
    agendaList.scrollTop = 0;
    if (!events.length) {
      const empty = document.createElement('li');
      empty.textContent = 'No upcoming events in the calendar.';
      agendaList.append(empty);
    }
    for (const event of events) {
      const row = document.createElement('li');
      row.dataset.month = event.start.slice(0, 7);
      const title = document.createElement('h3');
      title.textContent = event.title;
      const detail = document.createElement('p');
      const start = new Date(`${event.start}T00:00:00Z`);
      const end = new Date(`${event.end}T00:00:00Z`);
      const dates = event.start === event.end ? agendaDate.format(start) : agendaDate.formatRange(start, end);
      const hours = event.hours ? ` · ${event.hours.map(clockTime).join('–')}` : '';
      detail.textContent = `${dates}${hours} · ${event.location}`;
      const source = document.createElement('a');
      source.href = event.source;
      source.target = '_blank';
      source.rel = 'noopener noreferrer';
      source.textContent = 'Event details';
      source.setAttribute('aria-label', `Event details for ${event.title}, ${dates}`);
      const preview = document.createElement('button');
      preview.type = 'button';
      preview.className = 'pop-item';
      preview.textContent = 'Preview';
      preview.setAttribute('aria-label', `Preview ${event.title}, ${dates}`);
      preview.addEventListener('click', () => {
        const minute = edeEventPreviewMinute(event);
        if (!previewDateTime(`${event.start}T${clockTime(minute)}`)) return;
        const destination = TELEPORT_LOCATIONS[event.teleport];
        if (destination && containsPlayablePoint(destination.x, destination.z)) teleportToLandmark(event.teleport);
        else previewStatus.textContent += ' · Venue is outside the loaded map';
        closePopovers();
      });
      const actions = document.createElement('div');
      actions.className = 'agenda-actions';
      actions.append(source, preview);
      row.append(title, detail, actions);
      agendaList.append(row);
    }
  });

  for (const button of document.querySelectorAll('[data-graphics-quality]')) {
    const quality = button.dataset.graphicsQuality;
    if (appleMobile && quality === 'compact') {
      button.remove(); // Fast already uses this profile on iOS.
      continue;
    }
    const active = quality === graphics.quality;
    button.classList.toggle('active', active);
    button.setAttribute('aria-pressed', String(active));
    button.addEventListener('click', () => {
      if (active) return closePopovers();
      const url = new URL(window.location.href);
      url.searchParams.set('quality', quality);
      window.location.assign(url);
    });
  }

  function setPressed(buttons, key, value) {
    for (const button of buttons) {
      const active = button.dataset[key] === value;
      button.classList.toggle('active', active);
      button.setAttribute('aria-pressed', String(active));
    }
  }
  function selectTreeQuality(quality) {
    treeField.setQuality(quality);
    setPressed(treeQualityButtons, 'treeQuality', quality);
  }
  function selectTreeSeason(season) {
    if (season === 'today') return selectEnvironment('live');
    if (TREE_SEASONS[season]?.day == null) return;
    customSeason.value = season;
    clearDatePreview();
    if (environmentMode !== 'custom') selectEnvironment('custom');
  }
  setPressed(treeQualityButtons, 'treeQuality', treeQuality);
  for (const button of environmentButtons) button.addEventListener('click', () => selectEnvironment(button.dataset.environment));
  customTime.addEventListener('change', () => {
    if (environmentMode === 'custom') selectTime(customTime.value);
  });
  customSeason.addEventListener('change', () => {
    if (environmentMode === 'custom') selectTreeSeason(customSeason.value);
  });
  customWeather.addEventListener('change', () => {
    if (environmentMode !== 'custom') return;
    customWeatherId = customWeather.value;
    applyCustomWeather(activitySeason);
    refreshCityActivity();
  });
  document.getElementById('environment-preview-apply').addEventListener('click', () => previewDateTime(previewInput.value));
  previewInput.addEventListener('keydown', event => {
    if (event.key === 'Enter') previewDateTime(previewInput.value);
  });
  clearPreviewButton.addEventListener('click', clearDatePreview);
  photoScene.addEventListener('change', () => {
    if (environmentMode !== 'photo') return;
    applyPhotoScene();
    liveWeather.resetEffects();
    refreshCityActivity();
  });
  for (const button of treeQualityButtons) button.addEventListener('click', () => {
    selectTreeQuality(button.dataset.treeQuality);
    closePopovers();
  });

  modeButtons.forEach((btn) => {
    btn.addEventListener('click', () => {
      selectMode(btn.getAttribute('data-mode'));
    });
  });

  cameraButtons.forEach((btn) => {
    btn.addEventListener('click', () => {
      selectCamera(btn.getAttribute('data-camera'), true);
      closePopovers();
    });
  });

  binocularsButton.addEventListener('click', toggleBinoculars);
  const camPrevBtn = document.getElementById('cam-prev');
  const camNextBtn = document.getElementById('cam-next');
  if (camPrevBtn) camPrevBtn.addEventListener('click', () => cycleCamera(-1));
  if (camNextBtn) camNextBtn.addEventListener('click', () => cycleCamera(1));

  // A mouse click mustn't leave the focus on a HUD button, or Space (jump / ascend) and Enter would press it again
  document.addEventListener('click', (e) => {
    const btn = e.target instanceof Element ? e.target.closest('button') : null;
    if (btn && e.detail > 0) btn.blur();
  });

  // Where you are: the place's name over its street corner, drawn as a pair of NYC street-name signs
  const roadNames = new Set(ROADS.map((r) => r.name));
  const placeNames = new Set(NYC_LANDMARKS.map((l) => l.name));
  let locationText = '';
  function renderLocation(label) {
    if (!elLocation || label === locationText) return;
    locationText = label;
    let place = '';
    let streets = label;
    const split = label.indexOf(' · ');
    if (split >= 0) {
      place = label.slice(0, split);
      streets = label.slice(split + 3);
    } else if (placeNames.has(label) || (!label.includes(' & ') && !roadNames.has(label))) {
      place = label;
      streets = '';
    }
    const nodes = [];
    if (place) {
      const el = document.createElement('div');
      el.className = 'location-place';
      el.textContent = place;
      nodes.push(el);
    }
    if (streets) {
      const row = document.createElement('div');
      row.className = 'location-signs';
      if (streets.startsWith('near ')) {
        streets = streets.slice(5);
        const near = document.createElement('span');
        near.className = 'location-near';
        near.textContent = 'near';
        row.appendChild(near);
      }
      for (const name of streets.split(' & ')) {
        const sign = document.createElement('span');
        sign.className = 'street-sign';
        sign.textContent = name;
        row.appendChild(sign);
      }
      nodes.push(row);
    }
    elLocation.replaceChildren(...nodes);
  }

  function teleportTo(x, z, heading = Math.PI, altitude = null, focus = null, mode = controllerManager.activeMode) {
    const previousMode = controllerManager.activeMode;
    const destination = controllerManager.teleportActiveTo(x, z, heading, altitude, mode);
    if (controllerManager.activeMode !== previousMode) selectMode(controllerManager.activeMode);
    touchControls.reset();
    gamepadControls.reset();
    cameraSystem.resetForTeleport(focus && {
      x: focus.x, y: terrainHeightAt(focus.x, focus.z) + focus.height, z: focus.z, offset: focus.offset
    });
    selectCamera('chase', true);
    mapSystem.waypoint = {
      x: destination.x,
      z: destination.z,
      name: getLocationLabel(destination.x, destination.z)
    };
    return destination;
  }

  function teleportToLandmark(key) {
    const loc = TELEPORT_LOCATIONS[key];
    if (!loc) return;
    const fly = loc.focus && controllerManager.activeMode === 'helicopter';
    const x = fly ? loc.x - Math.sin(loc.heading) * 52 : loc.x;
    const z = fly ? loc.z - Math.cos(loc.heading) * 52 : loc.z;
    const destination = teleportTo(x, z, loc.heading, fly ? terrainHeightAt(x, z) + 65 : null, loc.focus);
    if (key === 'oudekerk' && lightingSystem.activePresetId !== 'midnight') {
      setTimeout(() => audioSystem.chimeCarillon('quarter'), 450);
    }
    return destination;
  }

  const mapSystem = new NYCMapSystem({
    treeAI, treeTypes,
    controllerManager,
    cameraSystem,
    trafficSystem,
    allBlocks: cityBlocks.allBlocks,
    onToggle: (open) => {
      controllerManager.resetInput();
      touchControls.setEnabled(!open);
      gamepadControls.setEnabled(!open);
      const mapHint = document.getElementById('fullmap-hover-info');
      if (open && touchControls.available && mapHint) {
        mapHint.textContent = 'Tap to teleport · Drag to pan · Use + / − to zoom';
      }
    },
    onTeleport: teleportTo,
    onLandmark: teleportToLandmark,
    onWalkStart: (x, z, heading) => {
      teleportTo(x, z, heading, null, null, 'person');
    }
  });

  teleportButtons.forEach((btn) => {
    btn.addEventListener('click', () => {
      teleportToLandmark(btn.getAttribute('data-teleport'));
      closePopovers();
    });
  });

  const openMapBtn = document.getElementById('btn-open-map');
  if (openMapBtn) openMapBtn.addEventListener('click', () => mapSystem.toggleFullMap(true));

  const debugMode = query.get('debug') === '1';
  const showLanesOnStart = query.get('laneDebug') === 'on';
  const showBgtOnStart = query.get('bgtDebug') === 'on';
  const showControlsOnStart = query.get('trafficDebug') === 'on';
  const travelModes = [
    ['foot', 'btn-walking-paths', query.get('walkDebug') === 'on'],
    ['bikes', 'btn-cycling-paths', query.get('bikeDebug') === 'on'],
    ['mountainBikes', 'btn-mtb-paths', query.get('mtbDebug') === 'on'],
  ];
  const travelDebug = [];
  let laneDebug, controlDebug, bgtDebug;
  if (showLanesOnStart || showBgtOnStart || showControlsOnStart || travelModes.some(([, , on]) => on) || (supportsPopover && debugMode)) {
    const [{ createTrafficLaneDebug, createActiveTravelDebug }, { createTrafficControlDebug }, { createBgtDebug }] = await Promise.all([
      import('./ede-traffic-lane-debug.js?v=20261229-lane-alignment'), import('./ede-traffic-control-debug.js'), import('./ede-bgt-debug.js')
    ]);
    const bgtButton = document.getElementById('btn-bgt-paving');
    bgtDebug = createBgtDebug(scene, getEdeRoadSurfaces().surfaces, terrainHeightAt, nearby =>
      bgtButton.classList.toggle('no-paths', !nearby));
    laneDebug = createTrafficLaneDebug(scene, trafficSystem);
    controlDebug = createTrafficControlDebug(scene, trafficSystem, {
      camera: cameraSystem.camera, canvas: renderer.domElement,
      panel: document.getElementById('traffic-debug-panel'), marker: document.getElementById('traffic-debug-marker'),
      inspector: document.getElementById('traffic-debug-inspector'), hint: document.getElementById('traffic-debug-hint')
    });
    function bindOverlay(id, overlay, initial) {
      const button = document.getElementById(id);
      function select(value) {
        overlay.setEnabled(value);
        button.classList.toggle('active', value);
        button.setAttribute('aria-pressed', String(value));
      }
      select(initial);
      button.addEventListener('click', () => select(button.getAttribute('aria-pressed') !== 'true'));
      return select;
    }
    bindOverlay('btn-traffic-lanes', laneDebug, showLanesOnStart);
    const selectPaving = bindOverlay('btn-bgt-paving', bgtDebug, showBgtOnStart);
    const selectPaths = {};
    for (const [mode, id, initial] of travelModes) {
      const button = document.getElementById(id);
      if (!trafficSystem.network.activeTravel?.[mode]) {
        button.disabled = true;
        continue;
      }
      const overlay = createActiveTravelDebug(scene, trafficSystem, mode, nearby =>
        button.classList.toggle('no-paths', !nearby), bgtDebug);
      travelDebug.push(overlay);
      selectPaths[mode] = bindOverlay(id, overlay, initial);
    }
    bgtButton.addEventListener('click', () => {
      for (const overlay of travelDebug) overlay.invalidate();
    });
    document.getElementById('btn-bgt-roundabout').addEventListener('click', () => {
      const x = -1301.3, z = 3225.3, y = terrainHeightAt(x, z);
      selectPaving(true);
      selectPaths.foot?.(true);
      selectPaths.bikes?.(true);
      cameraSystem.fixedPos = new THREE.Vector3(x, y + 100, z + 1);
      cameraSystem.fixedLook = new THREE.Vector3(x, y, z);
      selectCamera('fixed', true);
      closePopovers();
    });
    const selectControls = bindOverlay('btn-traffic-controls', controlDebug, showControlsOnStart);
    document.getElementById('btn-traffic-junction').addEventListener('click', () => {
      const x = -1694, z = 1891, y = terrainHeightAt(x, z);
      selectControls(true);
      cameraSystem.fixedPos = new THREE.Vector3(x + 5, y + 74, z + 42);
      cameraSystem.fixedLook = new THREE.Vector3(x, y, z + 4);
      selectCamera('fixed', true);
      closePopovers();
    });
    if (supportsPopover) document.getElementById('btn-crossing-debug').hidden = false;
  }
  if (supportsPopover && debugMode) {
    const { mountCrossingTeleports } = await import('./ede-crossing-debug.js');
    const teleports = document.getElementById('crossing-debug-teleports');
    teleports.hidden = false;
    mountCrossingTeleports(teleports, (mode, x, z, heading, altitude) => {
      teleportTo(x, z, heading, altitude, null, mode);
      closePopovers();
    });
  }

  if (hudToggleBtn) {
    hudToggleBtn.addEventListener('click', () => {
      document.body.classList.toggle('hud-minimized');
      const isMin = document.body.classList.contains('hud-minimized');
      hudToggleBtn.setAttribute('aria-pressed', String(isMin));
      hudToggleBtn.setAttribute('aria-label', isMin ? 'Show HUD' : 'Hide HUD');
      hudToggleBtn.title = isMin ? 'Show the HUD [H]' : 'Clean view: hide the HUD [H]';
      if (isMin) closePopovers();
    });
  }

  // Global keyboard shortcuts for modes (1-4), cameras (V / 6-0), and HUD (H)
  window.addEventListener('keydown', (e) => {
    if (isTypingInField(e)) return;
    switch (e.code) {
      case 'Digit1':
        selectMode('person');
        break;
      case 'Digit2':
        selectMode('cyclist');
        break;
      case 'Digit3':
        selectMode('car');
        break;
      case 'Digit4':
        selectMode('helicopter');
        break;
      case 'Digit6':
        selectCamera('action', true);
        break;
      case 'Digit7':
        selectCamera('pov', true);
        break;
      case 'Digit8':
        selectCamera('fifthAve', true);
        break;
      case 'Digit9':
        selectCamera('timesSquare', true);
        break;
      case 'Digit0':
        selectCamera('chryslerGCT', true);
        break;
      case 'KeyV':
        cycleCamera(e.shiftKey ? -1 : 1);
        break;
      case 'KeyH':
        if (hudToggleBtn) hudToggleBtn.click();
        break;
      case 'KeyN':
        if (!e.repeat && !e.metaKey && !e.ctrlKey && !e.altKey) audioSystem.setEnabled(!audioSystem.enabled);
        break;
      case 'KeyB':
        if (!e.repeat && !e.metaKey && !e.ctrlKey && !e.altKey && !mapSystem.isFullMapOpen) {
          if (controllerManager.activeMode === 'person') {
            if (!e.shiftKey) toggleBinoculars();
          } else {
            audioSystem.soundPlayerSignal(controllerManager.getActiveEntity());
          }
        }
        break;
      case 'ShiftLeft':
      case 'ShiftRight':
        if (cameraSystem.activePresetId === 'binoculars') toggleBinoculars();
        break;
    }
  });

  window.addEventListener('resize', () => {
    cameraSystem.onResize(window.innerWidth, window.innerHeight);
    renderer.setSize(window.innerWidth, window.innerHeight);
    placeModeIndicator();
    if (mapSystem.isFullMapOpen) {
      mapSystem.resizeFullCanvas();
      mapSystem.renderFullMap();
    }
  });

  // Initialize the UI and chase camera around the restored player, or the default taxi on a first visit.
  selectMode(controllerManager.activeMode);
  selectCamera('chase', true);
  posters?.updateView(cameraSystem.camera.position);
  decorations.updateView(cameraSystem.camera.position);
  selectTime('golden');
  // the web fonts change the buttons' widths once they arrive
  if (document.fonts) document.fonts.ready.then(placeModeIndicator);
  markInit('ui');

  // Compile shaders behind the loading screen. Overlapping compileAsync() jobs keep compilation moving
  // while individual jobs yield to the browser.
  const compilePool = appleBrowser ? 2 : 16;
  async function precompileShaders(warmWholeScene) {
    await showLoadingStage('Preparing graphics…');
    // An empty frame first: it sets up the post-processing chain, which configures the scene pass's render target
    // (MSAA samples, depth format), so the pipelines compiled below are the very ones the scene pass asks for
    scene.visible = false;
    renderScene();
    scene.visible = true;
    markInit('postFX');

    // Every visible object with frustum culling off (like the warm-up frame, see the loop). Plain meshes that share
    // a material share its shader, so one job compiles them in turn (the first build serves the rest); every
    // instanced mesh gets a build of its own unless its chunks share a pipeline
    const culled = [];
    const jobs = [];
    const jobByMaterial = new Map();
    const pipelines = new Set();
    const camera = cameraSystem.camera;
    camera.updateMatrixWorld();
    const startupView = new THREE.Frustum().setFromProjectionMatrix(
      new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse),
      camera.coordinateSystem, camera.reversedDepth);
    scene.traverseVisible((o) => {
      if (!o.isMesh && !o.isLine && !o.isPoints && !o.isSprite) return;
      if (!warmWholeScene && !o.layers.test(camera.layers)) return;
      if (o.frustumCulled) {
        if (!warmWholeScene && !(o.isSprite ? startupView.intersectsSprite(o) : startupView.intersectsObject(o))) return;
        culled.push(o);
        o.frustumCulled = false;
      }
      // Use the first visible chunk: the original representative may be in an inactive tree cell. Shadow stand-ins
      // only draw in the shadow maps (the warm-up frame compiles those).
      if (o.userData.shadowProxy) return;
      const pipeline = o.userData.sharesPipelineWith || o;
      if (pipelines.has(pipeline)) return;
      pipelines.add(pipeline);
      if (o.isInstancedMesh || Array.isArray(o.material)) {
        jobs.push([o]);
        return;
      }
      let job = jobByMaterial.get(o.material);
      if (!job) {
        job = [];
        jobByMaterial.set(o.material, job);
        jobs.push(job);
      }
      job.push(o);
    });

    await showLoadingStage('Preparing scene materials…');
    setLoadingProgress(0);
    renderer.setRenderTarget(scenePass.renderTarget);
    renderer.setMRT(sceneMRT);
    const listener = new AbortController();
    const compile = async (object) => {
      // Each compile starts in a task of its own: compileAsync() keeps one precompilation state on the renderer,
      // which must not be mid-step for two of them in the same microtask checkpoint
      await nextTask();
      if (listener.signal.aborted) return;
      try {
        await renderer.compileAsync(object, cameraSystem.camera, scene);
      } catch (e) {
        console.warn('[compile]', e); // the warm-up frame compiles it instead
      }
    };
    let next = 0;
    let done = 0;
    const worker = async () => {
      while (!listener.signal.aborted && next < jobs.length) {
        const job = jobs[next++];
        for (const object of job) {
          if (listener.signal.aborted) return;
          await compile(object);
        }
        done++;
        setLoadingProgress(done / jobs.length);
      }
    };
    // A lost device can leave the browser's shader completion query pending.
    try {
      if (renderer.backend.gl?.isContextLost()) throw new Error('WebGL context lost before shader compilation');
      const device = renderer.backend.device;
      const lost = device ? device.lost.then(({ message }) => {
        throw new Error(message || 'WebGPU device lost during shader compilation');
      }) : new Promise((_, reject) => {
        renderer.domElement.addEventListener('webglcontextlost', () => {
          reject(new Error('WebGL context lost during shader compilation'));
        }, { signal: listener.signal });
      });
      await Promise.race([Promise.all(Array.from({ length: compilePool }, worker)), lost]);
    } finally {
      listener.abort();
      renderer.setMRT(null);
      renderer.setRenderTarget(null);
      for (const o of culled) o.frustumCulled = true;
    }
  }

  const camera = cameraSystem.camera;
  const updateRenderView = () => updateViewRange(camera, renderer.domElement.height,
    terrainHeightAt(camera.position.x, camera.position.z), compactGraphics);
  cameraSystem.update(0, 0);
  const initialView = updateRenderView();
  await showLoadingStage('Preparing your starting area…');
  while (cityGrid.pavingTiles.update(cameraSystem.camera.position, 140)) {
    await (cityGrid.pavingTiles.pendingWork() ?? nextTask());
  }
  if (EDE_DATA.meta.fullMunicipality) expansionCulling?.update(camera, initialView);
  roadFurniture?.update(cameraSystem.camera, 0.25, lightingSystem.uNightFactor.value);
  markInit('local paving');

  // The full municipality would submit distant geometry before the player sees it.
  const canPrecompile = !compactGraphics && !appleMobile && (!appleBrowser || !renderer.backend.isWebGPUBackend);
  const warmWholeScene = canPrecompile && !appleBrowser && !EDE_DATA.meta.fullMunicipality;
  if (canPrecompile) {
    const restoreTreeWarmup = treeField.prepareWarmup();
    const aerialShell = cityBlocks.group.children.find(object => object.userData.aerialBuildingProxy);
    const shellWasVisible = aerialShell?.visible;
    if (aerialShell) aerialShell.visible = true;
    try {
      await precompileShaders(warmWholeScene);
    } finally {
      if (aerialShell) aerialShell.visible = shellWasVisible;
      restoreTreeWarmup();
    }
    markInit('compile');
  }
  await showLoadingStage('Preparing your first view…');

  // 6. Animation Loop
  let lastTime = performance.now();
  let elapsed = 0;
  let trafficClock = 0;
  let frameCount = 0;
  let fpsTimer = 0;
  let nextPlayerSave = 0;
  let nextAdCheck = 0;
  let warmedUp = false; // see the first frame below
  const municipalWarning = document.getElementById('municipal-warning');
  const municipalStatus = document.getElementById('municipal-warning-status');
  let outsideMunicipality = false;

  if (elFps) elFps.textContent = '60';

  function updateFrame(now) {
    const rawDt = (now - lastTime) * 0.001;
    lastTime = now;
    profiler?.beginFrame(now);
    const dt = fixedStep ? 1 / 60 : Math.min(Math.max(rawDt, 0.001), 0.05);
    elapsed += dt;

    // Update 3rd-person controllers, camera, signals, traffic & vehicle collisions, building LODs, and dynamic shadow focus
    gamepadControls.update(dt);
    controllerManager.update(dt, elapsed, cameraSystem.activePresetId === 'binoculars');
    cameraSystem.update(dt, elapsed);
    const renderView = updateRenderView();
    bgtDebug?.update(camera.position);
    laneDebug?.update(camera.position);
    for (const overlay of travelDebug) overlay.update(camera.position);
    terrainTiles?.update(camera, renderView);
    bgtWorld?.updateMastLod(cameraSystem.camera, renderer.domElement.height);
    if (warmedUp) landmarks.updateMastLod(cameraSystem.camera, renderer.domElement.height, lightingSystem.uNightFactor.value);
    profiler?.stage('Player, camera and terrain');
    if (warmedUp) cityGrid.pavingTiles.update(camera.position,
      THREE.MathUtils.clamp(900 * renderView.detailScale, 220, compactGraphics ? 550 : 1200));
    profiler?.stage('Paving tiles');
    if (activityWeather !== liveWeather.activityWeather) refreshCityActivity();
    if (trafficUpdates) {
      trafficClock += dt;
      const railTime=Date.now()/1000;
      trainSystem?.update(dt,cameraSystem.currentPos,railTime);
      levelCrossings?.update(dt,railTime);
      streetDetails.signalClock.value = trafficClock;
      liveSignalVisuals?.update(dt, trafficClock, Date.now(), {
        sunElevationY: lightingSystem.sky.sunPosition.value.y,
        nightFactor: lightingSystem.uNightFactor.value,
        trafficDemand: roadTraffic.profile,
      });
      profiler?.stage('Rail and signals');
      trafficSystem.update(dt, trafficClock, cameraSystem.currentPos, controllerManager.getActiveEntity(),
        controllerManager.activeMode, cameraSystem.camera, liveWeather.trafficCondition, cityActivity,
        trainSystem?.headlightSources, liveWeather.spreaderMode);
      profiler?.stage('Traffic simulation');
      highwayTraffic.update(dt, cameraSystem.camera, controllerManager.getActiveEntity(), controllerManager.activeMode);
    }
    profiler?.stage('Ambient highways');
    controlDebug?.update(camera.position);
    if (warmedUp || compactGraphics) landmarks.update(cameraSystem.camera.position);
    if (warmedUp) {
      bagBuildings?.userData.update?.(camera, renderView.detailScale);
      exteriorBag?.update(cameraSystem.camera);
      murals.update(cameraSystem.camera.position, now);
    }
    cityBlocks.update(cameraSystem.currentPos.x, cameraSystem.currentPos.z);
    profiler?.stage('Buildings, façades and murals');
    if (graphics.vegetation) {
      forestCanopy?.update(camera, treeField, renderView);
      profiler?.stage('Woodland canopy');
      treeField.update(camera, {
        renderer, deltaMs: rawDt * 1000, viewportHeight: renderer.domElement.height,
        groundHeight: camera.position.y - renderView.altitude,
        canopyRevision: forestCanopy?.stats.revision,
      });
    }
    profiler?.stage('Vegetation');
    if (!document.hidden && now >= nextPlayerSave) {
      savePlayerState();
      nextPlayerSave = now + 5000;
    }
    if (cityBlocks.updateLights) cityBlocks.updateLights(cameraSystem.camera);
    if (streetDetails.update) streetDetails.update(cameraSystem.camera, fixedStep ? dt : Math.max(0, rawDt));
    if (now >= nextAdCheck) {
      nextAdCheck = now + 30000;
      const date = localClock(Date.now() / 1000).date;
      if (!previewingDate()) {
        refreshAdCampaign(date);
        if (environmentMode !== 'live' && date !== activityClock.date) {
          activityClock = { ...activityClock, date };
          refreshCityActivity();
        }
      }
    }
    posters?.updateView(cameraSystem.camera.position);
    decorations.updateView(cameraSystem.camera.position);
    if (warmedUp) parcelTiles?.update(cameraSystem.camera.position, now);
    if (parcelTiles) profiler?.stage('Parcel tiles');
    const weatherEffects = liveWeather.update(dt);
    setEdeSportsIceCover(weatherEffects.rinkIce);
    const cameraPosition = cameraSystem.camera.position;
    sportActivity?.update(dt, cameraPosition, cityActivity, weatherEffects);
    const playerPosition = controllerManager.getActiveEntity().position;
    wildflowers?.update(cameraPosition, natureState, playerPosition);
    if (warmedUp && fields) {
      fields.update(camera, natureState?.date, renderView);
      profiler?.stage('Crops and wildflower fields');
    }
    wildlife.update(dt, cameraPosition, natureState);
    if (cameraSystem.activePresetId === 'binoculars') {
      // Boost the view through the lenses in fading light without changing scene lighting.
      renderer.toneMappingExposure = 1 + 10 * (1 - THREE.MathUtils.smoothstep(lightingSystem.sky.sunPosition.value.y, -.06, .105));
      spotting.update(dt, camera, wildlife.targets,
        document.hidden || mapSystem.isFullMapOpen || document.body.classList.contains('hud-minimized'));
    }
    markets.update(dt, cameraPosition, cityActivity);
    fountains.update(dt, camera, cityActivity, weatherEffects, cityGrid.waterLevels);
    centrum.update(dt, cameraPosition, natureState);
    const windReading = liveWeather.windReading;
    const windDt = fixedStep ? dt : THREE.MathUtils.clamp(rawDt, 0, 0.25);
    updateSceneWind(windDt, weatherEffects.windX, weatherEffects.windZ);
    landmarks.updateWind(windDt, windReading);
    kiteFlyers.update(windDt, cameraSystem.camera.position, windReading, cityActivity);
    lightingSystem.update(cameraSystem.currentPos, weatherEffects, now / 1000);
    bgtWorld?.updateWind(windDt, liveWeather.turbineWind, now / 1000, lightingSystem.uNightFactor.value);
    precipitation.update(dt, cameraSystem.camera, weatherEffects);
    profiler?.stage('Lighting and weather');
    const { x: playerX, z: playerZ } = playerPosition;
    const outside = !containsPlayablePoint(playerX, playerZ);
    if (outside !== outsideMunicipality) {
      outsideMunicipality = outside;
      municipalWarning.hidden = !outside;
      municipalStatus.textContent = outside ? 'You are outside Gemeente Ede, in the travel area.' : 'You are back inside Gemeente Ede.';
    }
    mapSystem.update();
    audioSystem.update(dt, elapsed, cameraSystem.camera, lightingSystem.activePresetId === 'midnight', {
      windSpeed: windReading?.windSpeed,
      turbineWindSpeed: liveWeather.turbineWind?.windSpeed,
      wildlifeSources: wildlife.soundSources,
      market: markets.audioSource ?? centrum.audioSource,
      flowingWater: fountains.audioSource,
      guitar: centrum.guitar,
      bellPreviewTime: previewingDate() ? previewInstant.getTime() : null
    });
    profiler?.stage('Map and audio');
    if (warmedUp || !warmWholeScene) {
      expansionCulling?.update(camera, renderView);
      updateSceneCulling(cameraSystem.camera.position, lightingSystem.uNightFactor.value);
    }
    // Traffic collisions can move the player after controller updates; finalize moving hierarchies here.
    for (const root of dynamicRoots) root.updateMatrixWorld();
    profiler?.stage('Visibility and transforms');
    const vehicle = controllerManager.getActiveEntity();
    roadFurniture?.update(cameraSystem.camera, dt, lightingSystem.uNightFactor.value,
      vehicle.headLights ?? (vehicle.headLight ? [vehicle.headLight] : null),
      trafficSystem.group.visible ? trafficSystem.headlights : null);
    profiler?.stage('Road furniture');

    // Render frame via TSL RenderPipeline (SSR + Bloom)
    if (!warmedUp && warmWholeScene) {
      // First frame = pipeline warm-up behind the loading screen, for what precompileShaders() can't reach (the shadow
      // map passes): with frustum culling off, every visible material's pipelines compile now instead of stalling the
      // first time the camera turns towards it (one chunk / shadow stand-in per shared pipeline is enough)
      const restoreTreeShadows = treeField.prepareWarmup();
      const culled = [];
      const pipelines = new Set();
      scene.traverseVisible((o) => {
        const pipeline = o.userData.sharesPipelineWith || o;
        if (pipelines.has(pipeline)) return;
        pipelines.add(pipeline);
        if (o.frustumCulled) {
          culled.push(o);
          o.frustumCulled = false;
        }
      });
      try {
        renderScene();
      } finally {
        restoreTreeShadows();
        for (const o of culled) o.frustumCulled = true;
      }
      markInit('warmup');
    }
    // Compile both landmark meshes behind the loader, then choose the first visible LOD.
    if (!warmedUp) {
      landmarks.updateMastLod(cameraSystem.camera, renderer.domElement.height, lightingSystem.uNightFactor.value);
    }
    return rawDt;
  }

  function finishFrame(rawDt) {
    profiler?.stage('Render submission');
    profiler?.endFrame();
    if (!warmedUp) {
      warmedUp = true;
      markInit('firstFrame');
    }

    // Telemetry uses wall time, not the clamped simulation step, so slow frames and high-refresh displays report
    // their actual frame rate (updates DOM every 250ms).
    frameCount++;
    fpsTimer += Math.max(0, rawDt);
    if (fpsTimer >= 0.25) {
      const currentFps = Math.round(frameCount / fpsTimer);
      frameCount = 0;
      fpsTimer = 0;

      const activeEnt = controllerManager.getActiveEntity();
      const mode = controllerManager.activeMode;
      const kmh = Math.round(Math.abs(activeEnt.speed) * 3.6);
      const altitudeM = Math.max(0, Math.round(activeEnt.position.y - terrainHeightAt(activeEnt.position.x, activeEnt.position.z)));

      if (elFps) {
        elFps.textContent = String(currentFps);
        elFps.className = currentFps >= 50 ? 'fps-ok' : currentFps >= 30 ? 'fps-warn' : 'fps-bad';
      }
      if (elSpeed) elSpeed.textContent = String(kmh);
      if (elSpeedMeter) {
        const topSpeed = topSpeedKmh[mode] ?? controllerManager.getBikeTopSpeedKmh();
        elSpeedMeter.style.transform = `scaleX(${Math.min(1, kmh / topSpeed)})`;
      }
      document.body.classList.toggle('is-boosting', controllerManager.keys.boost && kmh > 0);
      if (elAltitude) elAltitude.textContent = altitudeM.toLocaleString('nl-NL');
      // The street corner of the player on the follow cameras, of the camera itself on the scenic ones
      const where = cameraSystem.getActivePreset().category === 'follow' ? activeEnt.position : cameraSystem.currentPos;
      renderLocation(getLocationLabel(where.x, where.z));
    }
  }

  function drawFrame(now) {
    const rawDt = updateFrame(now);
    renderScene();
    finishFrame(rawDt);
  }

  // Route first-frame failures through the startup retry UI and stop drawing on a failed device.
  let startFirstFrame;
  const firstFrame = new Promise(resolve => { startFirstFrame = resolve; });
  await renderer.setAnimationLoop(now => {
    if (initTimings) startFirstFrame(now);
    else drawFrame(now);
  });
  try {
    const rawDt = updateFrame(await firstFrame);
    if (directRender) {
      setLoadingProgress(0);
      await renderCompactFirstView(scene, camera, renderer.backend.gl, renderScene, setLoadingProgress);
    } else renderScene();
    finishFrame(rawDt);
    if (renderer.backend.gl?.isContextLost()) throw new Error('WebGL context lost during startup');
    const device = renderer.backend.device;
    if (device) {
      // A saved helicopter can see a new set of terrain and shaders as soon as it turns.
      if (canPrecompile && terrainTiles && controllerManager.activeMode === 'helicopter' && initialView.altitude > 40) {
        await showLoadingStage('Preparing your aerial view…');
        const rotation = camera.quaternion.clone();
        const up = new THREE.Vector3(0, 1, 0);
        const yaw = new THREE.Quaternion();
        try {
          for (let i = 1; i < 6; i++) {
            camera.quaternion.copy(rotation).premultiply(yaw.setFromAxisAngle(up, i * Math.PI / 3));
            camera.updateMatrixWorld();
            terrainTiles.update(camera, initialView);
            renderScene();
            await nextTask();
          }
        } finally {
          camera.quaternion.copy(rotation);
          camera.updateMatrixWorld();
        }
        terrainTiles.update(camera, initialView);
        renderScene();
        markInit('aerial warmup');
      }
      await Promise.race([
        device.queue.onSubmittedWorkDone(),
        device.lost.then(({ message }) => { throw new Error(message || 'WebGPU device lost during startup'); }),
      ]);
    }
  } catch (error) {
    await renderer.setAnimationLoop(null);
    throw error;
  }
  markInit('gpu');
  console.log(`[init] ${initTimings.join(', ')}`);
  // Spike test hooks (tools/probe.mjs, evidence screenshots)
  window.__slopwaw = {
    ready: true, firstFrameAt: performance.now(), init: initTimings.join(', '),
    backend,
    scene, renderer, cameraSystem, controllerManager, TELEPORT_LOCATIONS, trafficSystem, trainSystem, levelCrossings,
    graphics,
    perf: profiler && {
      report: profiler.report, reset: profiler.reset,
      setTrafficUpdates(enabled) { trafficUpdates = Boolean(enabled); },
      setTrafficDraw,
      setBuildingDetail: bagBuildings?.userData.setEnabled,
      setMurals: murals.setEnabled,
      setTreeQuality: selectTreeQuality,
      setTreeSeason: selectTreeSeason,
    },
    terrainTiles: terrainTiles?.stats,
    pavingTiles: cityGrid.pavingTiles.stats,
    exteriorBag: exteriorBag?.stats,
    expansionCulling: expansionCulling?.stats,
    roadFurniture: roadFurniture?.stats,
    forestCanopy: forestCanopy?.stats,
    fields,
    treeAI, treeStats: treeField.stats, lidarTrees: lidar?.stats, streetClearance: streetClearance?.stats,
    treeInventory: {
      source: loadedTrees?.inventory ?? 'osm', records: cityGrid.group.userData.treeInventory,
      mapped: cityGrid.group.userData.mappedTrees, procedural: cityGrid.group.userData.proceduralWoodlandTrees,
      canopyCells: loadedTrees?.canopyDensity?.size ?? 0,
    },
    get treeSeason() { return treeSeasonsEnabled ? getTreeSeason() : 'off'; },
    get environment() { return environmentMode; },
    get activity() { return cityActivity; },
    get advertisingDate() { return adDate; },
    sportActivity,
    previewDateTime, clearDatePreview,
    get weather() { return liveWeather.state; }, wildlife, wildflowers, markets, centrum, habitatAt,
    get natureState() { return natureState; }, streetFeatures, importedDetail, parcelTiles: parcelTiles?.stats, murals: murals.statistics,
    get waterLevels() { return cityGrid.waterLevels; },
    waterWorks: waterWorks?.userData.counts, fountains,
    teleport: teleportToLandmark,
    teleportXZ(x, z, heading = 0) { return teleportTo(x, z, heading); },
    mode(m) { selectMode(m); },
    camera(id) { selectCamera(id, true); },
    time(id) { selectTime(id); },
    setCamera(px, py, pz, tx, ty, tz) {
      cameraSystem.fixedPos = new THREE.Vector3(px, py, pz); cameraSystem.fixedLook = new THREE.Vector3(tx, ty, tz);
      selectCamera('fixed', true);
    },
    info() { return renderer.info ? { calls: renderer.info.render.drawCalls, triangles: renderer.info.render.triangles } : null; },
  };
  initTimings = null;
  if (loadingOverlay) loadingOverlay.classList.add('hidden');
  startup.complete();
  audioSystem.ready = true;
  setLoadingProgress(1);
}
