import * as THREE from 'three';

export class SectionManager {
  constructor(viewer) {
    this.viewer = viewer;
    this.enabled = false;
    this.showBox = true;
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

    const boxGeom = new THREE.BoxGeometry(1, 1, 1);
    const edges = new THREE.EdgesGeometry(boxGeom);
    const mat = new THREE.LineBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.75 });
    this.boxHelper = new THREE.LineSegments(edges, mat);
    this.boxHelper.visible = false;
    this.viewer.scene.add(this.boxHelper);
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
    this.setEnabled(false);
  }

  setEnabled(enabled) {
    this.enabled = Boolean(enabled);
    this.viewer.renderer.localClippingEnabled = this.enabled;
    this.boxHelper.visible = this.enabled && this.showBox;
    if (this.enabled) {
      this._updatePlanes();
      this.viewer.setClippingPlanes(this.planes);
    } else {
      this.viewer.setClippingPlanes([]);
    }
    this.viewer.requestRender(2);
  }

  setShowBox(show) {
    this.showBox = Boolean(show);
    this.boxHelper.visible = this.enabled && this.showBox;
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
    this.boxHelper.scale.set(sx, sy, sz);
    this.boxHelper.position.set((wMinX + wMaxX) * 0.5, (wMinY + wMaxY) * 0.5, (wMinZ + wMaxZ) * 0.5);
  }
}
