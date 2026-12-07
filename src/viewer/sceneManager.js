import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

/**
 * High-Performance Three.js 3D Scene Manager for SmartPlant Review (.vue) models.
 *
 * Performance architecture for large plant models (10,000+ objects):
 *  - Merges geometry by (discipline × material) into batched BufferGeometries
 *    reducing WebGL draw calls from O(N objects) down to ~20-80 batches.
 *  - Maintains O(1) faceIndex -> vueObjectId lookup tables for instant raycast picking.
 *  - Supports per-object selection highlight (dedicated overlay mesh), hide, isolate,
 *    and show-all without splitting batches.
 *  - On-demand rendering (renders only on camera movement, resize, or state change).
 */
export class SceneManager {
  constructor(container, callbacks = {}) {
    this.container = container;
    this.callbacks = callbacks;

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x0f141c);

    const w = container.clientWidth || 800;
    const h = container.clientHeight || 600;
    this.camera = new THREE.PerspectiveCamera(45, w / h, 0.05, 5000);
    this.camera.position.set(45, 35, 45);

    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      powerPreference: 'high-performance',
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

    this.modelGroup = new THREE.Group();
    this.modelGroup.rotation.x = -Math.PI / 2;
    this.scene.add(this.modelGroup);

    this.highlightMaterial = new THREE.MeshPhongMaterial({
      color: 0x38bdf8,
      emissive: 0x0284c7,
      emissiveIntensity: 0.7,
      shininess: 60,
      side: THREE.DoubleSide,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    });
    this.highlightMesh = null;

    this.vueData = null;
    this.batches = [];
    this.lineBatches = [];
    this.objectSlices = new Map();
    this.disciplineHidden = new Set();
    this.pickableMeshes = [];
    this.selectedId = null;
    this.renderMode = 'shaded';
    this.modelBounds = new THREE.Box3();
    this.drawCallCount = 0;

    this.raycaster = new THREE.Raycaster();
    this.pointer = new THREE.Vector2();
    this._pointerDownPos = { x: 0, y: 0 };

    this._needsRender = true;
    this._dampingFrames = 0;

    this._bindEvents();
    this._loop();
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
      this.camera.aspect = w / h;
      this.camera.updateProjectionMatrix();
      this.renderer.setSize(w, h);
      this.requestRender(2);
    };
    window.addEventListener('resize', this._onResize);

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
      if (Math.hypot(dx, dy) > 4) return;

      const rect = dom.getBoundingClientRect();
      this.pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      this.pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;

      this.raycaster.setFromCamera(this.pointer, this.camera);
      const visibleBatches = this.pickableMeshes.filter((m) => m.visible);
      const hits = this.raycaster.intersectObjects(visibleBatches, false);
      if (hits.length > 0) {
        const hit = hits[0];
        const batch = hit.object.userData.batch;
        if (batch && hit.faceIndex !== undefined && hit.faceIndex < batch.faceObjectIds.length) {
          const hitId = batch.faceObjectIds[hit.faceIndex];
          this.selectObject(hitId);
          return;
        }
      }
      this.selectObject(null);
    });
  }

  _loop() {
    requestAnimationFrame(() => this._loop());
    if (this._dampingFrames > 0) {
      this._dampingFrames--;
      this.controls.update();
      this._needsRender = true;
    }
    if (this._needsRender) {
      this._needsRender = false;
      this.renderer.render(this.scene, this.camera);
    }
  }

  clearModel() {
    for (const b of this.batches) {
      b.mesh.geometry.dispose();
      b.material.dispose();
    }
    for (const lb of this.lineBatches) {
      lb.lineSeg.geometry.dispose();
      lb.lineSeg.material.dispose();
    }
    if (this.highlightMesh) {
      this.highlightMesh.geometry.dispose();
      this.highlightMesh = null;
    }
    this.modelGroup.clear();
    this.batches = [];
    this.lineBatches = [];
    this.objectSlices.clear();
    this.disciplineHidden.clear();
    this.pickableMeshes = [];
    this.selectedId = null;
    this.vueData = null;
    this.drawCallCount = 0;
  }

  loadVueData(vueData) {
    this._buildBatchesSync(vueData);
  }

  async loadVueDataAsync(vueData, onProgress = null) {
    this.clearModel();
    this.vueData = vueData;

    const bb = vueData.bbox;
    const cx = (bb[0] + bb[3]) * 0.5;
    const cy = (bb[1] + bb[4]) * 0.5;
    const minZ = bb[2];
    this.modelGroup.position.set(-cx, -minZ, cy);

    const meshBuckets = new Map();
    const lineBuckets = new Map();

    for (const obj of vueData.objects) {
      if (obj.positions.length > 0) {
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

      if (obj.linePositions.length > 0) {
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

    this._finalizeModel();
  }

  _buildBatchesSync(vueData) {
    this.clearModel();
    this.vueData = vueData;

    const bb = vueData.bbox;
    const cx = (bb[0] + bb[3]) * 0.5;
    const cy = (bb[1] + bb[4]) * 0.5;
    const minZ = bb[2];
    this.modelGroup.position.set(-cx, -minZ, cy);

    const meshBuckets = new Map();
    const lineBuckets = new Map();

    for (const obj of vueData.objects) {
      if (obj.positions.length > 0) {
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
      if (obj.linePositions.length > 0) {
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

    for (const bucket of meshBuckets.values()) this._createMeshBatch(bucket);
    for (const lb of lineBuckets.values()) this._createLineBatch(lb);
    this._finalizeModel();
  }

  _createMeshBatch(bucket) {
    const positions = new Float32Array(bucket.totalFloats);
    const normals = new Float32Array(bucket.totalFloats);
    const faceObjectIds = new Int32Array(bucket.totalFaces);

    const matInfo = bucket.materialInfo;
    const color = new THREE.Color(matInfo.diffuse[0], matInfo.diffuse[1], matInfo.diffuse[2]);
    const material = new THREE.MeshPhongMaterial({
      color,
      specular: new THREE.Color(0x334155),
      shininess: 28,
      transparent: matInfo.opacity < 0.99,
      opacity: matInfo.opacity,
      side: THREE.DoubleSide,
    });

    const batch = {
      key: bucket.key,
      discipline: bucket.discipline,
      mesh: null,
      material,
      baseOpacity: matInfo.opacity,
      faceObjectIds,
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
    const mat = new THREE.LineBasicMaterial({ color, transparent: true, opacity: 0.65 });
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

  selectObject(id, notify = true) {
    if (this.highlightMesh) {
      this.modelGroup.remove(this.highlightMesh);
      this.highlightMesh.geometry.dispose();
      this.highlightMesh = null;
    }

    this.selectedId = id;
    if (id !== null && this.vueData && this.vueData.objects[id]) {
      const obj = this.vueData.objects[id];
      const slice = this.objectSlices.get(id);
      if (obj.positions.length > 0 && (!slice || !slice.hidden)) {
        const geom = new THREE.BufferGeometry();
        geom.setAttribute('position', new THREE.BufferAttribute(obj.positions, 3));
        geom.setAttribute('normal', new THREE.BufferAttribute(obj.normals, 3));
        this.highlightMesh = new THREE.Mesh(geom, this.highlightMaterial);
        this.highlightMesh.renderOrder = 10;
        this.modelGroup.add(this.highlightMesh);
      }
    }

    this.requestRender(2);
    if (notify && this.callbacks.onSelect) {
      this.callbacks.onSelect(id);
    }
  }

  _setSliceHidden(id, hide) {
    const slice = this.objectSlices.get(id);
    if (!slice || slice.hidden === hide) return false;
    slice.hidden = hide;

    const posAttr = slice.batch.mesh.geometry.getAttribute('position');
    const arr = posAttr.array;
    if (hide) {
      arr.fill(0, slice.floatStart, slice.floatStart + slice.floatLen);
    } else {
      const src = this.vueData.objects[id].positions;
      arr.set(src, slice.floatStart);
    }
    posAttr.needsUpdate = true;
    return true;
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

  isolateSelected() {
    if (this.selectedId === null || !this.vueData) return;
    for (const id of this.objectSlices.keys()) {
      this._setSliceHidden(id, id !== this.selectedId);
    }
    const selObj = this.vueData.objects[this.selectedId];
    for (const b of this.batches) {
      b.mesh.visible = b.discipline === selObj.discipline;
    }
    for (const lb of this.lineBatches) {
      lb.lineSeg.visible = false;
    }
    this.requestRender(2);
  }

  hideSelected() {
    if (this.selectedId === null) return;
    this._setSliceHidden(this.selectedId, true);
    this.selectObject(null);
    this.requestRender(2);
  }

  showAll() {
    this.disciplineHidden.clear();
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
    const fov = (this.camera.fov * Math.PI) / 180;
    const dist = (maxDim / (2 * Math.tan(fov / 2))) * 1.45;

    this.controls.target.copy(center);
    this.camera.position.set(center.x + dist * 0.72, center.y + dist * 0.55, center.z + dist * 0.72);
    this.camera.near = Math.max(0.02, dist / 2000);
    this.camera.far = Math.max(2000, dist * 20);
    this.camera.updateProjectionMatrix();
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
    } else if (viewName === 'front') {
      this.camera.position.set(center.x, center.y, center.z + dist * 1.3);
    } else if (viewName === 'right') {
      this.camera.position.set(center.x + dist * 1.3, center.y, center.z);
    } else {
      this.camera.position.set(center.x + dist * 0.72, center.y + dist * 0.55, center.z + dist * 0.72);
    }
    this.controls.update();
    this.requestRender(3);
  }
}
