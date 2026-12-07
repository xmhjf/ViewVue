import * as THREE from 'three';

/**
 * Navisworks / Revit-style Interactive 6-Plane Section Box Manager.
 *
 * Features:
 *  - 6 real-time clipping planes in SmartPlant 3D coordinates (East X, North Y, Elevation Z)
 *  - Blue wireframe bounding box + 6 interactive color-coded 3D face drag handles
 *    directly in the viewport (hover highlights the corresponding face plane; drag to slice)
 *  - Optional Stencil Cap cross-section solid fill
 *  - Seamless OrbitControls lock during drag + bidirectional sync with UI sliders
 */

const FACE_DEFS = [
  { key: 'xMin', idx: 0, axis: 'x', normal: new THREE.Vector3(-1, 0, 0), worldAxis: new THREE.Vector3(1, 0, 0), spSign: 1, color: 0xef4444 },
  { key: 'xMax', idx: 3, axis: 'x', normal: new THREE.Vector3(1, 0, 0), worldAxis: new THREE.Vector3(1, 0, 0), spSign: 1, color: 0xef4444 },
  { key: 'zMin', idx: 2, axis: 'z', normal: new THREE.Vector3(0, -1, 0), worldAxis: new THREE.Vector3(0, 1, 0), spSign: 1, color: 0x38bdf8 },
  { key: 'zMax', idx: 5, axis: 'z', normal: new THREE.Vector3(0, 1, 0), worldAxis: new THREE.Vector3(0, 1, 0), spSign: 1, color: 0x38bdf8 },
  { key: 'yMax', idx: 4, axis: 'y', normal: new THREE.Vector3(0, 0, -1), worldAxis: new THREE.Vector3(0, 0, 1), spSign: -1, color: 0x22c55e },
  { key: 'yMin', idx: 1, axis: 'y', normal: new THREE.Vector3(0, 0, 1), worldAxis: new THREE.Vector3(0, 0, 1), spSign: -1, color: 0x22c55e },
];

export class SectionManager {
  constructor(viewer, onChange = null) {
    this.viewer = viewer;
    this.onChange = onChange;
    this.enabled = false;
    this.showBox = true;
    this.stencilCapEnabled = false;
    this.stencilGroup = new THREE.Group();
    this.stencilGroup.visible = false;
    this.viewer.scene.add(this.stencilGroup);
    this.capMeshes = [];
    this.bounds = [0, 0, 0, 10, 10, 10];
    this.current = [0, 0, 0, 10, 10, 10];

    this.planes = [
      new THREE.Plane(new THREE.Vector3(1, 0, 0), 1e6),
      new THREE.Plane(new THREE.Vector3(-1, 0, 0), 1e6),
      new THREE.Plane(new THREE.Vector3(0, 1, 0), 1e6),
      new THREE.Plane(new THREE.Vector3(0, -1, 0), 1e6),
      new THREE.Plane(new THREE.Vector3(0, 0, 1), 1e6),
      new THREE.Plane(new THREE.Vector3(0, 0, -1), 1e6),
    ];

    this.gizmoGroup = new THREE.Group();
    this.gizmoGroup.visible = false;
    this.viewer.scene.add(this.gizmoGroup);

    const boxGeom = new THREE.BoxGeometry(1, 1, 1);
    const edges = new THREE.EdgesGeometry(boxGeom);
    const edgeMat = new THREE.LineBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.85 });
    this.boxHelper = new THREE.LineSegments(edges, edgeMat);
    this.gizmoGroup.add(this.boxHelper);

    this.faceItems = [];
    this.pickableHandles = [];
    this._buildFaceGizmos();

    this.raycaster = new THREE.Raycaster();
    this.pointer = new THREE.Vector2();
    this.hoveredItem = null;
    this.activeDrag = null;
    this._suppressNextPointerUp = false;

    this._bindPointerEvents();
  }

  _buildFaceGizmos() {
    const planeGeom = new THREE.PlaneGeometry(1, 1);
    const coneGeom = new THREE.ConeGeometry(0.32, 0.72, 16);
    const diskGeom = new THREE.CylinderGeometry(0.42, 0.42, 0.1, 20);
    const up = new THREE.Vector3(0, 1, 0);

    for (const def of FACE_DEFS) {
      const faceMat = new THREE.MeshBasicMaterial({
        color: def.color,
        transparent: true,
        opacity: 0.0,
        side: THREE.DoubleSide,
        depthWrite: false,
      });
      const faceMesh = new THREE.Mesh(planeGeom, faceMat);
      faceMesh.renderOrder = 15;
      faceMesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), def.normal);
      this.gizmoGroup.add(faceMesh);

      const handleGroup = new THREE.Group();
      handleGroup.quaternion.setFromUnitVectors(up, def.normal);

      const handleMat = new THREE.MeshBasicMaterial({
        color: def.color,
        transparent: true,
        opacity: 0.9,
        depthTest: false,
      });
      const disk = new THREE.Mesh(diskGeom, handleMat);
      disk.position.y = 0.05;
      disk.renderOrder = 25;

      const cone = new THREE.Mesh(coneGeom, handleMat);
      cone.position.y = 0.5;
      cone.renderOrder = 25;

      const hitMesh = new THREE.Mesh(
        new THREE.SphereGeometry(0.85, 10, 10),
        new THREE.MeshBasicMaterial({ visible: false })
      );
      hitMesh.position.y = 0.35;

      handleGroup.add(disk, cone, hitMesh);
      this.gizmoGroup.add(handleGroup);

      const item = { def, faceMesh, faceMat, handleGroup, handleMat, hitMesh };
      disk.userData.sectionItem = item;
      cone.userData.sectionItem = item;
      hitMesh.userData.sectionItem = item;

      this.faceItems.push(item);
      this.pickableHandles.push(disk, cone, hitMesh);
    }
  }

  _getPointerNDC(clientX, clientY) {
    const rect = this.viewer.renderer.domElement.getBoundingClientRect();
    this.pointer.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    this.pointer.y = -((clientY - rect.top) / rect.height) * 2 + 1;
  }

  _hitTestHandles(clientX, clientY) {
    if (!this.enabled || !this.showBox) return null;
    this._getPointerNDC(clientX, clientY);
    this.raycaster.setFromCamera(this.pointer, this.viewer.camera);
    const hits = this.raycaster.intersectObjects(this.pickableHandles, false);
    if (hits.length === 0) return null;
    return hits[0].object.userData.sectionItem || null;
  }

  _setHovered(item) {
    if (this.hoveredItem === item) return;
    if (this.hoveredItem && (!this.activeDrag || this.activeDrag.item !== this.hoveredItem)) {
      this.hoveredItem.faceMat.opacity = 0.0;
      this.hoveredItem.handleMat.opacity = 0.88;
      this._updateHandleScale(this.hoveredItem, 1.0);
    }
    this.hoveredItem = item;
    if (item) {
      item.faceMat.opacity = 0.16;
      item.handleMat.opacity = 1.0;
      this._updateHandleScale(item, 1.25);
      if (!this.activeDrag) this.viewer.renderer.domElement.style.cursor = 'grab';
    } else if (!this.activeDrag) {
      this.viewer.renderer.domElement.style.cursor = '';
    }
    this.viewer.requestRender(2);
  }

  _updateHandleScale(item, mult = 1.0) {
    const s = (this._baseHandleScale || 0.5) * mult;
    item.handleGroup.scale.set(s, s, s);
  }

  _bindPointerEvents() {
    const dom = this.viewer.renderer.domElement;

    dom.addEventListener(
      'pointerdown',
      (e) => {
        if (e.button !== 0 || !this.enabled || !this.showBox) return;
        const item = this._hitTestHandles(e.clientX, e.clientY);
        if (!item) return;

        e.stopImmediatePropagation();
        e.preventDefault();

        const handlePos = item.handleGroup.position.clone();
        const dragAxis = item.def.worldAxis.clone();
        const camDir = new THREE.Vector3();
        this.viewer.camera.getWorldDirection(camDir);

        let side = new THREE.Vector3().crossVectors(dragAxis, camDir);
        if (side.lengthSq() < 1e-5) {
          side = new THREE.Vector3().crossVectors(dragAxis, this.viewer.camera.up);
        }
        const planeNormal = new THREE.Vector3().crossVectors(side, dragAxis).normalize();
        const dragPlane = new THREE.Plane().setFromNormalAndCoplanarPoint(planeNormal, handlePos);

        const startHit = new THREE.Vector3();
        this._getPointerNDC(e.clientX, e.clientY);
        this.raycaster.setFromCamera(this.pointer, this.viewer.camera);
        if (!this.raycaster.ray.intersectPlane(dragPlane, startHit)) return;

        this.activeDrag = {
          item,
          dragPlane,
          startHit,
          startVal: this.current[item.def.idx],
        };
        this._suppressNextPointerUp = true;
        this.viewer.controls.enabled = false;
        item.faceMat.opacity = 0.24;
        item.handleMat.opacity = 1.0;
        this._updateHandleScale(item, 1.35);
        dom.style.cursor = 'grabbing';
        this.viewer.requestRender(2);
      },
      { capture: true }
    );

    window.addEventListener('pointermove', (e) => {
      if (this.activeDrag) {
        const { item, dragPlane, startHit, startVal } = this.activeDrag;
        this._getPointerNDC(e.clientX, e.clientY);
        this.raycaster.setFromCamera(this.pointer, this.viewer.camera);
        const curHit = new THREE.Vector3();
        if (!this.raycaster.ray.intersectPlane(dragPlane, curHit)) return;

        const worldDelta = curHit.sub(startHit).dot(item.def.worldAxis);
        const spDelta = worldDelta * item.def.spSign;
        const idx = item.def.idx;
        const isMin = idx < 3;
        const axisIdx = isMin ? idx : idx - 3;
        const minBound = this.bounds[axisIdx];
        const maxBound = this.bounds[axisIdx + 3];
        const minGap = 0.05;

        let nextVal = startVal + spDelta;
        if (isMin) {
          nextVal = Math.max(minBound, Math.min(this.current[axisIdx + 3] - minGap, nextVal));
        } else {
          nextVal = Math.min(maxBound, Math.max(this.current[axisIdx] + minGap, nextVal));
        }
        this.current[idx] = nextVal;
        this._updatePlanes();
        this.viewer.requestRender(2);
        if (this.onChange) this.onChange();
        return;
      }

      if (this.enabled && this.showBox) {
        const rect = dom.getBoundingClientRect();
        if (
          e.clientX >= rect.left &&
          e.clientX <= rect.right &&
          e.clientY >= rect.top &&
          e.clientY <= rect.bottom
        ) {
          const hitItem = this._hitTestHandles(e.clientX, e.clientY);
          this._setHovered(hitItem);
        } else {
          this._setHovered(null);
        }
      }
    });

    const endDrag = () => {
      if (!this.activeDrag) return;
      const { item } = this.activeDrag;
      this.activeDrag = null;
      this.viewer.controls.enabled = true;
      item.faceMat.opacity = this.hoveredItem === item ? 0.16 : 0.0;
      this._updateHandleScale(item, this.hoveredItem === item ? 1.25 : 1.0);
      dom.style.cursor = this.hoveredItem ? 'grab' : '';
      this.viewer.requestRender(2);
    };

    window.addEventListener('pointerup', endDrag);
    window.addEventListener('pointercancel', endDrag);

    dom.addEventListener(
      'pointerup',
      (e) => {
        if (this._suppressNextPointerUp) {
          this._suppressNextPointerUp = false;
          e.stopImmediatePropagation();
        }
      },
      { capture: true }
    );
  }

  initFromModelBBox(spBBox) {
    if (!spBBox || !spBBox.every(Number.isFinite)) return;
    const pad = 0.2;
    this.bounds = [
      spBBox[0] - pad,
      spBBox[1] - pad,
      spBBox[2] - pad,
      spBBox[3] + pad,
      spBBox[4] + pad,
      spBBox[5] + pad,
    ];
    this.current = [...this.bounds];
    const maxSpan = Math.max(
      this.bounds[3] - this.bounds[0],
      this.bounds[4] - this.bounds[1],
      this.bounds[5] - this.bounds[2],
      2
    );
    this._baseHandleScale = Math.max(0.25, Math.min(2.5, maxSpan * 0.04));
    this.setEnabled(false);
  }

  setStencilCap(enabled) {
    this.stencilCapEnabled = Boolean(enabled);
    this._rebuildStencilCaps();
    this.viewer.requestRender(2);
  }

  _clearStencilCaps() {
    while (this.stencilGroup.children.length > 0) {
      const ch = this.stencilGroup.children.pop();
      if (ch.userData?.ownGeom && ch.geometry) ch.geometry.dispose();
      if (ch.material) ch.material.dispose();
    }
    this.capMeshes = [];
    this.stencilGroup.visible = false;
  }

  _rebuildStencilCaps() {
    this._clearStencilCaps();
    if (!this.enabled || !this.stencilCapEnabled || !this.viewer.batches.length) return;

    const planeGeom = new THREE.PlaneGeometry(1, 1);
    const pMatPos = this.viewer.modelGroup.position;

    for (let pi = 0; pi < 6; pi++) {
      const plane = this.planes[pi];
      const otherPlanes = this.planes.filter((_, idx) => idx !== pi);

      const backMat = new THREE.MeshBasicMaterial({
        colorWrite: false,
        depthWrite: false,
        depthTest: false,
        side: THREE.BackSide,
        clippingPlanes: [plane],
        stencilWrite: true,
        stencilRef: 0,
        stencilFunc: THREE.AlwaysStencilFunc,
        stencilFail: THREE.IncrementWrapStencilOp,
        stencilZFail: THREE.IncrementWrapStencilOp,
        stencilZPass: THREE.IncrementWrapStencilOp,
      });
      const frontMat = new THREE.MeshBasicMaterial({
        colorWrite: false,
        depthWrite: false,
        depthTest: false,
        side: THREE.FrontSide,
        clippingPlanes: [plane],
        stencilWrite: true,
        stencilRef: 0,
        stencilFunc: THREE.AlwaysStencilFunc,
        stencilFail: THREE.DecrementWrapStencilOp,
        stencilZFail: THREE.DecrementWrapStencilOp,
        stencilZPass: THREE.DecrementWrapStencilOp,
      });

      const maskGroup = new THREE.Group();
      maskGroup.rotation.x = -Math.PI / 2;
      maskGroup.position.copy(pMatPos);
      for (const b of this.viewer.batches) {
        if (!b.mesh.visible) continue;
        const mBack = new THREE.Mesh(b.mesh.geometry, backMat);
        mBack.renderOrder = pi + 1;
        const mFront = new THREE.Mesh(b.mesh.geometry, frontMat);
        mFront.renderOrder = pi + 1;
        maskGroup.add(mBack, mFront);
      }
      this.stencilGroup.add(maskGroup);

      const capMat = new THREE.MeshStandardMaterial({
        color: 0x38bdf8,
        metalness: 0.15,
        roughness: 0.65,
        side: THREE.DoubleSide,
        clippingPlanes: otherPlanes,
        stencilWrite: true,
        stencilRef: 0,
        stencilFunc: THREE.NotEqualStencilFunc,
        stencilFail: THREE.ReplaceStencilOp,
        stencilZFail: THREE.ReplaceStencilOp,
        stencilZPass: THREE.ReplaceStencilOp,
      });
      const capMesh = new THREE.Mesh(planeGeom, capMat);
      capMesh.userData.ownGeom = pi === 0;
      capMesh.renderOrder = pi + 1.1;
      capMesh.onAfterRender = (renderer) => renderer.clearStencil();
      this.stencilGroup.add(capMesh);
      this.capMeshes.push({ pi, plane, mesh: capMesh });
    }
    this.stencilGroup.visible = true;
    this._syncCapMeshes();
  }

  _syncCapMeshes() {
    if (!this.stencilGroup.visible || this.capMeshes.length === 0) return;
    const size = this.boxHelper.scale;
    const center = this.boxHelper.position;
    const maxDim = Math.max(size.x, size.y, size.z, 10) * 1.5;
    const coplanar = new THREE.Vector3();
    const target = new THREE.Vector3();
    for (const { plane, mesh } of this.capMeshes) {
      plane.coplanarPoint(coplanar);
      const dist = plane.distanceToPoint(center);
      coplanar.copy(center).addScaledVector(plane.normal, -dist);
      mesh.position.copy(coplanar);
      target.copy(coplanar).sub(plane.normal);
      mesh.lookAt(target);
      mesh.scale.set(maxDim, maxDim, 1);
    }
  }

  setEnabled(enabled) {
    this.enabled = Boolean(enabled);
    this.viewer.renderer.localClippingEnabled = this.enabled;
    this.gizmoGroup.visible = this.enabled && this.showBox;
    if (this.enabled) {
      this._updatePlanes();
      this.viewer.setClippingPlanes(this.planes);
      if (this.stencilCapEnabled) this._rebuildStencilCaps();
    } else {
      this._setHovered(null);
      this._clearStencilCaps();
      this.viewer.setClippingPlanes([]);
    }
    this.viewer.requestRender(2);
  }

  setShowBox(show) {
    this.showBox = Boolean(show);
    this.gizmoGroup.visible = this.enabled && this.showBox;
    if (!this.showBox) this._setHovered(null);
    this.viewer.requestRender(2);
  }

  setRange(axis, minVal, maxVal) {
    const idx = axis === 'x' ? 0 : axis === 'y' ? 1 : 2;
    this.current[idx] = Math.min(minVal, maxVal - 0.05);
    this.current[idx + 3] = Math.max(maxVal, minVal + 0.05);
    if (this.enabled) {
      this._updatePlanes();
      this.viewer.requestRender(2);
    }
  }

  reset() {
    this.current = [...this.bounds];
    if (this.enabled) {
      this._updatePlanes();
      this.viewer.requestRender(2);
    }
  }

  getState() {
    return { enabled: this.enabled, current: [...this.current] };
  }

  applyState(st) {
    if (!st) return;
    if (Array.isArray(st.current) && st.current.length === 6) {
      this.current = [...st.current];
    }
    this.setEnabled(Boolean(st.enabled));
  }

  _updatePlanes() {
    const p = this.viewer.modelGroup.position;
    const [spMinX, spMinY, spMinZ, spMaxX, spMaxY, spMaxZ] = this.current;

    const wMinX = spMinX + p.x;
    const wMaxX = spMaxX + p.x;
    const wMinY = spMinZ + p.y;
    const wMaxY = spMaxZ + p.y;
    const wMinZ = -spMaxY + p.z;
    const wMaxZ = -spMinY + p.z;

    this.planes[0].set(new THREE.Vector3(1, 0, 0), -wMinX);
    this.planes[1].set(new THREE.Vector3(-1, 0, 0), wMaxX);
    this.planes[2].set(new THREE.Vector3(0, 1, 0), -wMinY);
    this.planes[3].set(new THREE.Vector3(0, -1, 0), wMaxY);
    this.planes[4].set(new THREE.Vector3(0, 0, 1), -wMinZ);
    this.planes[5].set(new THREE.Vector3(0, 0, -1), wMaxZ);

    const sx = Math.max(0.01, wMaxX - wMinX);
    const sy = Math.max(0.01, wMaxY - wMinY);
    const sz = Math.max(0.01, wMaxZ - wMinZ);
    const cx = (wMinX + wMaxX) * 0.5;
    const cy = (wMinY + wMaxY) * 0.5;
    const cz = (wMinZ + wMaxZ) * 0.5;

    this.boxHelper.scale.set(sx, sy, sz);
    this.boxHelper.position.set(cx, cy, cz);

    for (const item of this.faceItems) {
      const k = item.def.key;
      if (k === 'xMin') {
        item.faceMesh.position.set(wMinX, cy, cz);
        item.faceMesh.scale.set(sz, sy, 1);
        item.handleGroup.position.set(wMinX, cy, cz);
      } else if (k === 'xMax') {
        item.faceMesh.position.set(wMaxX, cy, cz);
        item.faceMesh.scale.set(sz, sy, 1);
        item.handleGroup.position.set(wMaxX, cy, cz);
      } else if (k === 'zMin') {
        item.faceMesh.position.set(cx, wMinY, cz);
        item.faceMesh.scale.set(sx, sz, 1);
        item.handleGroup.position.set(cx, wMinY, cz);
      } else if (k === 'zMax') {
        item.faceMesh.position.set(cx, wMaxY, cz);
        item.faceMesh.scale.set(sx, sz, 1);
        item.handleGroup.position.set(cx, wMaxY, cz);
      } else if (k === 'yMax') {
        item.faceMesh.position.set(cx, cy, wMinZ);
        item.faceMesh.scale.set(sx, sy, 1);
        item.handleGroup.position.set(cx, cy, wMinZ);
      } else if (k === 'yMin') {
        item.faceMesh.position.set(cx, cy, wMaxZ);
        item.faceMesh.scale.set(sx, sy, 1);
        item.handleGroup.position.set(cx, cy, wMaxZ);
      }
      const mult = this.activeDrag?.item === item ? 1.35 : this.hoveredItem === item ? 1.25 : 1.0;
      this._updateHandleScale(item, mult);
    }
    this._syncCapMeshes();
  }
}
