import * as THREE from 'three';

/**
 * Interactive Navisworks-Style 3D ViewCube (CSS 3D synced to Three.js Camera).
 * Clicking any of the 6 faces or the Home button snaps the 3D camera cleanly.
 */
export class ViewCube {
  constructor(container, viewer) {
    this.container = container;
    this.viewer = viewer;
    this._mat = new THREE.Matrix4();

    this.root = document.createElement('div');
    this.root.className = 'viewcube-wrap';
    this.root.innerHTML = `
      <button class="vc-home" title="回到等轴默认视角 (F)">⌂</button>
      <div class="vc-scene">
        <div class="vc-cube">
          <button class="vc-face vc-front" data-vc="front" title="前视图">前</button>
          <button class="vc-face vc-back" data-vc="back" title="后视图">后</button>
          <button class="vc-face vc-right" data-vc="right" title="右视图">右</button>
          <button class="vc-face vc-left" data-vc="left" title="左视图">左</button>
          <button class="vc-face vc-top" data-vc="top" title="顶视图">顶</button>
          <button class="vc-face vc-bottom" data-vc="bottom" title="底视图">底</button>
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
  }

  update() {
    if (!this.cubeEl || !this.viewer?.camera) return;
    // Extract pure rotation from camera's inverse world matrix
    this._mat.extractRotation(this.viewer.camera.matrixWorldInverse);
    const e = this._mat.elements;
    // Convert Three.js Y-up right-handed matrix to CSS Y-down 3D transform
    const css = [
      e[0], -e[1], e[2], 0,
      -e[4], e[5], -e[6], 0,
      e[8], -e[9], e[10], 0,
      0, 0, 0, 1,
    ];
    this.cubeEl.style.transform = `translateZ(-36px) matrix3d(${css.map((v) => v.toFixed(5)).join(',')})`;
  }
}
