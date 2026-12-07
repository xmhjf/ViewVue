import * as THREE from 'three';

export class MeasureManager {
  constructor(viewer, labelLayer, onUpdate = null) {
    this.viewer = viewer;
    this.labelLayer = labelLayer;
    this.onUpdate = onUpdate;

    this.mode = 'none';
    this.pendingPoint = null;
    this.measurements = [];
    this._nextId = 1;

    this.rootGroup = new THREE.Group();
    this.rootGroup.renderOrder = 20;
    this.viewer.scene.add(this.rootGroup);

    this.pendingMarker = null;
    this._dotGeom = new THREE.SphereGeometry(0.06, 12, 12);
    this._dotMat = new THREE.MeshBasicMaterial({ color: 0xfacc15, depthTest: false });
    this._lineMat = new THREE.LineBasicMaterial({ color: 0xfacc15, depthTest: false });
  }

  setMode(mode) {
    this.mode = mode;
    this._clearPending();
    this.viewer.renderer.domElement.style.cursor = mode === 'none' ? '' : 'crosshair';
  }

  _clearPending() {
    this.pendingPoint = null;
    if (this.pendingMarker) {
      this.rootGroup.remove(this.pendingMarker);
      this.pendingMarker = null;
      this.viewer.requestRender(2);
    }
  }

  handlePick(hit) {
    if (this.mode === 'none' || !hit) return false;

    if (this.mode === 'coords') {
      const id = this._nextId++;
      const g = new THREE.Group();
      const dot = new THREE.Mesh(this._dotGeom, this._dotMat);
      dot.position.copy(hit.worldPoint);
      g.add(dot);
      this.rootGroup.add(g);

      const [sx, sy, sz] = hit.spPoint;
      const labelEl = this._createLabelEl(
        `#${id} E:${sx.toFixed(3)} N:${sy.toFixed(3)} EL:${sz.toFixed(3)} m`
      );
      this.measurements.push({
        id,
        type: 'coords',
        p1: hit,
        p2: null,
        dist: 0,
        dx: 0,
        dy: 0,
        dz: 0,
        anchorWorld: hit.worldPoint.clone(),
        group: g,
        labelEl,
      });
      this.updateLabels();
      this.viewer.requestRender(2);
      if (this.onUpdate) this.onUpdate(this.measurements);
      return true;
    }

    if (this.mode === 'distance') {
      if (!this.pendingPoint) {
        this.pendingPoint = hit;
        this.pendingMarker = new THREE.Mesh(this._dotGeom, this._dotMat);
        this.pendingMarker.position.copy(hit.worldPoint);
        this.rootGroup.add(this.pendingMarker);
        this.viewer.requestRender(2);
        return true;
      }

      const p1 = this.pendingPoint;
      const p2 = hit;
      this._clearPending();

      const dx = p2.spPoint[0] - p1.spPoint[0];
      const dy = p2.spPoint[1] - p1.spPoint[1];
      const dz = p2.spPoint[2] - p1.spPoint[2];
      const dist = Math.hypot(dx, dy, dz);

      const id = this._nextId++;
      const g = new THREE.Group();
      const d1 = new THREE.Mesh(this._dotGeom, this._dotMat);
      d1.position.copy(p1.worldPoint);
      const d2 = new THREE.Mesh(this._dotGeom, this._dotMat);
      d2.position.copy(p2.worldPoint);
      const lineGeom = new THREE.BufferGeometry().setFromPoints([p1.worldPoint, p2.worldPoint]);
      const line = new THREE.Line(lineGeom, this._lineMat);
      g.add(d1, d2, line);
      this.rootGroup.add(g);

      const mid = new THREE.Vector3().addVectors(p1.worldPoint, p2.worldPoint).multiplyScalar(0.5);
      const labelEl = this._createLabelEl(
        `#${id} ${dist.toFixed(3)} m (ΔX:${dx.toFixed(2)} ΔY:${dy.toFixed(2)} ΔZ:${dz.toFixed(2)})`
      );

      this.measurements.push({
        id,
        type: 'distance',
        p1,
        p2,
        dist,
        dx,
        dy,
        dz,
        anchorWorld: mid,
        group: g,
        labelEl,
      });

      this.updateLabels();
      this.viewer.requestRender(2);
      if (this.onUpdate) this.onUpdate(this.measurements);
      return true;
    }

    return false;
  }

  _createLabelEl(text) {
    const div = document.createElement('div');
    div.className = 'measure-label';
    div.textContent = text;
    this.labelLayer.appendChild(div);
    return div;
  }

  updateLabels() {
    for (const m of this.measurements) {
      const screen = this.viewer.projectToScreen(m.anchorWorld);
      if (!screen || !screen.visible) {
        m.labelEl.style.display = 'none';
      } else {
        m.labelEl.style.display = 'block';
        m.labelEl.style.transform = `translate(-50%, -100%) translate(${screen.x}px, ${screen.y - 6}px)`;
      }
    }
  }

  removeMeasurement(id) {
    const idx = this.measurements.findIndex((m) => m.id === id);
    if (idx === -1) return;
    const [m] = this.measurements.splice(idx, 1);
    this.rootGroup.remove(m.group);
    m.group.traverse((o) => {
      if (o.geometry && o.geometry !== this._dotGeom) o.geometry.dispose();
    });
    m.labelEl.remove();
    this.viewer.requestRender(2);
    if (this.onUpdate) this.onUpdate(this.measurements);
  }

  clearAll() {
    this._clearPending();
    for (const m of this.measurements) {
      this.rootGroup.remove(m.group);
      m.group.traverse((o) => {
        if (o.geometry && o.geometry !== this._dotGeom) o.geometry.dispose();
      });
      m.labelEl.remove();
    }
    this.measurements = [];
    this.viewer.requestRender(2);
    if (this.onUpdate) this.onUpdate(this.measurements);
  }
}
