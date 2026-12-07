import * as THREE from 'three';

export class ViewpointManager {
  constructor(viewer, sectionManager, pinLayer, onUpdate = null) {
    this.viewer = viewer;
    this.sectionManager = sectionManager;
    this.pinLayer = pinLayer;
    this.onUpdate = onUpdate;

    this.viewpoints = [];
    this.pinMode = false;
    this._nextId = 1;
    this.pinElements = new Map();
  }

  setPinMode(enabled) {
    this.pinMode = Boolean(enabled);
    this.viewer.renderer.domElement.style.cursor = this.pinMode ? 'copy' : '';
  }

  saveCurrentViewpoint(title, note = '', pinHit = null) {
    const id = this._nextId++;
    this.viewer.renderer.render(this.viewer.scene, this.viewer.camera);
    let thumbnail = '';
    try {
      thumbnail = this.viewer.renderer.domElement.toDataURL('image/jpeg', 0.65);
    } catch {
      thumbnail = '';
    }

    const vp = {
      id,
      title: title || `视点 #${id}`,
      note: note || '',
      status: '待处理',
      cameraPos: this.viewer.camera.position.toArray(),
      target: this.viewer.controls.target.toArray(),
      renderMode: this.viewer.renderMode,
      section: this.sectionManager.getState(),
      pinWorld: pinHit ? pinHit.worldPoint.toArray() : null,
      pinSp: pinHit ? [...pinHit.spPoint] : null,
      thumbnail,
      createdAt: new Date().toLocaleTimeString(),
    };

    this.viewpoints.push(vp);
    if (vp.pinWorld) {
      this._createPinEl(vp);
      this.updatePinPositions();
    }
    if (this.onUpdate) this.onUpdate(this.viewpoints);
    return vp;
  }

  activateViewpoint(id) {
    const vp = this.viewpoints.find((v) => v.id === id);
    if (!vp) return;
    this.viewer.camera.position.fromArray(vp.cameraPos);
    this.viewer.controls.target.fromArray(vp.target);
    this.viewer.controls.update();
    if (vp.renderMode) this.viewer.applyRenderMode(vp.renderMode);
    if (vp.section) this.sectionManager.applyState(vp.section);
    this.viewer.requestRender(3);
  }

  cycleStatus(id) {
    const vp = this.viewpoints.find((v) => v.id === id);
    if (!vp) return;
    const order = ['待处理', '已确认', '已解决'];
    vp.status = order[(order.indexOf(vp.status) + 1) % order.length];
    const el = this.pinElements.get(id);
    if (el) el.dataset.status = vp.status;
    if (this.onUpdate) this.onUpdate(this.viewpoints);
  }

  deleteViewpoint(id) {
    const idx = this.viewpoints.findIndex((v) => v.id === id);
    if (idx === -1) return;
    this.viewpoints.splice(idx, 1);
    const el = this.pinElements.get(id);
    if (el) {
      el.remove();
      this.pinElements.delete(id);
    }
    if (this.onUpdate) this.onUpdate(this.viewpoints);
  }

  _createPinEl(vp) {
    const div = document.createElement('button');
    div.className = 'review-pin';
    div.dataset.status = vp.status;
    div.textContent = String(vp.id);
    div.title = `${vp.title}${vp.note ? '\n' + vp.note : ''}`;
    div.addEventListener('click', (e) => {
      e.stopPropagation();
      this.activateViewpoint(vp.id);
    });
    this.pinLayer.appendChild(div);
    this.pinElements.set(vp.id, div);
  }

  updatePinPositions() {
    const tmp = new THREE.Vector3();
    for (const vp of this.viewpoints) {
      if (!vp.pinWorld) continue;
      const el = this.pinElements.get(vp.id);
      if (!el) continue;
      tmp.fromArray(vp.pinWorld);
      const screen = this.viewer.projectToScreen(tmp);
      if (!screen || !screen.visible) {
        el.style.display = 'none';
      } else {
        el.style.display = 'flex';
        el.style.transform = `translate(-50%, -100%) translate(${screen.x}px, ${screen.y}px)`;
      }
    }
  }

  exportJson() {
    const clean = this.viewpoints.map(({ thumbnail, ...rest }) => rest);
    return JSON.stringify({ app: 'ViewVue', version: 1, viewpoints: clean }, null, 2);
  }

  importJson(jsonText) {
    const parsed = JSON.parse(jsonText);
    const list = Array.isArray(parsed.viewpoints) ? parsed.viewpoints : [];
    for (const item of list) {
      const id = this._nextId++;
      const vp = { ...item, id, thumbnail: '' };
      this.viewpoints.push(vp);
      if (vp.pinWorld) this._createPinEl(vp);
    }
    this.updatePinPositions();
    if (this.onUpdate) this.onUpdate(this.viewpoints);
    return list.length;
  }
}
