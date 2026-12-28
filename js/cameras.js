import * as THREE from 'three/webgpu';
import { LANDMARK_SITES } from './city-config.js';
import { terrainHeightAt } from './terrain.js';
import { constrainEdeCamera } from './ede-grade.js';

// js/cameras.js
// Multi-camera system supporting Third-Person Chase (with mouse/touch orbit + zoom),
// Low-Angle Action Cam, POV/Cockpit Cam, 7 Ede Architectural Cameras, and Auto-Director Drone.

// Landmark name, camera offset (east, height, south) and target height in metres.
const SCENIC_VIEWS = {
  centralPark: ['Proosdijpark', 105, 38, 115, 5],
  fifthAve: ['Oude Kerk', 78, 32, 68, 14],
  timesSquare: ['Marktplein', -49, 36, 74, 4],
  chryslerGCT: ['Station Ede-Wageningen', 125, 40, -115, 10],
  observatory: ['Station Ede Centrum', 225, 145, 185, 15],
  bryantPark: ['Raadhuis Ede', -105, 36, 85, 7],
  waterfront: ['Huis Kernhem', -115, 31, 45, 6]
};

const CAMERA_PRESETS = [
  { id: 'chase',       name: '3rd-Person Chase',         short: 'Chase',       category: 'follow', fov: 56 },
  { id: 'action',      name: 'Low-Angle Action',         short: 'Action',      category: 'follow', fov: 60 },
  { id: 'pov',         name: 'First-Person / Cockpit',   short: 'POV / Dash',  category: 'follow', fov: 68 },
  { id: 'centralPark', name: 'Proosdijpark', short: 'Proosdijpark',  category: 'scenic', fov: 52 },
  { id: 'fifthAve',    name: 'Oude Kerk', short: 'Oude Kerk',     category: 'scenic', fov: 48 },
  { id: 'timesSquare', name: 'Marktplein', short: 'Marktplein',    category: 'scenic', fov: 58 },
  { id: 'chryslerGCT', name: 'Station Ede-Wageningen', short: 'Ede-Wageningen',    category: 'scenic', fov: 50 },
  { id: 'observatory', name: 'Ede Centrum from Above', short: 'Ede Centrum',   category: 'scenic', fov: 52 },
  { id: 'bryantPark',  name: 'Raadhuis Ede', short: 'Raadhuis',   category: 'scenic', fov: 52 },
  { id: 'waterfront',  name: 'Huis Kernhem', short: 'Huis Kernhem',     category: 'scenic', fov: 46 },
  { id: 'fixed',       name: 'Test camera',              short: 'Test',        category: 'scenic', fov: 55 },
  { id: 'drone',       name: 'Auto-Director Aerial',     short: 'Director',    category: 'scenic', fov: 50 }
];

const BINOCULARS = { id: 'binoculars', name: 'Binoculars', category: 'follow', fov: 16 };

class CameraSystem {
  constructor(domElement, controllerManager) {
    this.domElement = domElement;
    this.controllerManager = controllerManager;

    this.camera = new THREE.PerspectiveCamera(
      56,
      window.innerWidth / window.innerHeight,
      0.35,
      60000 // at 1:1 the boroughs & harbor run out ~20-40 km to the fogged horizon (reversed float depth keeps precision)
    );

    this.activePresetId = 'chase';
    this.orbitYawOffset = 0.0;
    this.orbitPitchOffset = 0.09;
    this.zoomMultiplier = 1.0;
    this.isDragging = false;
    this.userOrbitTimer = 0;

    this.currentPos = new THREE.Vector3(0, 10, 380);
    this.currentLookAt = new THREE.Vector3(0, 8, 440);
    this.initialized = false;

    // Follow cameras (chase / action) are smoothed relative to the followed entity, see update()
    this.followEntity = null;
    this.followOffset = new THREE.Vector3();
    this.followLookOffset = new THREE.Vector3();
    this.followBaseY = 0;
    this.smoothedSpeed = 0;
    this.teleportFocus = null;
    this._desiredPos = new THREE.Vector3();
    this._desiredLook = new THREE.Vector3();

    this.bindPointerControls();
  }

  bindPointerControls() {
    const canvas = this.domElement;
    const pointers = new Map();
    canvas.style.touchAction = 'none';

    canvas.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || pointers.size >= 2) return;
      // Only two touch pointers may share a gesture; mouse and pen drags stay independent.
      if (pointers.size && (e.pointerType !== 'touch' || pointers.values().next().value.type !== 'touch')) return;
      e.preventDefault();
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY, type: e.pointerType });
      canvas.setPointerCapture(e.pointerId);
      this.isDragging = true;
      this.userOrbitTimer = 4.0;
    });

    canvas.addEventListener('pointermove', (e) => {
      const pointer = pointers.get(e.pointerId);
      if (!pointer) return;
      e.preventDefault();
      const dx = e.clientX - pointer.x;
      const dy = e.clientY - pointer.y;
      const pair = pointers.size === 2 ? [...pointers.values()] : null;
      const previousDistance = pair ? Math.hypot(pair[0].x - pair[1].x, pair[0].y - pair[1].y) : 0;
      pointer.x = e.clientX;
      pointer.y = e.clientY;

      if (pair && this.activePresetId !== BINOCULARS.id) {
        const distance = Math.hypot(pair[0].x - pair[1].x, pair[0].y - pair[1].y);
        if (previousDistance > 1 && distance > 1) {
          this.zoomMultiplier = Math.max(0.45, Math.min(2.4, this.zoomMultiplier * previousDistance / distance));
        }
      } else if (!pair) {
        const sensitivity = this.activePresetId === BINOCULARS.id ? 0.3 : 1;
        this.orbitYawOffset -= dx * 0.0065 * sensitivity;
        this.adjustPitch(dy * 0.005 * sensitivity);
      }
      this.userOrbitTimer = 4.0;
    });

    const releasePointer = (id) => {
      if (!pointers.delete(id)) return;
      this.isDragging = pointers.size > 0;
      if (canvas.hasPointerCapture(id)) canvas.releasePointerCapture(id);
    };
    for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
      canvas.addEventListener(type, (e) => releasePointer(e.pointerId));
    }
    const clearPointers = () => {
      for (const id of pointers.keys()) releasePointer(id);
    };
    this._clearPointers = clearPointers;
    window.addEventListener('blur', clearPointers);
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) clearPointers();
    });

    canvas.addEventListener('wheel', (e) => {
      e.preventDefault();
      if (this.activePresetId === BINOCULARS.id) return;
      this.zoomMultiplier = Math.max(0.45, Math.min(2.4, this.zoomMultiplier + e.deltaY * 0.001));
    }, { passive: false });
  }

  setCameraPreset(presetId, snapImmediately = false) {
    const preset = presetId === BINOCULARS.id && this.controllerManager.getActiveEntity().type === 'person'
      ? BINOCULARS : CAMERA_PRESETS.find((p) => p.id === presetId);
    if (!preset) return false;
    if (preset === BINOCULARS && this.activePresetId !== BINOCULARS.id) {
      this.binocularPitch = Math.atan2(18 * Math.sin(this.orbitPitchOffset) - 1.5, 40);
    }
    this.activePresetId = preset.id;
    this.camera.fov = preset.fov;
    this.camera.updateProjectionMatrix();
    if (snapImmediately) {
      this.initialized = false;
    }
    return true;
  }

  applyGamepadInput(lookX, lookY, zoom, dt) {
    if (!(dt > 0) || !Number.isFinite(dt)) return;
    const binoculars = this.activePresetId === BINOCULARS.id;
    if (!binoculars && this.activePresetId !== 'chase' && this.activePresetId !== 'pov') return;
    // First-person views use the orbit angles. Chase also adjusts the camera distance.
    if (this.activePresetId !== 'chase') zoom = 0;
    if (!lookX && !lookY && !zoom) return;
    const sensitivity = binoculars ? 0.3 : 1;
    this.orbitYawOffset -= lookX * 2.0 * dt * sensitivity;
    this.adjustPitch(lookY * 1.25 * dt * sensitivity);
    this.zoomMultiplier = Math.max(0.45, Math.min(2.4, this.zoomMultiplier + zoom * 0.9 * dt));
    this.userOrbitTimer = 4.0;
  }

  adjustPitch(delta) {
    // Follow birds overhead without carrying steep angles into the chase camera.
    if (this.activePresetId === BINOCULARS.id) {
      this.binocularPitch = Math.max(-1.54, Math.min(1.54, this.binocularPitch + delta));
    } else {
      this.orbitPitchOffset = Math.max(-0.32, Math.min(0.68, this.orbitPitchOffset + delta));
    }
  }

  resetOrbit() {
    this.orbitYawOffset = 0;
    this.orbitPitchOffset = 0.09;
    this.binocularPitch = 0;
    this.zoomMultiplier = 1;
    this.userOrbitTimer = 0;
  }

  resetForTeleport(point = null) {
    // Arrive with a fresh chase view, without carrying a previous drive or gesture into the destination.
    this._clearPointers();
    this.isDragging = false;
    this.resetOrbit();
    this.smoothedSpeed = 0;
    this.followEntity = null;
    this.followOffset.set(0, 0, 0);
    this.followLookOffset.set(0, 0, 0);
    this.followBaseY = 0;
    this.teleportFocus = point && { point, entity: this.controllerManager.getActiveEntity() };
    this.setCameraPreset('chase', true);
  }

  getActivePreset() {
    if (this.activePresetId === BINOCULARS.id) return BINOCULARS;
    return CAMERA_PRESETS.find((p) => p.id === this.activePresetId) || CAMERA_PRESETS[0];
  }

  onResize(width, height) {
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
  }

  update(dt, elapsed) {
    const entity = this.controllerManager.getActiveEntity();
    const desiredPos = this._desiredPos;
    const desiredLook = this._desiredLook;
    const binoculars = this.activePresetId === BINOCULARS.id;

    if (this.userOrbitTimer > 0 && !this.isDragging) {
      this.userOrbitTimer = Math.max(0, this.userOrbitTimer - dt);
    }

    if (!binoculars && !this.isDragging && this.userOrbitTimer <= 0 && Math.abs(entity.speed) > 0.5) {
      this.orbitYawOffset -= Math.round(this.orbitYawOffset / (Math.PI * 2)) * (Math.PI * 2);
      this.orbitYawOffset += (0.0 - this.orbitYawOffset) * (1 - Math.exp(-dt * 2.2));
    }

    // The follow cameras pull back with speed, eased so that they drift back as the entity speeds up (and in as it
    // slows down); speedLag is about how far their former world-space smoothing left them trailing at 60 FPS
    this.smoothedSpeed += (Math.abs(entity.speed) - this.smoothedSpeed) * (1 - Math.exp(-dt * 3.0));
    const speedLag = this.smoothedSpeed * 0.1;

    if (this.teleportFocus && (this.teleportFocus.entity !== entity ||
        this.activePresetId !== 'chase' || this.userOrbitTimer > 0 || Math.abs(entity.speed) > 0.5)) {
      this.teleportFocus = null;
    }
    const totalYaw = entity.heading + this.orbitYawOffset;

    switch (this.activePresetId) {
      case 'chase': {
        const dist = entity.chaseDistance * this.zoomMultiplier * (1 + Math.min(0.25, this.smoothedSpeed * 0.01));
        const height = entity.chaseHeight * this.zoomMultiplier + Math.sin(this.orbitPitchOffset) * dist * 0.85;
        const horizDist = Math.cos(this.orbitPitchOffset) * dist + speedLag;

        desiredPos.set(
          entity.position.x - Math.sin(totalYaw) * horizDist,
          entity.position.y + height,
          entity.position.z - Math.cos(totalYaw) * horizDist
        );

        const lookUpBias = entity.type === 'helicopter' ? 0.2 : entity.type === 'car' ? 0.52 : entity.type === 'cargobike' ? 0.8 : 1.55;
        const lookAhead = entity.type === 'cargobike' ? 0.35 : 5.2;
        desiredLook.set(
          entity.position.x + Math.sin(entity.heading) * lookAhead,
          entity.position.y + entity.cameraTargetOffset.y + lookUpBias,
          entity.position.z + Math.cos(entity.heading) * lookAhead
        );
        if (this.teleportFocus) {
          const { x, y, z, offset } = this.teleportFocus.point;
          desiredLook.set(x, y, z);
          if (offset) {
            desiredPos.x += offset[0];
            desiredPos.z += offset[1];
          }
        }
        break;
      }

      case 'action': {
        const sideOffset = entity.type === 'car' ? 2.65 : (entity.type === 'helicopter' ? 4.2 : 0.95);
        const backDist = (entity.type === 'car' ? 3.6 : (entity.type === 'helicopter' ? 8.5 : 2.8)) + speedLag;
        const lowY = entity.type === 'helicopter' ? entity.position.y + 1.2 : entity.position.y + 0.92;

        desiredPos.set(
          entity.position.x - Math.sin(entity.heading) * backDist + Math.cos(entity.heading) * sideOffset,
          lowY,
          entity.position.z - Math.cos(entity.heading) * backDist - Math.sin(entity.heading) * sideOffset
        );
        desiredLook.set(
          entity.position.x + Math.sin(entity.heading) * 3.2,
          entity.position.y + 1.05,
          entity.position.z + Math.cos(entity.heading) * 3.2
        );
        break;
      }

      case 'binoculars':
      case 'pov': {
        let fwdOffset = 0.35;
        let eyeY = 1.68;
        if (entity.type === 'car') {
          fwdOffset = 0.55;
          eyeY = 1.52;
        } else if (entity.type === 'cyclist') {
          fwdOffset = 0.35;
          eyeY = 1.55;
        } else if (entity.type === 'cargobike') {
          fwdOffset = -0.5;
          eyeY = 1.55;
        } else if (entity.type === 'helicopter') {
          fwdOffset = 1.65;
          eyeY = 1.65;
        }

        desiredPos.set(
          entity.position.x + Math.sin(entity.heading) * fwdOffset,
          entity.position.y + eyeY,
          entity.position.z + Math.cos(entity.heading) * fwdOffset
        );
        if (binoculars) {
          const sway = Math.min(Math.abs(entity.speed), 1.5) * 0.002;
          const yaw = totalYaw + Math.sin(elapsed * 8) * sway;
          const pitch = this.binocularPitch - Math.sin(elapsed * 16) * sway;
          const reach = 40 * Math.cos(pitch);
          desiredLook.set(desiredPos.x + Math.sin(yaw) * reach, desiredPos.y - 40 * Math.sin(pitch),
            desiredPos.z + Math.cos(yaw) * reach);
        } else {
          desiredLook.set(
            entity.position.x + Math.sin(totalYaw) * 40,
            entity.position.y + eyeY + Math.sin(-this.orbitPitchOffset) * 18 + 1.5,
            entity.position.z + Math.cos(totalYaw) * 40
          );
        }
        break;
      }

      case 'fixed': {
        // Spike test camera: window.__slopwaw.setCamera(px, py, pz, tx, ty, tz)
        desiredPos.copy(this.fixedPos || desiredPos);
        desiredLook.copy(this.fixedLook || desiredLook);
        break;
      }

      case 'drone': {
        const angle = elapsed * 0.07 + 0.65;
        const radius = 720.0 + Math.sin(elapsed * 0.23) * 140.0;
        const alt = 330.0 + Math.cos(elapsed * 0.19) * 90.0;
        const x = Math.cos(angle) * radius, z = Math.sin(angle) * radius;
        desiredPos.set(x, alt + terrainHeightAt(x, z), z);
        desiredLook.set(0, 25 + terrainHeightAt(0, 0), 0);
        break;
      }

      default: {
        const [name, dx, y, dz, targetY] = SCENIC_VIEWS[this.activePresetId];
        const { x, z } = LANDMARK_SITES[name];
        const sway = Math.sin(elapsed * 0.22) * 1.5;
        const px = x + dx + sway, pz = z + dz;
        desiredPos.set(px, y + terrainHeightAt(px, pz), pz);
        desiredLook.set(x, targetY + terrainHeightAt(x, z), z);
      }
    }

    const orbitFollow = this.activePresetId === 'chase' || this.activePresetId === 'action';
    if (orbitFollow) {
      const clearance = this.activePresetId === 'chase' ? 0.65 : 0.55;
      constrainEdeCamera(entity, desiredPos, clearance);
    }
    if (!this.initialized || this.activePresetId === 'pov' || binoculars) {
      this.currentPos.copy(desiredPos);
      this.currentLookAt.copy(desiredLook);
      this.initialized = true;
      this.followEntity = null; // the follow cameras re-anchor from here
    } else if (orbitFollow) {
      // Smoothed in the followed entity's frame rather than in world space. A world-space follower trails a moving
      // target by a distance that depends on the frame time (about speed x dt), so with uneven frame times the camera
      // surged back and forth behind an accelerating or fast car. Relative to the entity a steady drive keeps the
      // camera steady, while turns, orbit drags, zoom & the speed pull-back are still eased. The entity's height is
      // eased in world space (curbs, park lawns, jumps, the helicopter climbing).
      if (this.followEntity !== entity) {
        // preset or mode switch: start from where the camera is and glide over to the new framing
        this.followEntity = entity;
        this.followBaseY = entity.position.y;
        this.followOffset.subVectors(this.currentPos, entity.position);
        this.followLookOffset.subVectors(this.currentLookAt, entity.position);
      }
      const k = 1 - Math.exp(-dt * 8.5);
      this.followBaseY += (entity.position.y - this.followBaseY) * k;
      this.followOffset.lerp(desiredPos.sub(entity.position), k);
      this.followLookOffset.lerp(desiredLook.sub(entity.position), k);
      this.currentPos.set(entity.position.x, this.followBaseY, entity.position.z).add(this.followOffset);
      this.currentLookAt.set(entity.position.x, this.followBaseY, entity.position.z).add(this.followLookOffset);
    } else {
      this.followEntity = null;
      const k = 1 - Math.exp(-dt * 8.5);
      this.currentPos.lerp(desiredPos, k);
      this.currentLookAt.lerp(desiredLook, k);
    }

    if (this.activePresetId !== 'fixed') {
      constrainEdeCamera(entity, this.currentPos);
    }
    this.camera.position.copy(this.currentPos);
    this.camera.lookAt(this.currentLookAt);
  }
}

export { CAMERA_PRESETS, CameraSystem };
