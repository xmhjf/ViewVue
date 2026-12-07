import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { acceleratedRaycast, computeBoundsTree, disposeBoundsTree } from 'three-mesh-bvh';

// Enable BVH-accelerated raycasting globally for instant picking on huge models
THREE.BufferGeometry.prototype.computeBoundsTree = computeBoundsTree;
THREE.BufferGeometry.prototype.disposeBoundsTree = disposeBoundsTree;
THREE.Mesh.prototype.raycast = acceleratedRaycast;

const DISCIPLINE_PALETTE = {
  Piping: 0x38bdf8,
  Equipment: 0x34d399,
  Structure: 0xf97316,
  Cableway: 0xa78bfa,
  Supports: 0xfacc15,
};

/**
 * High-Performance Navisworks-Grade Three.js 3D Scene Manager.
 *
 * Features:
 *  - Batched (discipline × material) BufferGeometries (~40-80 draw calls for huge models)
 *  - O(1) faceIndex -> vueObjectId picking with exact SmartPlant 3D coordinate readout
 *  - Real-time 6-plane Section Box clipping
 *  - Clash dual-color (Red/Green) highlight + Dim Others + auto-focus
 *  - Multi-object Selection Set highlight
 *  - Perspective / Orthographic camera toggle
 *  - Orbit & First-Person Walk/Fly navigation (WASD + Q/E + Shift)
 *  - Appearance Profiler (by-discipline color override & reset)
 *  - On-demand rendering with 2D projected HUD label/pin synchronization
 */
export class SceneManager {
  constructor(container, callbacks = {}) {
    this.container = container;
    this.callbacks = callbacks;

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x0f141c);

    const w = container.clientWidth || 800;
    const h = container.clientHeight || 600;
    this.aspect = w / h;

    this.perspCamera = new THREE.PerspectiveCamera(45, this.aspect, 0.05, 5000);
    this.perspCamera.position.set(45, 35, 45);

    this.orthoSize = 25;
    this.orthoCamera = new THREE.OrthographicCamera(
      -this.orthoSize * this.aspect,
      this.orthoSize * this.aspect,
      this.orthoSize,
      -this.orthoSize,
      -2000,
      5000
    );
    this.camera = this.perspCamera;
    this.projection = 'perspective';

    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      stencil: true,
      powerPreference: 'high-performance',
      preserveDrawingBuffer: true,
    });
    this.renderer.setSize(w, h);
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.5));
    container.appendChild(this.renderer.domElement);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.1;
    this.controls.screenSpacePanning = true;
    this.controls.maxDistance = 4000;

    this._setupLights();
    this._setupHelpers();

    // Model root (SmartPlant Z-up -> Three.js Y-up)
    this.modelGroup = new THREE.Group();
    this.modelGroup.rotation.x = -Math.PI / 2;
    this.scene.add(this.modelGroup);

    this.clippingPlanes = [];

    this.highlightMaterial = this._makeOverlayMat(0x38bdf8, 0x0284c7);
    this.clashMatA = this._makeOverlayMat(0xef4444, 0xb91c1c);
    this.clashMatB = this._makeOverlayMat(0x22c55e, 0x15803d);

    this.overlayGroup = new THREE.Group();
    this.modelGroup.add(this.overlayGroup);

    this.vueData = null;
    this.batches = [];
    this.lineBatches = [];
    this.objectSlices = new Map();
    this.hiddenPositionBackups = new Map();
    this.disciplineHidden = new Set();
    this.useTwoLevelPicking = false;
    this.pickableMeshes = [];
    this.selectedId = null;
    this.renderMode = 'shaded';
    this.dimOthersActive = false;
    this.modelBounds = new THREE.Box3();
    this.drawCallCount = 0;

    // Navigation mode: 'orbit' | 'walk'
    this.navMode = 'orbit';
    this.pressedKeys = new Set();

    this.raycaster = new THREE.Raycaster();
    this.pointer = new THREE.Vector2();
    this._pointerDownPos = { x: 0, y: 0 };

    this._needsRender = true;
    this._dampingFrames = 0;

    this._bindEvents();
    this._loop();
  }

  _makeOverlayMat(color, emissive) {
    return new THREE.MeshPhongMaterial({
      color,
      emissive,
      emissiveIntensity: 0.65,
      shininess: 60,
      side: THREE.DoubleSide,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
      clippingPlanes: this.clippingPlanes,
    });
  }

  _setupLights() {
    const hemi = new THREE.HemisphereLight(0xdbeafe, 0x1e293b, 0.95);
    hemi.position.set(0, 100, 0);
    this.scene.add(hemi);

    const dir1 = new THREE.DirectionalLight(0xffffff, 1.05);
    dir1.position.set(80, 120, 60);
    this.scene.add(dir1);

    const dir2 = new THREE.DirectionalLight(0x93c5fd, 0.5);
    dir2.position.set(-70, 50, -80);
    this.scene.add(dir2);

    const ambient = new THREE.AmbientLight(0xffffff, 0.25);
    this.scene.add(ambient);
  }

  _setupHelpers() {
    this.gridHelper = new THREE.GridHelper(120, 40, 0x334155, 0x1e293b);
    this.gridHelper.position.y = -0.01;
    this.scene.add(this.gridHelper);

    this.axesHelper = new THREE.AxesHelper(8);
    this.scene.add(this.axesHelper);
  }

  requestRender(dampingFrames = 2) {
    this._needsRender = true;
    this._dampingFrames = Math.max(this._dampingFrames, dampingFrames);
  }

  _bindEvents() {
    this.controls.addEventListener('change', () => {
      this._needsRender = true;
    });
    this.controls.addEventListener('start', () => {
      this._dampingFrames = 60;
    });
    this.controls.addEventListener('end', () => {
      this._dampingFrames = 30;
    });

    this._onResize = () => {
      const w = this.container.clientWidth;
      const h = this.container.clientHeight;
      if (w === 0 || h === 0) return;
      this.aspect = w / h;
      this.perspCamera.aspect = this.aspect;
      this.perspCamera.updateProjectionMatrix();
      this.orthoCamera.left = -this.orthoSize * this.aspect;
      this.orthoCamera.right = this.orthoSize * this.aspect;
      this.orthoCamera.top = this.orthoSize;
      this.orthoCamera.bottom = -this.orthoSize;
      this.orthoCamera.updateProjectionMatrix();
      this.renderer.setSize(w, h);
      this.requestRender(2);
    };
    window.addEventListener('resize', this._onResize);

    // Walk/Fly keyboard tracking
    window.addEventListener('keydown', (e) => {
      if (e.target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(e.target.tagName)) return;
      const k = e.key.toLowerCase();
      if (['w', 'a', 's', 'd', 'q', 'e', 'shift', 'arrowup', 'arrowdown', 'arrowleft', 'arrowright'].includes(k)) {
        this.pressedKeys.add(k);
        if (this.navMode === 'walk') this.requestRender(10);
      }
    });
    window.addEventListener('keyup', (e) => {
      this.pressedKeys.delete(e.key.toLowerCase());
    });

    const dom = this.renderer.domElement;
    dom.addEventListener('wheel', () => this.requestRender(25), { passive: true });
    dom.addEventListener('pointerdown', (e) => {
      this._pointerDownPos = { x: e.clientX, y: e.clientY };
      this.requestRender(20);
    });
    dom.addEventListener('pointerup', (e) => {
      if (e.button !== 0) return;
      const dx = e.clientX - this._pointerDownPos.x;
      const dy = e.clientY - this._pointerDownPos.y;
      if (Math.hypot(dx, dy) > 6) return;

      const hit = this.pickSurface(e.clientX, e.clientY);
      if (this.callbacks.onSurfaceClick && this.callbacks.onSurfaceClick(hit)) {
        return; // consumed by active tool (Measure / Review Pin)
      }
      this.selectObject(hit ? hit.objectId : null);
    });
  }

  pickSurface(clientX, clientY) {
    const dom = this.renderer.domElement;
    const rect = dom.getBoundingClientRect();
    this.pointer.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    this.pointer.y = -((clientY - rect.top) / rect.height) * 2 + 1;

    this.raycaster.setFromCamera(this.pointer, this.camera);

    if (this.useTwoLevelPicking) {
      return this._pickTwoLevel();
    }

    const visibleBatches = this.pickableMeshes.filter((m) => m.visible);
    const hits = this.raycaster.intersectObjects(visibleBatches, false);

    // Filter out hits clipped away by active section planes
    for (const hit of hits) {
      if (this.clippingPlanes.length > 0) {
        let clipped = false;
        for (const pl of this.clippingPlanes) {
          if (pl.distanceToPoint(hit.point) < -1e-4) {
            clipped = true;
            break;
          }
        }
        if (clipped) continue;
      }

      const batch = hit.object.userData.batch;
      if (batch && hit.faceIndex !== undefined && hit.faceIndex < batch.faceObjectIds.length) {
        const objectId = batch.faceObjectIds[hit.faceIndex];
        const worldPoint = hit.point.clone();
        const p = this.modelGroup.position;
        // Inverse of worldX = spX + p.x, worldY = spZ + p.y, worldZ = -spY + p.z
        const spPoint = [
          worldPoint.x - p.x,
          -(worldPoint.z - p.z),
          worldPoint.y - p.y,
        ];
        return { objectId, worldPoint, spPoint };
      }
    }
    return null;
  }

  /**
   * Zero-BVH Two-Level Raycast for ultra-large models (>1.5M triangles):
   *  1. Coarse pass: ray vs per-object AABB in SmartPlant local space (<2ms for 100k objects)
   *  2. Fine pass: exact Moller-Trumbore triangle intersection only on hit candidate slices
   */
  _pickTwoLevel() {
    if (!this.vueData) return null;
    this.modelGroup.updateMatrixWorld(true);
    const invMat = new THREE.Matrix4().copy(this.modelGroup.matrixWorld).invert();
    const localRay = this.raycaster.ray.clone().applyMatrix4(invMat);
    const ox = localRay.origin.x, oy = localRay.origin.y, oz = localRay.origin.z;
    const dx = localRay.direction.x, dy = localRay.direction.y, dz = localRay.direction.z;
    const invX = Math.abs(dx) > 1e-12 ? 1 / dx : 1e12;
    const invY = Math.abs(dy) > 1e-12 ? 1 / dy : 1e12;
    const invZ = Math.abs(dz) > 1e-12 ? 1 / dz : 1e12;

    const candidates = [];
    const objs = this.vueData.objects;
    for (let i = 0; i < objs.length; i++) {
      const obj = objs[i];
      if (obj.triangleCount === 0) continue;
      const slice = this.objectSlices.get(obj.id);
      if (!slice || slice.hidden || !slice.batch.mesh.visible) continue;
      const bb = obj.bbox;
      let t1 = (bb[0] - ox) * invX, t2 = (bb[3] - ox) * invX;
      let tmin = t1 < t2 ? t1 : t2, tmax = t1 > t2 ? t1 : t2;
      t1 = (bb[1] - oy) * invY; t2 = (bb[4] - oy) * invY;
      tmin = Math.max(tmin, t1 < t2 ? t1 : t2);
      tmax = Math.min(tmax, t1 > t2 ? t1 : t2);
      t1 = (bb[2] - oz) * invZ; t2 = (bb[5] - oz) * invZ;
      tmin = Math.max(tmin, t1 < t2 ? t1 : t2);
      tmax = Math.min(tmax, t1 > t2 ? t1 : t2);
      if (tmax >= Math.max(tmin, 0)) {
        candidates.push({ id: obj.id, slice, tMin: Math.max(tmin, 0) });
      }
    }
    if (candidates.length === 0) return null;
    candidates.sort((a, b) => a.tMin - b.tMin);

    let bestT = Infinity;
    let bestId = null;
    const worldPt = new THREE.Vector3();
    const localPt = new THREE.Vector3();
    const hasClip = this.clippingPlanes.length > 0;

    for (let c = 0; c < candidates.length; c++) {
      const cand = candidates[c];
      if (cand.tMin > bestT) break;
      const posArr = cand.slice.batch.mesh.geometry.getAttribute('position').array;
      const start = cand.slice.floatStart;
      const end = start + cand.slice.floatLen;
      for (let i = start; i < end; i += 9) {
        const ax = posArr[i], ay = posArr[i + 1], az = posArr[i + 2];
        const e1x = posArr[i + 3] - ax, e1y = posArr[i + 4] - ay, e1z = posArr[i + 5] - az;
        const e2x = posArr[i + 6] - ax, e2y = posArr[i + 7] - ay, e2z = posArr[i + 8] - az;
        const hx = dy * e2z - dz * e2y;
        const hy = dz * e2x - dx * e2z;
        const hz = dx * e2y - dy * e2x;
        const det = e1x * hx + e1y * hy + e1z * hz;
        if (det > -1e-9 && det < 1e-9) continue;
        const invDet = 1 / det;
        const sx = ox - ax, sy = oy - ay, sz = oz - az;
        const u = (sx * hx + sy * hy + sz * hz) * invDet;
        if (u < 0 || u > 1) continue;
        const qx = sy * e1z - sz * e1y;
        const qy = sz * e1x - sx * e1z;
        const qz = sx * e1y - sy * e1x;
        const v = (dx * qx + dy * qy + dz * qz) * invDet;
        if (v < 0 || u + v > 1) continue;
        const t = (e2x * qx + e2y * qy + e2z * qz) * invDet;
        if (t <= 1e-5 || t >= bestT) continue;
        if (hasClip) {
          localPt.set(ox + dx * t, oy + dy * t, oz + dz * t);
          worldPt.copy(localPt).applyMatrix4(this.modelGroup.matrixWorld);
          let clipped = false;
          for (let pi = 0; pi < this.clippingPlanes.length; pi++) {
            if (this.clippingPlanes[pi].distanceToPoint(worldPt) < -1e-4) {
              clipped = true;
              break;
            }
          }
          if (clipped) continue;
        }
        bestT = t;
        bestId = cand.id;
      }
    }

    if (bestId === null) return null;
    localPt.set(ox + dx * bestT, oy + dy * bestT, oz + dz * bestT);
    const worldPoint = localPt.clone().applyMatrix4(this.modelGroup.matrixWorld);
    return { objectId: bestId, worldPoint, spPoint: [localPt.x, localPt.y, localPt.z] };
  }

  projectToScreen(worldPos) {
    const v = worldPos.clone().project(this.camera);
    if (v.z > 1 || v.z < -1) return { x: 0, y: 0, visible: false };
    const w = this.container.clientWidth;
    const h = this.container.clientHeight;
    return {
      x: (v.x * 0.5 + 0.5) * w,
      y: (-v.y * 0.5 + 0.5) * h,
      visible: true,
    };
  }

  _updateWalkMovement() {
    if (this.navMode !== 'walk' || this.pressedKeys.size === 0) return false;
    const speed = this.pressedKeys.has('shift') ? 0.55 : 0.18;
    const forward = new THREE.Vector3();
    this.camera.getWorldDirection(forward);
    forward.normalize();
    const right = new THREE.Vector3().crossVectors(forward, this.camera.up).normalize();
    const move = new THREE.Vector3();

    if (this.pressedKeys.has('w') || this.pressedKeys.has('arrowup')) move.addScaledVector(forward, speed);
    if (this.pressedKeys.has('s') || this.pressedKeys.has('arrowdown')) move.addScaledVector(forward, -speed);
    if (this.pressedKeys.has('d') || this.pressedKeys.has('arrowright')) move.addScaledVector(right, speed);
    if (this.pressedKeys.has('a') || this.pressedKeys.has('arrowleft')) move.addScaledVector(right, -speed);
    if (this.pressedKeys.has('e')) move.y += speed;
    if (this.pressedKeys.has('q')) move.y -= speed;

    if (move.lengthSq() > 0) {
      this.camera.position.add(move);
      this.controls.target.add(move);
      return true;
    }
    return false;
  }

  _loop() {
    requestAnimationFrame(() => this._loop());
    if (this._updateWalkMovement()) {
      this._needsRender = true;
    }
    if (this._dampingFrames > 0) {
      this._dampingFrames--;
      this.controls.update();
      this._needsRender = true;
    }
    if (this._needsRender) {
      this._needsRender = false;
      this.renderer.render(this.scene, this.camera);
      if (this.callbacks.onRender) this.callbacks.onRender();
    }
  }

  setNavMode(mode) {
    this.navMode = mode;
    this.pressedKeys.clear();
    if (mode === 'walk') {
      // Bring OrbitControls target close in front of camera so dragging looks around naturally
      const dir = new THREE.Vector3();
      this.camera.getWorldDirection(dir);
      this.controls.target.copy(this.camera.position).addScaledVector(dir, 3.0);
      this.controls.update();
    }
    this.requestRender(2);
  }

  setProjection(type) {
    if (type === this.projection) return;
    this.projection = type;
    const pos = this.camera.position.clone();
    const target = this.controls.target.clone();
    const dist = pos.distanceTo(target);

    if (type === 'orthographic') {
      const fovRad = (this.perspCamera.fov * Math.PI) / 180;
      this.orthoSize = Math.max(1, dist * Math.tan(fovRad / 2));
      this.orthoCamera.left = -this.orthoSize * this.aspect;
      this.orthoCamera.right = this.orthoSize * this.aspect;
      this.orthoCamera.top = this.orthoSize;
      this.orthoCamera.bottom = -this.orthoSize;
      this.orthoCamera.zoom = 1;
      this.orthoCamera.position.copy(pos);
      this.orthoCamera.updateProjectionMatrix();
      this.camera = this.orthoCamera;
    } else {
      this.perspCamera.position.copy(pos);
      this.perspCamera.updateProjectionMatrix();
      this.camera = this.perspCamera;
    }

    this.controls.object = this.camera;
    this.controls.target.copy(target);
    this.controls.update();
    this.requestRender(3);
  }

  setClippingPlanes(planes) {
    this.clippingPlanes = planes || [];
    for (const b of this.batches) {
      b.material.clippingPlanes = this.clippingPlanes;
      b.material.needsUpdate = true;
    }
    for (const lb of this.lineBatches) {
      lb.lineSeg.material.clippingPlanes = this.clippingPlanes;
      lb.lineSeg.material.needsUpdate = true;
    }
    this.highlightMaterial.clippingPlanes = this.clippingPlanes;
    this.highlightMaterial.needsUpdate = true;
    this.clashMatA.clippingPlanes = this.clippingPlanes;
    this.clashMatA.needsUpdate = true;
    this.clashMatB.clippingPlanes = this.clippingPlanes;
    this.clashMatB.needsUpdate = true;
    this.requestRender(2);
  }

  clearModel() {
    for (const b of this.batches) {
      if (b.mesh.geometry.disposeBoundsTree) b.mesh.geometry.disposeBoundsTree();
      b.mesh.geometry.dispose();
      b.material.dispose();
    }
    for (const lb of this.lineBatches) {
      lb.lineSeg.geometry.dispose();
      lb.lineSeg.material.dispose();
    }
    this._clearOverlays();
    this.modelGroup.clear();
    this.modelGroup.add(this.overlayGroup);
    this.batches = [];
    this.lineBatches = [];
    this.objectSlices.clear();
    this.hiddenPositionBackups.clear();
    this.disciplineHidden.clear();
    this.useTwoLevelPicking = false;
    this.pickableMeshes = [];
    this.selectedId = null;
    this.vueData = null;
    this.dimOthersActive = false;
    this.drawCallCount = 0;
  }

  _clearOverlays() {
    while (this.overlayGroup.children.length > 0) {
      const ch = this.overlayGroup.children.pop();
      if (ch.geometry) ch.geometry.dispose();
    }
  }

  async loadVueDataAsync(vueData, onProgress = null) {
    this.clearModel();
    this.vueData = vueData;
    // Switch to zero-BVH two-level AABB picking on huge models (>1.5M triangles) to save 30-50% RAM
    this.useTwoLevelPicking = (vueData.stats?.totalTriangles || 0) > 1_500_000;

    const bb = vueData.bbox;
    const cx = (bb[0] + bb[3]) * 0.5;
    const cy = (bb[1] + bb[4]) * 0.5;
    const minZ = bb[2];
    this.modelGroup.position.set(-cx, -minZ, cy);

    if (vueData.packedMeshBatches) {
      // Zero-copy fast path: Worker already packed contiguous Float32 positions + Int8 normals
      const meshList = vueData.packedMeshBatches;
      const lineList = vueData.packedLineBatches || [];
      const totalBuckets = meshList.length + lineList.length;
      const batchByKey = new Map();
      let doneBuckets = 0;
      let lastYield = performance.now();

      for (const pb of meshList) {
        const batch = this._createPackedMeshBatch(pb);
        batchByKey.set(pb.key, batch);
        doneBuckets++;
        if (doneBuckets === totalBuckets || performance.now() - lastYield > 16) {
          if (onProgress) {
            onProgress({
              current: doneBuckets,
              total: totalBuckets,
              percent: totalBuckets > 0 ? (doneBuckets / totalBuckets) * 100 : 100,
            });
          }
          await new Promise((r) => setTimeout(r, 0));
          lastYield = performance.now();
        }
      }

      for (const obj of vueData.objects) {
        if (obj.batchKey && obj.floatLen > 0) {
          const batch = batchByKey.get(obj.batchKey);
          if (batch) {
            this.objectSlices.set(obj.id, {
              batch,
              floatStart: obj.floatStart,
              floatLen: obj.floatLen,
              hidden: false,
            });
          }
        }
      }

      for (const lb of lineList) {
        this._createPackedLineBatch(lb);
        doneBuckets++;
      }

      // Drop extra top-level array references on vueData once uploaded to Three.js geometries
      vueData.packedMeshBatches = null;
      vueData.packedLineBatches = null;
    } else {
      const meshBuckets = new Map();
      const lineBuckets = new Map();

      for (const obj of vueData.objects) {
        if (obj.positions && obj.positions.length > 0) {
          const key = `${obj.disciplineIndex}_${obj.material.offset}`;
          let bucket = meshBuckets.get(key);
          if (!bucket) {
            bucket = {
              key,
              discipline: obj.discipline,
              materialInfo: obj.material,
              objects: [],
              totalFloats: 0,
              totalFaces: 0,
            };
            meshBuckets.set(key, bucket);
          }
          bucket.objects.push(obj);
          bucket.totalFloats += obj.positions.length;
          bucket.totalFaces += obj.positions.length / 9;
        }

        if (obj.linePositions && obj.linePositions.length > 0) {
          const lKey = obj.discipline;
          let lb = lineBuckets.get(lKey);
          if (!lb) {
            lb = { discipline: lKey, color: obj.material.diffuse, objects: [], totalFloats: 0 };
            lineBuckets.set(lKey, lb);
          }
          lb.objects.push(obj);
          lb.totalFloats += obj.linePositions.length;
        }
      }

      const bucketList = Array.from(meshBuckets.values());
      const totalBuckets = bucketList.length + lineBuckets.size;
      let doneBuckets = 0;
      let lastYield = performance.now();

      for (const bucket of bucketList) {
        this._createMeshBatch(bucket);
        doneBuckets++;
        if (doneBuckets === totalBuckets || performance.now() - lastYield > 16) {
          if (onProgress) {
            onProgress({
              current: doneBuckets,
              total: totalBuckets,
              percent: totalBuckets > 0 ? (doneBuckets / totalBuckets) * 100 : 100,
            });
          }
          await new Promise((r) => setTimeout(r, 0));
          lastYield = performance.now();
        }
      }

      for (const lb of lineBuckets.values()) {
        this._createLineBatch(lb);
        doneBuckets++;
      }
    }

    this._finalizeModel();
  }

  _createPackedMeshBatch(pb) {
    const matInfo = pb.materialInfo;
    const baseColor = new THREE.Color(matInfo.diffuse[0], matInfo.diffuse[1], matInfo.diffuse[2]);
    const material = new THREE.MeshPhongMaterial({
      color: baseColor.clone(),
      specular: new THREE.Color(0x334155),
      shininess: 28,
      transparent: matInfo.opacity < 0.99,
      opacity: matInfo.opacity,
      side: THREE.DoubleSide,
      clippingPlanes: this.clippingPlanes,
    });

    const geom = new THREE.BufferGeometry();
    geom.setAttribute('position', new THREE.BufferAttribute(pb.positions, 3));
    const isInt8Norm = pb.normals instanceof Int8Array;
    geom.setAttribute('normal', new THREE.BufferAttribute(pb.normals, 3, isInt8Norm));
    geom.computeBoundingSphere();
    if (!this.useTwoLevelPicking && geom.computeBoundsTree) {
      try { geom.computeBoundsTree(); } catch { /* fallback to standard raycast */ }
    }

    const batch = {
      key: pb.key,
      discipline: pb.discipline,
      mesh: null,
      material,
      baseColor,
      baseOpacity: matInfo.opacity,
      faceObjectIds: pb.faceObjectIds,
      isInt8Normals: isInt8Norm,
    };

    const mesh = new THREE.Mesh(geom, material);
    mesh.userData = { batch };
    batch.mesh = mesh;

    this.modelGroup.add(mesh);
    this.batches.push(batch);
    this.pickableMeshes.push(mesh);
    return batch;
  }

  _createPackedLineBatch(lb) {
    const geom = new THREE.BufferGeometry();
    geom.setAttribute('position', new THREE.BufferAttribute(lb.positions, 3));
    const color = new THREE.Color(lb.color[0], lb.color[1], lb.color[2]);
    const mat = new THREE.LineBasicMaterial({
      color,
      transparent: true,
      opacity: 0.65,
      clippingPlanes: this.clippingPlanes,
    });
    const lineSeg = new THREE.LineSegments(geom, mat);
    this.modelGroup.add(lineSeg);
    this.lineBatches.push({ discipline: lb.discipline, lineSeg });
  }

  _createMeshBatch(bucket) {
    const positions = new Float32Array(bucket.totalFloats);
    const normals = new Float32Array(bucket.totalFloats);
    const faceObjectIds = new Int32Array(bucket.totalFaces);

    const matInfo = bucket.materialInfo;
    const baseColor = new THREE.Color(matInfo.diffuse[0], matInfo.diffuse[1], matInfo.diffuse[2]);
    const material = new THREE.MeshPhongMaterial({
      color: baseColor.clone(),
      specular: new THREE.Color(0x334155),
      shininess: 28,
      transparent: matInfo.opacity < 0.99,
      opacity: matInfo.opacity,
      side: THREE.DoubleSide,
      clippingPlanes: this.clippingPlanes,
    });

    const batch = {
      key: bucket.key,
      discipline: bucket.discipline,
      mesh: null,
      material,
      baseColor,
      baseOpacity: matInfo.opacity,
      faceObjectIds,
      isInt8Normals: false,
    };

    let floatOffset = 0;
    let faceOffset = 0;
    for (const obj of bucket.objects) {
      const len = obj.positions.length;
      positions.set(obj.positions, floatOffset);
      normals.set(obj.normals, floatOffset);
      const faceCount = len / 9;
      faceObjectIds.fill(obj.id, faceOffset, faceOffset + faceCount);

      this.objectSlices.set(obj.id, {
        batch,
        floatStart: floatOffset,
        floatLen: len,
        hidden: false,
      });

      floatOffset += len;
      faceOffset += faceCount;
    }

    const geom = new THREE.BufferGeometry();
    geom.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geom.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
    geom.computeBoundingSphere();
    if (!this.useTwoLevelPicking && geom.computeBoundsTree) {
      try { geom.computeBoundsTree(); } catch { /* fallback to standard raycast */ }
    }

    const mesh = new THREE.Mesh(geom, material);
    mesh.userData = { batch };
    batch.mesh = mesh;

    this.modelGroup.add(mesh);
    this.batches.push(batch);
    this.pickableMeshes.push(mesh);
  }

  _createLineBatch(lb) {
    const positions = new Float32Array(lb.totalFloats);
    let offset = 0;
    for (const obj of lb.objects) {
      positions.set(obj.linePositions, offset);
      offset += obj.linePositions.length;
    }
    const geom = new THREE.BufferGeometry();
    geom.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    const color = new THREE.Color(lb.color[0], lb.color[1], lb.color[2]);
    const mat = new THREE.LineBasicMaterial({
      color,
      transparent: true,
      opacity: 0.65,
      clippingPlanes: this.clippingPlanes,
    });
    const lineSeg = new THREE.LineSegments(geom, mat);
    this.modelGroup.add(lineSeg);
    this.lineBatches.push({ discipline: lb.discipline, lineSeg });
  }

  _finalizeModel() {
    this.drawCallCount = this.batches.length + this.lineBatches.length;
    this.modelGroup.updateMatrixWorld(true);
    this.modelBounds.setFromObject(this.modelGroup);

    const size = new THREE.Vector3();
    this.modelBounds.getSize(size);
    const maxHoriz = Math.max(size.x, size.z, 20);
    this.scene.remove(this.gridHelper);
    this.gridHelper.geometry.dispose();
    this.gridHelper = new THREE.GridHelper(Math.ceil(maxHoriz * 1.6), 40, 0x334155, 0x1e293b);
    this.gridHelper.position.y = -0.02;
    this.scene.add(this.gridHelper);

    this.applyRenderMode(this.renderMode);
    this.fitToModel();
  }

  _addOverlayForObject(id, material) {
    const slice = this.objectSlices.get(id);
    if (!slice || slice.hidden || slice.floatLen === 0) return;
    const batchGeom = slice.batch.mesh.geometry;
    const posArr = batchGeom.getAttribute('position').array;
    const normAttr = batchGeom.getAttribute('normal');
    const normArr = normAttr.array;
    const posSlice = posArr.subarray(slice.floatStart, slice.floatStart + slice.floatLen);
    const normSlice = normArr.subarray(slice.floatStart, slice.floatStart + slice.floatLen);
    const geom = new THREE.BufferGeometry();
    geom.setAttribute('position', new THREE.BufferAttribute(posSlice, 3));
    geom.setAttribute('normal', new THREE.BufferAttribute(normSlice, 3, normAttr.normalized));
    const mesh = new THREE.Mesh(geom, material);
    mesh.renderOrder = 10;
    this.overlayGroup.add(mesh);
  }

  selectObject(id, notify = true) {
    if (this.dimOthersActive) this.clearClashHighlight();
    this._clearOverlays();
    this.selectedId = id;
    if (id !== null) {
      this._addOverlayForObject(id, this.highlightMaterial);
    }
    this.requestRender(2);
    if (notify && this.callbacks.onSelect) {
      this.callbacks.onSelect(id);
    }
  }

  highlightMultiple(ids) {
    if (this.dimOthersActive) this.clearClashHighlight();
    this._clearOverlays();
    const box = new THREE.Box3();
    for (const id of ids) {
      this._addOverlayForObject(id, this.highlightMaterial);
      const b = this._getObjectWorldBox(id);
      if (b) box.union(b);
    }
    if (!box.isEmpty()) this.fitToBox(box);
    else this.requestRender(2);
  }

  highlightClash(idA, idB, dimOthers = true) {
    this._clearOverlays();
    this.dimOthersActive = dimOthers;
    if (dimOthers) {
      for (const b of this.batches) {
        b.material.transparent = true;
        b.material.opacity = 0.14;
        b.material.depthWrite = false;
        b.material.needsUpdate = true;
      }
    }
    this._addOverlayForObject(idA, this.clashMatA);
    this._addOverlayForObject(idB, this.clashMatB);

    const box = new THREE.Box3();
    const bA = this._getObjectWorldBox(idA);
    const bB = this._getObjectWorldBox(idB);
    if (bA) box.union(bA);
    if (bB) box.union(bB);
    if (!box.isEmpty()) this.fitToBox(box);
    else this.requestRender(2);
  }

  clearClashHighlight() {
    this._clearOverlays();
    this.dimOthersActive = false;
    this.applyRenderMode(this.renderMode);
  }

  applyDisciplinePalette() {
    for (const b of this.batches) {
      const hex = DISCIPLINE_PALETTE[b.discipline] ?? 0x94a3b8;
      b.material.color.setHex(hex);
      b.material.needsUpdate = true;
    }
    this.requestRender(2);
  }

  resetOriginalColors() {
    for (const b of this.batches) {
      b.material.color.copy(b.baseColor);
      b.material.needsUpdate = true;
    }
    this.requestRender(2);
  }

  _setSliceHidden(id, hide) {
    const slice = this.objectSlices.get(id);
    if (!slice || slice.hidden === hide) return false;
    slice.hidden = hide;

    const posAttr = slice.batch.mesh.geometry.getAttribute('position');
    const arr = posAttr.array;
    if (hide) {
      if (!this.hiddenPositionBackups.has(id)) {
        this.hiddenPositionBackups.set(id, arr.slice(slice.floatStart, slice.floatStart + slice.floatLen));
      }
      arr.fill(0, slice.floatStart, slice.floatStart + slice.floatLen);
    } else {
      const backup = this.hiddenPositionBackups.get(id) || this.vueData?.objects[id]?.positions;
      if (backup) {
        arr.set(backup, slice.floatStart);
        this.hiddenPositionBackups.delete(id);
      }
    }
    posAttr.needsUpdate = true;
    return true;
  }

  setObjectsVisible(ids, visible) {
    if (!this.vueData || !ids || ids.length === 0) return;
    for (const id of ids) {
      this._setSliceHidden(id, !visible);
    }
    if (!visible && this.selectedId !== null && ids.includes(this.selectedId)) {
      this.selectObject(null);
    }
    if (visible) {
      // Ensure owning discipline batches are visible when re-showing objects
      const discs = new Set();
      for (const id of ids) {
        const obj = this.vueData.objects[id];
        if (obj) discs.add(obj.discipline);
      }
      for (const b of this.batches) {
        if (discs.has(b.discipline)) b.mesh.visible = true;
      }
    }
    this.requestRender(2);
  }

  setDisciplineVisible(disciplineName, visible) {
    if (visible) this.disciplineHidden.delete(disciplineName);
    else this.disciplineHidden.add(disciplineName);

    for (const b of this.batches) {
      if (b.discipline === disciplineName) b.mesh.visible = visible;
    }
    for (const lb of this.lineBatches) {
      if (lb.discipline === disciplineName) lb.lineSeg.visible = visible;
    }
    if (!visible && this.selectedId !== null && this.vueData?.objects[this.selectedId]?.discipline === disciplineName) {
      this.selectObject(null);
    }
    this.requestRender(2);
  }

  isolateObjects(idSet) {
    if (!this.vueData || !idSet || idSet.size === 0) return;
    const activeDiscs = new Set();
    for (const id of this.objectSlices.keys()) {
      const keep = idSet.has(id);
      this._setSliceHidden(id, !keep);
      if (keep) activeDiscs.add(this.vueData.objects[id].discipline);
    }
    for (const b of this.batches) b.mesh.visible = activeDiscs.has(b.discipline);
    for (const lb of this.lineBatches) lb.lineSeg.visible = false;
    this.requestRender(2);
  }

  isolateSelected() {
    if (this.selectedId === null) return;
    this.isolateObjects(new Set([this.selectedId]));
  }

  hideSelected() {
    if (this.selectedId === null) return;
    this._setSliceHidden(this.selectedId, true);
    this.selectObject(null);
    this.requestRender(2);
  }

  showAll() {
    this.disciplineHidden.clear();
    if (this.dimOthersActive) this.clearClashHighlight();
    for (const id of this.objectSlices.keys()) {
      this._setSliceHidden(id, false);
    }
    for (const b of this.batches) b.mesh.visible = true;
    for (const lb of this.lineBatches) lb.lineSeg.visible = true;
    this.requestRender(2);
  }

  applyRenderMode(mode) {
    this.renderMode = mode;
    for (const b of this.batches) {
      const m = b.material;
      m.wireframe = mode === 'wireframe';
      if (mode === 'xray') {
        m.transparent = true;
        m.opacity = 0.28;
        m.depthWrite = false;
      } else {
        m.transparent = b.baseOpacity < 0.99;
        m.opacity = b.baseOpacity;
        m.depthWrite = b.baseOpacity >= 0.99;
      }
      m.needsUpdate = true;
    }
    this.requestRender(2);
  }

  _getObjectWorldBox(id) {
    const obj = this.vueData?.objects[id];
    if (!obj) return null;
    const bb = obj.bbox;
    if (!bb.every(Number.isFinite)) return null;
    this.modelGroup.updateMatrixWorld(true);
    const box = new THREE.Box3();
    const pt = new THREE.Vector3();
    for (const x of [bb[0], bb[3]]) {
      for (const y of [bb[1], bb[4]]) {
        for (const z of [bb[2], bb[5]]) {
          pt.set(x, y, z).applyMatrix4(this.modelGroup.matrixWorld);
          box.expandByPoint(pt);
        }
      }
    }
    return box;
  }

  fitToBox(box) {
    if (!box || box.isEmpty()) return;
    const center = new THREE.Vector3();
    const size = new THREE.Vector3();
    box.getCenter(center);
    box.getSize(size);
    const maxDim = Math.max(size.x, size.y, size.z, 1);
    const fov = (this.perspCamera.fov * Math.PI) / 180;
    const dist = (maxDim / (2 * Math.tan(fov / 2))) * 1.45;

    this.controls.target.copy(center);
    this.camera.position.set(center.x + dist * 0.72, center.y + dist * 0.55, center.z + dist * 0.72);
    this.perspCamera.near = Math.max(0.02, dist / 2000);
    this.perspCamera.far = Math.max(2000, dist * 20);
    this.perspCamera.updateProjectionMatrix();

    if (this.projection === 'orthographic') {
      this.orthoSize = Math.max(1, maxDim * 0.85);
      this.orthoCamera.left = -this.orthoSize * this.aspect;
      this.orthoCamera.right = this.orthoSize * this.aspect;
      this.orthoCamera.top = this.orthoSize;
      this.orthoCamera.bottom = -this.orthoSize;
      this.orthoCamera.zoom = 1;
      this.orthoCamera.updateProjectionMatrix();
    }

    this.controls.update();
    this.requestRender(3);
  }

  fitToModel() {
    this.fitToBox(this.modelBounds);
  }

  fitToSelected() {
    if (this.selectedId === null) return;
    const box = this._getObjectWorldBox(this.selectedId);
    if (box && !box.isEmpty()) this.fitToBox(box);
  }

  setStandardView(viewName) {
    if (this.modelBounds.isEmpty()) return;
    const center = new THREE.Vector3();
    const size = new THREE.Vector3();
    this.modelBounds.getCenter(center);
    this.modelBounds.getSize(size);
    const dist = Math.max(size.x, size.y, size.z, 5) * 1.4;

    this.controls.target.copy(center);
    if (viewName === 'top') {
      this.camera.position.set(center.x, center.y + dist * 1.3, center.z + 0.01);
    } else if (viewName === 'bottom') {
      this.camera.position.set(center.x, center.y - dist * 1.3, center.z + 0.01);
    } else if (viewName === 'front') {
      this.camera.position.set(center.x, center.y, center.z + dist * 1.3);
    } else if (viewName === 'back') {
      this.camera.position.set(center.x, center.y, center.z - dist * 1.3);
    } else if (viewName === 'right') {
      this.camera.position.set(center.x + dist * 1.3, center.y, center.z);
    } else if (viewName === 'left') {
      this.camera.position.set(center.x - dist * 1.3, center.y, center.z);
    } else {
      this.camera.position.set(center.x + dist * 0.72, center.y + dist * 0.55, center.z + dist * 0.72);
    }
    this.controls.update();
    this.requestRender(3);
  }

  captureSnapshotDataUrl() {
    this.renderer.render(this.scene, this.camera);
    return this.renderer.domElement.toDataURL('image/png');
  }
}
