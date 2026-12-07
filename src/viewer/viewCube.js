import * as THREE from 'three';

/**
 * Plant-Engineering 3D ViewCube (E / N / U) + Synced Bottom-Left 3D Axis Triad.
 * Uses SmartPlant 3D plant orientation:
 *   +X = E (East), -Z = N (North), +Y = U (Up / Elevation)
 */
export class ViewCube {
  constructor(container, viewer) {
    this.container = container;
    this.viewer = viewer;
    this._mat = new THREE.Matrix4();

    // 1. Top-right interactive E/N/U ViewCube
    this.root = document.createElement('div');
    this.root.className = 'viewcube-wrap';
    this.root.innerHTML = `
      <button class="vc-home" title="回到等轴默认视角 (F)">⌂</button>
      <div class="vc-scene">
        <div class="vc-cube">
          <button class="vc-face vc-front" data-vc="front" title="南视图 (South)">S</button>
          <button class="vc-face vc-back" data-vc="back" title="北视图 (North)">N</button>
          <button class="vc-face vc-right" data-vc="right" title="东视图 (East)">E</button>
          <button class="vc-face vc-left" data-vc="left" title="西视图 (West)">W</button>
          <button class="vc-face vc-top" data-vc="top" title="顶视图 (Up / 俯视)">U</button>
          <button class="vc-face vc-bottom" data-vc="bottom" title="底视图 (Down / 仰视)">D</button>
        </div>
      </div>
    `;
    this.cubeEl = this.root.querySelector('.vc-cube');
    this.container.appendChild(this.root);

    this.root.querySelector('.vc-home').addEventListener('click', (e) => {
      e.stopPropagation();
      this.viewer.setStandardView('iso');
    });

    this.root.querySelectorAll('[data-vc]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        this.viewer.setStandardView(btn.dataset.vc);
      });
    });

    // 2. Bottom-left synced 3D Plant Axis Triad (E / N / U)
    this.triad = document.createElement('div');
    this.triad.className = 'enu-triad';
    this.triad.innerHTML = `
      <svg viewBox="0 0 84 84" width="84" height="84" aria-hidden="true">
        <g class="triad-lines" stroke-width="2.4" stroke-linecap="round"></g>
        <g class="triad-labels" font-size="11" font-weight="700" text-anchor="middle" dominant-baseline="central"></g>
      </svg>
    `;
    this.triadLines = this.triad.querySelector('.triad-lines');
    this.triadLabels = this.triad.querySelector('.triad-labels');
    this.container.appendChild(this.triad);

    this._axes = [
      { key: 'E', vec: new THREE.Vector3(1, 0, 0), color: '#ef4444' },  // East (+X)
      { key: 'N', vec: new THREE.Vector3(0, 0, -1), color: '#3b82f6' }, // North (-Z in Three.js)
      { key: 'U', vec: new THREE.Vector3(0, 1, 0), color: '#22c55e' },  // Up (+Y)
    ];
    this._tmp = new THREE.Vector3();
  }

  update() {
    if (!this.cubeEl || !this.viewer?.camera) return;
    this._mat.extractRotation(this.viewer.camera.matrixWorldInverse);
    const e = this._mat.elements;
    const css = [
      e[0], -e[1], e[2], 0,
      -e[4], e[5], -e[6], 0,
      e[8], -e[9], e[10], 0,
      0, 0, 0, 1,
    ];
    this.cubeEl.style.transform = `translateZ(-36px) matrix3d(${css.map((v) => v.toFixed(5)).join(',')})`;

    // Update 2D projected E/N/U axis triad sorted back-to-front by Z
    const cx = 42;
    const cy = 42;
    const len = 24;
    const projected = this._axes.map((ax) => {
      this._tmp.copy(ax.vec).applyMatrix4(this._mat);
      return {
        key: ax.key,
        color: ax.color,
        x: cx + this._tmp.x * len,
        y: cy - this._tmp.y * len,
        lx: cx + this._tmp.x * (len + 10),
        ly: cy - this._tmp.y * (len + 10),
        z: this._tmp.z,
      };
    });
    projected.sort((a, b) => a.z - b.z);

    let linesHtml = '';
    let labelsHtml = '';
    for (const p of projected) {
      linesHtml += `<line x1="${cx}" y1="${cy}" x2="${p.x.toFixed(1)}" y2="${p.y.toFixed(1)}" stroke="${p.color}" />`;
      linesHtml += `<circle cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="2.2" fill="${p.color}" />`;
      labelsHtml += `<text x="${p.lx.toFixed(1)}" y="${p.ly.toFixed(1)}" fill="${p.color}" style="paint-order:stroke;stroke:rgba(9,13,20,0.85);stroke-width:3px">${p.key}</text>`;
    }
    linesHtml += `<circle cx="${cx}" cy="${cy}" r="2.6" fill="#cbd5e1" />`;
    this.triadLines.innerHTML = linesHtml;
    this.triadLabels.innerHTML = labelsHtml;
  }
}
