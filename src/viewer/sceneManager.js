import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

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

    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    this.renderer.setSize(w, h);
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    container.appendChild(this.renderer.domElement);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;
    this.controls.screenSpacePanning = true;
    this.controls.maxDistance = 2000;

    this._setupLights();
    this._setupHelpers();

    this.modelGroup = new THREE.Group();
    this.modelGroup.rotation.x = -Math.PI / 2;
    this.scene.add(this.modelGroup);

    this.objectMap = new Map();
    this.pickableMeshes = [];
    this.selectedId = null;
    this.renderMode = 'shaded';
    this.modelBounds = new THREE.Box3();

    this.raycaster = new THREE.Raycaster();
    this.pointer = new THREE.Vector2();
    this._pointerDownPos = { x: 0, y: 0 };

    this._bindEvents();
    this._animate();
  }

  _setupLights() {
    const hemi = new THREE.HemisphereLight(0xdbeafe, 0x1e293b, 0.9);
    hemi.position.set(0, 100, 0);
    this.scene.add(hemi);

    const dir1 = new THREE.DirectionalLight(0xffffff, 1.1);
    dir1.position.set(80, 120, 60);
    this.scene.add(dir1);

    const dir2 = new THREE.DirectionalLight(0x93c5fd, 0.55);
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

  _bindEvents() {
    this._onResize = () => {
      const w = this.container.clientWidth;
      const h = this.container.clientHeight;
      if (w === 0 || h === 0) return;
      this.camera.aspect = w / h;
      this.camera.updateProjectionMatrix();
      this.renderer.setSize(w, h);
    };
    window.addEventListener('resize', this._onResize);

    const dom = this.renderer.domElement;
    dom.addEventListener('pointerdown', (e) => {
      this._pointerDownPos = { x: e.clientX, y: e.clientY };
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
      const visibleMeshes = this.pickableMeshes.filter((m) => m.visible && m.parent?.visible);
      const hits = this.raycaster.intersectObjects(visibleMeshes, false);
      if (hits.length > 0) {
        const hitId = hits[0].object.userData.vueObjectId;
        this.selectObject(hitId);
      } else {
        this.selectObject(null);
      }
    });
  }

  _animate() {
    requestAnimationFrame(() => this._animate());
    this.controls.update();
    this.renderer.render(this.scene, this.camera);
  }

  clearModel() {
    for (const entry of this.objectMap.values()) {
      for (const m of entry.meshes) {
        m.geometry.dispose();
        if (m.material) m.material.dispose();
      }
      for (const l of entry.lines) {
        l.geometry.dispose();
        if (l.material) l.material.dispose();
      }
    }
    this.modelGroup.clear();
    this.objectMap.clear();
    this.pickableMeshes = [];
    this.selectedId = null;
  }

  loadVueData(vueData) {
    this.clearModel();

    const bb = vueData.bbox;
    const cx = (bb[0] + bb[3]) * 0.5;
    const cy = (bb[1] + bb[4]) * 0.5;
    const minZ = bb[2];

    this.modelGroup.position.set(-cx, -minZ, cy);

    for (const obj of vueData.objects) {
      this._addVueObject(obj);
    }

    this._finalizeModel();
  }

  async loadVueDataAsync(vueData, onProgress = null) {
    this.clearModel();

    const bb = vueData.bbox;
    const cx = (bb[0] + bb[3]) * 0.5;
    const cy = (bb[1] + bb[4]) * 0.5;
    const minZ = bb[2];

    this.modelGroup.position.set(-cx, -minZ, cy);

    const total = vueData.objects.length;
    let lastYield = performance.now();

    for (let i = 0; i < total; i++) {
      this._addVueObject(vueData.objects[i]);
      if (i === total - 1 || (i % 48 === 0 && performance.now() - lastYield > 16)) {
        if (onProgress) {
          onProgress({ current: i + 1, total, percent: total > 0 ? ((i + 1) / total) * 100 : 100 });
        }
        await new Promise((r) => setTimeout(r, 0));
        lastYield = performance.now();
      }
    }

    this._finalizeModel();
  }

  _addVueObject(obj) {
    const group = new THREE.Group();
    group.name = obj.uid || `obj_${obj.id}`;
    group.userData = { vueObjectId: obj.id, discipline: obj.discipline };

    const meshes = [];
    const lines = [];
    const matInfo = obj.material;

    if (obj.positions.length > 0) {
      const geom = new THREE.BufferGeometry();
      geom.setAttribute('position', new THREE.BufferAttribute(obj.positions, 3));
      geom.setAttribute('normal', new THREE.BufferAttribute(obj.normals, 3));
      geom.computeBoundingSphere();

      const color = new THREE.Color(matInfo.diffuse[0], matInfo.diffuse[1], matInfo.diffuse[2]);
      const mat = new THREE.MeshStandardMaterial({
        color,
        roughness: 0.48,
        metalness: 0.18,
        transparent: matInfo.opacity < 0.99,
        opacity: matInfo.opacity,
        side: THREE.DoubleSide,
      });

      const mesh = new THREE.Mesh(geom, mat);
      mesh.userData = { vueObjectId: obj.id };
      group.add(mesh);
      meshes.push(mesh);
      this.pickableMeshes.push(mesh);
    }

    if (obj.linePositions.length > 0) {
      const lGeom = new THREE.BufferGeometry();
      lGeom.setAttribute('position', new THREE.BufferAttribute(obj.linePositions, 3));
      const lColor = new THREE.Color(matInfo.diffuse[0], matInfo.diffuse[1], matInfo.diffuse[2]);
      const lMat = new THREE.LineBasicMaterial({ color: lColor, transparent: true, opacity: 0.7 });
      const lineSeg = new THREE.LineSegments(lGeom, lMat);
      lineSeg.userData = { vueObjectId: obj.id };
      group.add(lineSeg);
      lines.push(lineSeg);
    }

    this.modelGroup.add(group);
    this.objectMap.set(obj.id, {
      group,
      meshes,
      lines,
      data: obj,
      baseOpacity: matInfo.opacity,
      baseColor: new THREE.Color(matInfo.diffuse[0], matInfo.diffuse[1], matInfo.diffuse[2]),
    });
  }

  _finalizeModel() {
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
    if (this.selectedId !== null && this.objectMap.has(this.selectedId)) {
      const prev = this.objectMap.get(this.selectedId);
      for (const m of prev.meshes) {
        m.material.emissive.setHex(0x000000);
        m.material.emissiveIntensity = 0;
      }
    }

    this.selectedId = id;
    if (id !== null && this.objectMap.has(id)) {
      const curr = this.objectMap.get(id);
      for (const m of curr.meshes) {
        m.material.emissive.setHex(0x38bdf8);
        m.material.emissiveIntensity = 0.55;
      }
    }

    if (notify && this.callbacks.onSelect) {
      this.callbacks.onSelect(id);
    }
  }

  setObjectVisible(id, visible) {
    const entry = this.objectMap.get(id);
    if (entry) entry.group.visible = visible;
  }

  setDisciplineVisible(disciplineName, visible) {
    for (const entry of this.objectMap.values()) {
      if (entry.data.discipline === disciplineName) {
        entry.group.visible = visible;
      }
    }
  }

  isolateSelected() {
    if (this.selectedId === null) return;
    for (const [id, entry] of this.objectMap.entries()) {
      entry.group.visible = id === this.selectedId;
    }
  }

  hideSelected() {
    if (this.selectedId === null) return;
    const entry = this.objectMap.get(this.selectedId);
    if (entry) entry.group.visible = false;
  }

  showAll() {
    for (const entry of this.objectMap.values()) {
      entry.group.visible = true;
    }
  }

  applyRenderMode(mode) {
    this.renderMode = mode;
    for (const entry of this.objectMap.values()) {
      for (const m of entry.meshes) {
        m.material.wireframe = mode === 'wireframe';
        if (mode === 'xray') {
          m.material.transparent = true;
          m.material.opacity = 0.28;
          m.material.depthWrite = false;
        } else {
          m.material.transparent = entry.baseOpacity < 0.99;
          m.material.opacity = entry.baseOpacity;
          m.material.depthWrite = entry.baseOpacity >= 0.99;
        }
        m.material.needsUpdate = true;
      }
    }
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
  }

  fitToModel() {
    this.fitToBox(this.modelBounds);
  }

  fitToSelected() {
    if (this.selectedId === null) return;
    const entry = this.objectMap.get(this.selectedId);
    if (!entry) return;
    const box = new THREE.Box3().setFromObject(entry.group);
    if (!box.isEmpty()) this.fitToBox(box);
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
  }
}
