import * as THREE from 'three';

/**
 * CAD-Grade 3D Measurement Manager (G3D Review / Navisworks parity):
 *  - Modes: 'distance' (2-pt), 'chain' (continuous polyline), 'angle' (3-pt), 'coords' (E/N/EL)
 *  - Axis Lock: 'free' | 'x' (East) | 'y' (North) | 'z' (Elevation)
 *  - Live 4-type CAD Geometry Snap: Vertex (● red), Midpoint (◆ cyan), Edge (/ amber), Face (▲ green)
 *  - Live rubber-band preview, m / mm unit toggle, XYZ delta toggle, Undo & Clear
 */
export class MeasureManager {
  constructor(viewer, labelLayer, onUpdate = null) {
    this.viewer = viewer;
    this.labelLayer = labelLayer;
    this.onUpdate = onUpdate;

    this.mode = 'none'; // 'none' | 'distance' | 'chain' | 'angle' | 'coords'
    this.axisLock = 'free'; // 'free' | 'x' | 'y' | 'z'
    this.showXYZ = true;
    this.unit = 'm'; // 'm' | 'mm'

    this.pendingPoints = [];
    this.activeChain = null;
    this.measurements = [];
    this._nextId = 1;

    this.rootGroup = new THREE.Group();
    this.rootGroup.renderOrder = 20;
    this.viewer.scene.add(this.rootGroup);

    this.pendingGroup = new THREE.Group();
    this.rootGroup.add(this.pendingGroup);

    this._dotGeom = new THREE.SphereGeometry(0.055, 12, 12);
    this._dotMat = new THREE.MeshBasicMaterial({ color: 0xfacc15, depthTest: false });
    this._lineMat = new THREE.LineBasicMaterial({ color: 0xfacc15, depthTest: false });
    this._previewLineMat = new THREE.LineBasicMaterial({ color: 0x38bdf8, depthTest: false, transparent: true, opacity: 0.85 });

    this.previewLineGeom = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3()]);
    this.previewLine = new THREE.Line(this.previewLineGeom, this._previewLineMat);
    this.previewLine.visible = false;
    this.rootGroup.add(this.previewLine);

    this.snapEl = document.createElement('div');
    this.snapEl.className = 'snap-cursor hidden';
    this.labelLayer.appendChild(this.snapEl);

    this.previewLabelEl = document.createElement('div');
    this.previewLabelEl.className = 'measure-label preview hidden';
    this.labelLayer.appendChild(this.previewLabelEl);

    this._lastSnapHit = null;
    this._bindHoverSnap();
  }

  _bindHoverSnap() {
    const dom = this.viewer.renderer.domElement;
    dom.addEventListener('pointermove', (e) => {
      if (this.mode === 'none') return;
      const rawHit = this.viewer.pickSurface(e.clientX, e.clientY);
      if (!rawHit) {
        this._lastSnapHit = null;
        this.snapEl.classList.add('hidden');
        this.previewLine.visible = false;
        this.previewLabelEl.classList.add('hidden');
        this.viewer.requestRender(1);
        return;
      }
      const snapped = this._computeSnap(rawHit, e.clientX, e.clientY);
      this._lastSnapHit = snapped;

      const scr = this.viewer.projectToScreen(snapped.worldPoint);
      if (scr && scr.visible) {
        this.snapEl.className = `snap-cursor snap-${snapped.snapType}`;
        this.snapEl.style.transform = `translate(-50%, -50%) translate(${scr.x}px, ${scr.y}px)`;
      } else {
        this.snapEl.classList.add('hidden');
      }

      const anchor = this._getCurrentAnchor();
      if (anchor && (this.mode === 'distance' || this.mode === 'chain' || this.mode === 'angle')) {
        const eff = this._applyAxisLock(anchor, snapped);
        const pos = this.previewLineGeom.getAttribute('position');
        pos.setXYZ(0, anchor.worldPoint.x, anchor.worldPoint.y, anchor.worldPoint.z);
        pos.setXYZ(1, eff.worldPoint.x, eff.worldPoint.y, eff.worldPoint.z);
        pos.needsUpdate = true;
        this.previewLine.visible = true;

        const dx = eff.spPoint[0] - anchor.spPoint[0];
        const dy = eff.spPoint[1] - anchor.spPoint[1];
        const dz = eff.spPoint[2] - anchor.spPoint[2];
        const d = Math.hypot(dx, dy, dz);
        const mid = new THREE.Vector3().addVectors(anchor.worldPoint, eff.worldPoint).multiplyScalar(0.5);
        const mScr = this.viewer.projectToScreen(mid);
        if (mScr && mScr.visible) {
          this.previewLabelEl.textContent = this._formatLen(d);
          this.previewLabelEl.classList.remove('hidden');
          this.previewLabelEl.style.transform = `translate(-50%, -100%) translate(${mScr.x}px, ${mScr.y - 6}px)`;
        }
        this.viewer.requestRender(1);
      } else {
        this.previewLine.visible = false;
        this.previewLabelEl.classList.add('hidden');
      }
    });

    dom.addEventListener('contextmenu', (e) => {
      if (this.mode === 'chain' && this.activeChain) {
        e.preventDefault();
        this._finishChain();
      }
    });
  }

  _getCurrentAnchor() {
    if (this.mode === 'chain' && this.activeChain) {
      return this.activeChain.points[this.activeChain.points.length - 1];
    }
    if (this.pendingPoints.length > 0) {
      return this.pendingPoints[this.pendingPoints.length - 1];
    }
    return null;
  }

  _computeSnap(rawHit, clientX, clientY) {
    const rect = this.viewer.renderer.domElement.getBoundingClientRect();
    const px = clientX - rect.left;
    const py = clientY - rect.top;

    if (!rawHit.triWorldVerts || rawHit.triWorldVerts.length !== 3) {
      return { ...rawHit, snapType: 'face' };
    }
    const [v0, v1, v2] = rawHit.triWorldVerts;

    let bestV = null;
    let bestVDist = 14;
    for (const v of [v0, v1, v2]) {
      const s = this.viewer.projectToScreen(v);
      if (!s || !s.visible) continue;
      const d = Math.hypot(s.x - px, s.y - py);
      if (d < bestVDist) {
        bestVDist = d;
        bestV = v;
      }
    }
    if (bestV) {
      return {
        ...rawHit,
        worldPoint: bestV.clone(),
        spPoint: this.viewer.worldToSpPoint(bestV),
        snapType: 'vertex',
      };
    }

    const edges = [[v0, v1], [v1, v2], [v2, v0]];
    let bestM = null;
    let bestMDist = 12;
    for (const [a, b] of edges) {
      const m = new THREE.Vector3().addVectors(a, b).multiplyScalar(0.5);
      const s = this.viewer.projectToScreen(m);
      if (!s || !s.visible) continue;
      const d = Math.hypot(s.x - px, s.y - py);
      if (d < bestMDist) {
        bestMDist = d;
        bestM = m;
      }
    }
    if (bestM) {
      return {
        ...rawHit,
        worldPoint: bestM,
        spPoint: this.viewer.worldToSpPoint(bestM),
        snapType: 'midpoint',
      };
    }

    let bestE = null;
    let bestEDist = 10;
    const ab = new THREE.Vector3();
    const ap = new THREE.Vector3();
    for (const [a, b] of edges) {
      ab.subVectors(b, a);
      const lenSq = ab.lengthSq();
      if (lenSq < 1e-10) continue;
      ap.subVectors(rawHit.worldPoint, a);
      const t = Math.max(0, Math.min(1, ap.dot(ab) / lenSq));
      const pt = a.clone().addScaledVector(ab, t);
      const s = this.viewer.projectToScreen(pt);
      if (!s || !s.visible) continue;
      const d = Math.hypot(s.x - px, s.y - py);
      if (d < bestEDist) {
        bestEDist = d;
        bestE = pt;
      }
    }
    if (bestE) {
      return {
        ...rawHit,
        worldPoint: bestE,
        spPoint: this.viewer.worldToSpPoint(bestE),
        snapType: 'edge',
      };
    }

    return { ...rawHit, snapType: 'face' };
  }

  _applyAxisLock(anchor, target) {
    if (this.axisLock === 'free' || !anchor) return target;
    const sp = [...anchor.spPoint];
    if (this.axisLock === 'x') sp[0] = target.spPoint[0];
    else if (this.axisLock === 'y') sp[1] = target.spPoint[1];
    else if (this.axisLock === 'z') sp[2] = target.spPoint[2];
    const worldPoint = this.viewer.spToWorldPoint(sp);
    return { ...target, spPoint: sp, worldPoint };
  }

  setMode(mode) {
    this.mode = mode;
    this._clearPending();
    this._finishChain();
    this.snapEl.classList.add('hidden');
    this.previewLine.visible = false;
    this.previewLabelEl.classList.add('hidden');
    this.viewer.renderer.domElement.style.cursor = mode === 'none' ? '' : 'crosshair';
  }

  setAxisLock(lock) {
    this.axisLock = lock || 'free';
  }

  setShowXYZ(show) {
    this.showXYZ = Boolean(show);
    this.refreshLabels();
  }

  setUnit(unit) {
    this.unit = unit === 'mm' ? 'mm' : 'm';
    this.refreshLabels();
    if (this.onUpdate) this.onUpdate(this.measurements);
  }

  _formatLen(meters) {
    if (this.unit === 'mm') return `${Math.round(meters * 1000).toLocaleString()} mm`;
    return `${meters.toFixed(3)} m`;
  }

  _formatShort(meters) {
    if (this.unit === 'mm') return `${Math.round(meters * 1000)}`;
    return meters.toFixed(2);
  }

  _formatCoord(meters) {
    if (this.unit === 'mm') return `${Math.round(meters * 1000)}`;
    return meters.toFixed(3);
  }

  _clearPending() {
    this.pendingPoints = [];
    while (this.pendingGroup.children.length > 0) {
      const ch = this.pendingGroup.children.pop();
      if (ch.geometry && ch.geometry !== this._dotGeom) ch.geometry.dispose();
    }
    this.previewLine.visible = false;
    this.previewLabelEl.classList.add('hidden');
    this.viewer.requestRender(2);
  }

  _finishChain() {
    this.activeChain = null;
    this.previewLine.visible = false;
    this.previewLabelEl.classList.add('hidden');
  }

  _formatMeasurementLabel(m) {
    if (m.type === 'coords') {
      const [sx, sy, sz] = m.p1.spPoint;
      return `#${m.id} E:${this._formatCoord(sx)} N:${this._formatCoord(sy)} EL:${this._formatCoord(sz)} ${this.unit}`;
    }
    if (m.type === 'distance') {
      const base = `#${m.id} ${this._formatLen(m.dist)}`;
      if (!this.showXYZ) return base;
      return `${base} (ΔX:${this._formatShort(m.dx)} ΔY:${this._formatShort(m.dy)} ΔZ:${this._formatShort(m.dz)})`;
    }
    if (m.type === 'chain') {
      return `#${m.id} 总长 ${this._formatLen(m.dist)} (${m.points.length - 1}段)`;
    }
    if (m.type === 'angle') {
      return `#${m.id} ∠ ${m.angleDeg.toFixed(2)}°`;
    }
    return `#${m.id}`;
  }

  refreshLabels() {
    for (const m of this.measurements) {
      if (m.labelEl) m.labelEl.textContent = this._formatMeasurementLabel(m);
    }
  }

  handlePick(rawHit) {
    if (this.mode === 'none' || !rawHit) return false;
    const hit = this._lastSnapHit || { ...rawHit, snapType: 'face' };

    if (this.mode === 'coords') {
      const id = this._nextId++;
      const g = new THREE.Group();
      const dot = new THREE.Mesh(this._dotGeom, this._dotMat);
      dot.position.copy(hit.worldPoint);
      g.add(dot);
      this.rootGroup.add(g);

      const m = {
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
        labelEl: null,
      };
      m.labelEl = this._createLabelEl(this._formatMeasurementLabel(m));
      this.measurements.push(m);
      this.updateLabels();
      this.viewer.requestRender(2);
      if (this.onUpdate) this.onUpdate(this.measurements);
      return true;
    }

    if (this.mode === 'distance') {
      if (this.pendingPoints.length === 0) {
        this.pendingPoints.push(hit);
        const dot = new THREE.Mesh(this._dotGeom, this._dotMat);
        dot.position.copy(hit.worldPoint);
        this.pendingGroup.add(dot);
        this.viewer.requestRender(2);
        return true;
      }

      const p1 = this.pendingPoints[0];
      const p2 = this._applyAxisLock(p1, hit);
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
      const m = {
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
        labelEl: null,
      };
      m.labelEl = this._createLabelEl(this._formatMeasurementLabel(m));
      this.measurements.push(m);
      this.updateLabels();
      this.viewer.requestRender(2);
      if (this.onUpdate) this.onUpdate(this.measurements);
      return true;
    }

    if (this.mode === 'chain') {
      if (!this.activeChain) {
        const id = this._nextId++;
        const g = new THREE.Group();
        const d0 = new THREE.Mesh(this._dotGeom, this._dotMat);
        d0.position.copy(hit.worldPoint);
        g.add(d0);
        this.rootGroup.add(g);

        const m = {
          id,
          type: 'chain',
          points: [hit],
          dist: 0,
          dx: 0,
          dy: 0,
          dz: 0,
          anchorWorld: hit.worldPoint.clone(),
          group: g,
          labelEl: this._createLabelEl(`#${id} 起点`),
        };
        this.activeChain = m;
        this.measurements.push(m);
        this.updateLabels();
        this.viewer.requestRender(2);
        if (this.onUpdate) this.onUpdate(this.measurements);
        return true;
      }

      const m = this.activeChain;
      const prev = m.points[m.points.length - 1];
      const next = this._applyAxisLock(prev, hit);
      const seg = Math.hypot(
        next.spPoint[0] - prev.spPoint[0],
        next.spPoint[1] - prev.spPoint[1],
        next.spPoint[2] - prev.spPoint[2]
      );
      m.points.push(next);
      m.dist += seg;
      m.anchorWorld = next.worldPoint.clone();

      const dot = new THREE.Mesh(this._dotGeom, this._dotMat);
      dot.position.copy(next.worldPoint);
      const lineGeom = new THREE.BufferGeometry().setFromPoints([prev.worldPoint, next.worldPoint]);
      const line = new THREE.Line(lineGeom, this._lineMat);
      m.group.add(dot, line);
      m.labelEl.textContent = this._formatMeasurementLabel(m);
      this.updateLabels();
      this.viewer.requestRender(2);
      if (this.onUpdate) this.onUpdate(this.measurements);
      return true;
    }

    if (this.mode === 'angle') {
      this.pendingPoints.push(hit);
      const dot = new THREE.Mesh(this._dotGeom, this._dotMat);
      dot.position.copy(hit.worldPoint);
      this.pendingGroup.add(dot);
      if (this.pendingPoints.length === 2) {
        const lg = new THREE.BufferGeometry().setFromPoints([
          this.pendingPoints[0].worldPoint,
          this.pendingPoints[1].worldPoint,
        ]);
        this.pendingGroup.add(new THREE.Line(lg, this._lineMat));
        this.viewer.requestRender(2);
        return true;
      }
      if (this.pendingPoints.length < 3) {
        this.viewer.requestRender(2);
        return true;
      }

      const [pA, pB, pC] = this.pendingPoints;
      this._clearPending();

      const v1 = new THREE.Vector3().subVectors(pA.worldPoint, pB.worldPoint).normalize();
      const v2 = new THREE.Vector3().subVectors(pC.worldPoint, pB.worldPoint).normalize();
      const cos = Math.max(-1, Math.min(1, v1.dot(v2)));
      const angleDeg = (Math.acos(cos) * 180) / Math.PI;

      const id = this._nextId++;
      const g = new THREE.Group();
      for (const p of [pA, pB, pC]) {
        const d = new THREE.Mesh(this._dotGeom, this._dotMat);
        d.position.copy(p.worldPoint);
        g.add(d);
      }
      const lineGeom = new THREE.BufferGeometry().setFromPoints([pA.worldPoint, pB.worldPoint, pC.worldPoint]);
      g.add(new THREE.Line(lineGeom, this._lineMat));
      this.rootGroup.add(g);

      const m = {
        id,
        type: 'angle',
        p1: pA,
        p2: pB,
        p3: pC,
        angleDeg,
        dist: 0,
        dx: 0,
        dy: 0,
        dz: 0,
        anchorWorld: pB.worldPoint.clone(),
        group: g,
        labelEl: null,
      };
      m.labelEl = this._createLabelEl(this._formatMeasurementLabel(m));
      this.measurements.push(m);
      this.updateLabels();
      this.viewer.requestRender(2);
      if (this.onUpdate) this.onUpdate(this.measurements);
      return true;
    }

    return false;
  }

  undo() {
    if (this.pendingPoints.length > 0) {
      this._clearPending();
      return;
    }
    if (this.measurements.length === 0) return;
    const last = this.measurements[this.measurements.length - 1];
    if (this.activeChain === last) this.activeChain = null;
    this.removeMeasurement(last.id);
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
    if (this.activeChain === m) this.activeChain = null;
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
    this._finishChain();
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
