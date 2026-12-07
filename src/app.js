import { parseVueFileAsync } from './parser/vueParser.js';
import { parseSmartPlantXml } from './parser/xmlParser.js';
import { SceneManager } from './viewer/sceneManager.js';

const state = {
  vueData: null,
  xmlData: null,
  vueByUid: new Map(),
  activeTab: 'disciplines',
  searchQuery: '',
  selectedId: null,
};

const el = {
  viewport: document.getElementById('viewport'),
  dropOverlay: document.getElementById('dropOverlay'),
  loadingOverlay: document.getElementById('loadingOverlay'),
  loadingTitle: document.getElementById('loadingTitle'),
  loadingPercent: document.getElementById('loadingPercent'),
  progressBar: document.getElementById('progressBar'),
  loadingDetail: document.getElementById('loadingDetail'),
  fileInput: document.getElementById('fileInput'),
  btnOpen: document.getElementById('btnOpen'),
  btnFitAll: document.getElementById('btnFitAll'),
  btnFitSel: document.getElementById('btnFitSel'),
  btnIsolate: document.getElementById('btnIsolate'),
  btnHide: document.getElementById('btnHide'),
  btnShowAll: document.getElementById('btnShowAll'),
  renderMode: document.getElementById('renderMode'),
  searchInput: document.getElementById('searchInput'),
  treeContent: document.getElementById('treeContent'),
  inspectorContent: document.getElementById('inspectorContent'),
  statusLeft: document.getElementById('statusLeft'),
  statusRight: document.getElementById('statusRight'),
  tabButtons: document.querySelectorAll('.tab-btn'),
  viewButtons: document.querySelectorAll('[data-view]'),
};

const viewer = new SceneManager(el.viewport, {
  onSelect(id) {
    state.selectedId = id;
    renderInspector(id);
    highlightTreeSelection(id);
  },
});

function setStatus(left, right) {
  if (left !== undefined) el.statusLeft.textContent = left;
  if (right !== undefined) el.statusRight.textContent = right;
}

function formatMB(bytes) {
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function showLoading(title, percent, detail) {
  el.loadingOverlay.classList.remove('hidden');
  updateLoading(title, percent, detail);
}

function updateLoading(title, percent, detail) {
  const pct = Math.max(0, Math.min(100, Math.round(percent)));
  if (title !== undefined) el.loadingTitle.textContent = title;
  el.loadingPercent.textContent = `${pct}%`;
  el.progressBar.style.width = `${pct}%`;
  if (detail !== undefined) el.loadingDetail.textContent = detail;
}

function hideLoading() {
  el.loadingOverlay.classList.add('hidden');
}

function readFileWithProgress(file, mode, onProgress) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onprogress = (ev) => {
      if (onProgress) {
        const total = ev.lengthComputable ? ev.total : file.size || 1;
        const loaded = ev.loaded;
        onProgress(loaded, total, Math.min(100, (loaded / total) * 100));
      }
    };
    reader.onerror = () => reject(reader.error || new Error(`读取文件失败: ${file.name}`));
    reader.onload = () => {
      if (onProgress) onProgress(file.size, file.size || 1, 100);
      resolve(reader.result);
    };
    if (mode === 'text') {
      reader.readAsText(file, 'utf-8');
    } else {
      reader.readAsArrayBuffer(file);
    }
  });
}

async function handleFiles(fileList) {
  const files = Array.from(fileList || []);
  if (files.length === 0) return;

  const vueFile = files.find((f) => f.name.toLowerCase().endsWith('.vue'));
  const xmlFile = files.find((f) => f.name.toLowerCase().endsWith('.xml'));
  if (!vueFile && !xmlFile) {
    setStatus('请选择 .vue 或 .xml 格式文件');
    return;
  }

  el.dropOverlay.classList.add('hidden');
  const tStart = performance.now();

  try {
    const hasBoth = Boolean(vueFile && xmlFile);

    if (xmlFile) {
      const readStart = 0;
      const readSpan = hasBoth ? 12 : 65;
      showLoading(`读取属性文件 ${xmlFile.name}`, readStart, `0.00 MB / ${formatMB(xmlFile.size)}`);
      setStatus(`正在读取 ${xmlFile.name}...`);

      const xmlText = await readFileWithProgress(xmlFile, 'text', (loaded, total, pct) => {
        const overall = readStart + (pct / 100) * readSpan;
        updateLoading(
          `读取属性文件 ${xmlFile.name}`,
          overall,
          `${formatMB(loaded)} / ${formatMB(total)}`
        );
      });

      const parsePct = hasBoth ? 16 : 80;
      updateLoading(`解析 XML 层级与属性`, parsePct, `正在构建工厂层级树 (${xmlFile.name})...`);
      await new Promise((r) => setTimeout(r, 0));
      state.xmlData = parseSmartPlantXml(xmlText);
      updateLoading(
        `XML 解析完成`,
        hasBoth ? 20 : 100,
        `已解析 ${state.xmlData.stats.totalObjects} 个对象，${state.xmlData.stats.totalRelations} 条关联关系`
      );
    }

    if (vueFile) {
      const readBase = hasBoth ? 20 : 0;
      const readSpan = hasBoth ? 20 : 30;
      const parseBase = readBase + readSpan;
      const parseSpan = hasBoth ? 35 : 40;
      const buildBase = parseBase + parseSpan;
      const buildSpan = 100 - buildBase;

      showLoading(`读取模型文件 ${vueFile.name}`, readBase, `0.00 MB / ${formatMB(vueFile.size)}`);
      setStatus(`正在读取 ${vueFile.name} (${formatMB(vueFile.size)})...`);

      const buffer = await readFileWithProgress(vueFile, 'arrayBuffer', (loaded, total, pct) => {
        updateLoading(
          `读取模型文件 ${vueFile.name}`,
          readBase + (pct / 100) * readSpan,
          `${formatMB(loaded)} / ${formatMB(total)}`
        );
      });

      updateLoading(`解析 .vue 几何数据`, parseBase, `正在解析文件头与专业分组...`);
      state.vueData = await parseVueFileAsync(buffer, ({ current, total, percent, triangles }) => {
        updateLoading(
          `解析 .vue 几何与三角化`,
          parseBase + (percent / 100) * parseSpan,
          `对象 ${current} / ${total} · 已生成 ${triangles.toLocaleString()} 三角面`
        );
      });

      state.vueByUid.clear();
      for (const obj of state.vueData.objects) {
        state.vueByUid.set(obj.uid, obj);
        state.vueByUid.set(obj.uid.toLowerCase(), obj);
      }

      updateLoading(`构建合批三维场景`, buildBase, `正在按专业与材质合并几何批次...`);
      await viewer.loadVueDataAsync(state.vueData, ({ current, total, percent }) => {
        updateLoading(
          `构建合批三维场景`,
          buildBase + (percent / 100) * buildSpan,
          `合并渲染批次 ${current} / ${total}`
        );
      });

      updateLoading(`加载完成`, 100, `准备渲染视图...`);
      const elapsed = (performance.now() - tStart).toFixed(0);
      const s = state.vueData.stats;
      const xmlMatched = countXmlMatches();
      setStatus(
        `已加载 ${vueFile.name} (${state.vueData.header.sourceApp} ${state.vueData.header.version}) · 总耗时 ${elapsed} ms`,
        `对象: ${s.objectCount} | 三角面: ${s.totalTriangles.toLocaleString()} | 绘制批次: ${viewer.drawCallCount}${state.xmlData ? ` | XML匹配: ${xmlMatched}` : ''}`
      );
    } else if (xmlFile && state.vueData) {
      const s = state.vueData.stats;
      const xmlMatched = countXmlMatches();
      setStatus(
        `已关联属性文件 ${xmlFile.name}`,
        `对象: ${s.objectCount} | 三角面: ${s.totalTriangles.toLocaleString()} | 绘制批次: ${viewer.drawCallCount} | XML匹配: ${xmlMatched}`
      );
    }

    renderTree();
    renderInspector(state.selectedId);
    setTimeout(hideLoading, 180);
  } catch (err) {
    console.error(err);
    hideLoading();
    if (!state.vueData) el.dropOverlay.classList.remove('hidden');
    setStatus(`解析失败: ${err.message}`);
  }
}

function getXmlRecordForVueObj(vueObj) {
  if (!state.xmlData || !vueObj?.uid) return null;
  return (
    state.xmlData.objectsByNormalizedUid.get(vueObj.uid) ||
    state.xmlData.objectsByNormalizedUid.get(vueObj.uid.toLowerCase()) ||
    null
  );
}

function countXmlMatches() {
  if (!state.vueData || !state.xmlData) return 0;
  let n = 0;
  for (const obj of state.vueData.objects) {
    if (getXmlRecordForVueObj(obj)) n++;
  }
  return n;
}

function getDisplayName(vueObj) {
  const xmlRec = getXmlRecordForVueObj(vueObj);
  if (xmlRec && xmlRec.name) return xmlRec.name;
  return vueObj.uid || `Object #${vueObj.id}`;
}

function renderTree() {
  el.treeContent.innerHTML = '';
  if (!state.vueData) {
    el.treeContent.innerHTML = '<div class="empty-hint">请加载 .vue（及可选 .xml）文件</div>';
    return;
  }

  const q = state.searchQuery.trim().toLowerCase();

  if (state.activeTab === 'disciplines') {
    const groups = new Map();
    for (const d of state.vueData.disciplines) {
      groups.set(d.name, []);
    }
    for (const obj of state.vueData.objects) {
      const name = getDisplayName(obj);
      const xmlRec = getXmlRecordForVueObj(obj);
      if (q) {
        const hay = `${name} ${obj.uid} ${obj.discipline} ${xmlRec?.type || ''}`.toLowerCase();
        if (!hay.includes(q)) continue;
      }
      if (!groups.has(obj.discipline)) groups.set(obj.discipline, []);
      groups.get(obj.discipline).push(obj);
    }

    for (const [discName, objs] of groups.entries()) {
      if (q && objs.length === 0) continue;
      const details = document.createElement('details');
      details.className = 'tree-group';
      details.open = Boolean(q) || objs.length <= 30;

      const summary = document.createElement('summary');
      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.checked = true;
      cb.addEventListener('click', (e) => e.stopPropagation());
      cb.addEventListener('change', () => {
        viewer.setDisciplineVisible(discName, cb.checked);
      });

      const label = document.createElement('span');
      label.className = 'group-label';
      label.textContent = discName.startsWith('{') ? 'Grids / Reference' : discName;

      const badge = document.createElement('span');
      badge.className = 'badge';
      badge.textContent = String(objs.length);

      summary.append(cb, label, badge);
      details.appendChild(summary);

      const list = document.createElement('div');
      list.className = 'tree-list';
      const PAGE_SIZE = 200;
      let rendered = 0;

      const appendChunk = () => {
        const frag = document.createDocumentFragment();
        const end = Math.min(objs.length, rendered + PAGE_SIZE);
        for (let i = rendered; i < end; i++) {
          const obj = objs[i];
          const item = document.createElement('div');
          item.className = 'tree-item';
          item.dataset.objId = String(obj.id);
          if (obj.id === state.selectedId) item.classList.add('selected');

          const swatch = document.createElement('span');
          swatch.className = 'swatch';
          const [r, g, b] = obj.material.diffuse.map((v) => Math.round(v * 255));
          swatch.style.background = `rgb(${r},${g},${b})`;

          const text = document.createElement('span');
          text.className = 'item-name';
          text.textContent = getDisplayName(obj);
          text.title = `${getDisplayName(obj)}\nUID: ${obj.uid}`;

          item.append(swatch, text);
          item.addEventListener('click', () => {
            viewer.selectObject(obj.id);
            viewer.fitToSelected();
          });
          frag.appendChild(item);
        }
        rendered = end;
        const oldMore = list.querySelector('.load-more-btn');
        if (oldMore) oldMore.remove();
        list.appendChild(frag);
        if (rendered < objs.length) {
          const moreBtn = document.createElement('button');
          moreBtn.className = 'btn load-more-btn';
          moreBtn.style.width = '100%';
          moreBtn.style.marginTop = '4px';
          moreBtn.textContent = `加载更多（剩余 ${objs.length - rendered} 项）`;
          moreBtn.addEventListener('click', appendChunk);
          list.appendChild(moreBtn);
        }
      };

      appendChunk();
      details.appendChild(list);
      el.treeContent.appendChild(details);
    }
  } else {
    if (!state.xmlData) {
      el.treeContent.innerHTML = '<div class="empty-hint">未加载配套 .xml 文件，可拖入 U01.xml 以查看工厂层级树与工程属性</div>';
      return;
    }

    const frag = document.createDocumentFragment();
    const renderNode = (node, depth = 0) => {
      const vueObj =
        state.vueByUid.get(node.normalizedUid) ||
        state.vueByUid.get(node.normalizedUid.toLowerCase()) ||
        null;

      const hasKids = node.children && node.children.length > 0;
      const matchesSelf =
        !q ||
        node.name.toLowerCase().includes(q) ||
        node.type.toLowerCase().includes(q) ||
        node.normalizedUid.toLowerCase().includes(q);

      let childNodes = [];
      if (hasKids) {
        for (const ch of node.children) {
          const elChild = renderNode(ch, depth + 1);
          if (elChild) childNodes.push(elChild);
        }
      }

      if (q && !matchesSelf && childNodes.length === 0) return null;
      if (!vueObj && childNodes.length === 0 && !q) return null;

      if (childNodes.length > 0) {
        const det = document.createElement('details');
        det.className = 'tree-group';
        det.open = Boolean(q) || depth < 1;
        const sum = document.createElement('summary');
        sum.innerHTML = `<span class="group-label">${escapeHtml(node.name)}</span><span class="type-tag">${escapeHtml(node.type.replace(/^P3D/, ''))}</span>`;
        if (vueObj) {
          sum.addEventListener('click', () => {
            viewer.selectObject(vueObj.id);
          });
        }
        det.appendChild(sum);
        const box = document.createElement('div');
        box.className = 'tree-list';
        for (const c of childNodes) box.appendChild(c);
        det.appendChild(box);
        return det;
      }

      const item = document.createElement('div');
      item.className = 'tree-item';
      if (vueObj) {
        item.dataset.objId = String(vueObj.id);
        if (vueObj.id === state.selectedId) item.classList.add('selected');
      }
      item.innerHTML = `<span class="item-name">${escapeHtml(node.name)}</span><span class="type-tag">${escapeHtml(node.type.replace(/^P3D/, ''))}</span>`;
      if (vueObj) {
        item.addEventListener('click', () => {
          viewer.selectObject(vueObj.id);
          viewer.fitToSelected();
        });
      }
      return item;
    };

    for (const root of state.xmlData.roots) {
      const domNode = renderNode(root, 0);
      if (domNode) frag.appendChild(domNode);
    }
    el.treeContent.appendChild(frag);
  }
}

function highlightTreeSelection(id) {
  el.treeContent.querySelectorAll('.tree-item.selected').forEach((n) => n.classList.remove('selected'));
  if (id === null) return;
  const target = el.treeContent.querySelector(`.tree-item[data-obj-id="${id}"]`);
  if (target) {
    target.classList.add('selected');
    target.scrollIntoView({ block: 'nearest' });
  }
}

function renderInspector(id) {
  if (id === null || !state.vueData) {
    if (!state.vueData) {
      el.inspectorContent.innerHTML = '<div class="empty-hint">点击三维视图中的构件以查看几何与工程属性</div>';
      return;
    }
    const s = state.vueData.stats;
    const bb = state.vueData.bbox;
    el.inspectorContent.innerHTML = `
      <div class="prop-section">
        <div class="prop-title">模型概览</div>
        <div class="prop-row"><span>来源软件</span><span>${escapeHtml(state.vueData.header.sourceApp)}</span></div>
        <div class="prop-row"><span>文件版本</span><span>${escapeHtml(state.vueData.header.version)}</span></div>
        <div class="prop-row"><span>对象总数</span><span>${s.objectCount}</span></div>
        <div class="prop-row"><span>三角面数</span><span>${s.totalTriangles.toLocaleString()}</span></div>
        <div class="prop-row"><span>线段数</span><span>${s.totalLineSegments}</span></div>
        <div class="prop-row"><span>材质数</span><span>${s.materialCount}</span></div>
        <div class="prop-row"><span>绘制批次</span><span>${viewer.drawCallCount}</span></div>
        <div class="prop-row"><span>范围 X (m)</span><span>${bb[0].toFixed(2)} ~ ${bb[3].toFixed(2)}</span></div>
        <div class="prop-row"><span>范围 Y (m)</span><span>${bb[1].toFixed(2)} ~ ${bb[4].toFixed(2)}</span></div>
        <div class="prop-row"><span>范围 Z (m)</span><span>${bb[2].toFixed(2)} ~ ${bb[5].toFixed(2)}</span></div>
      </div>
      ${
        state.xmlData
          ? `<div class="prop-section">
              <div class="prop-title">XML 文档信息</div>
              <div class="prop-row"><span>文档名称</span><span>${escapeHtml(state.xmlData.meta.DocName || '-')}</span></div>
              <div class="prop-row"><span>Schema 版本</span><span>${escapeHtml(state.xmlData.meta.SchemaVersion || '-')}</span></div>
              <div class="prop-row"><span>XML 对象数</span><span>${state.xmlData.stats.totalObjects}</span></div>
              <div class="prop-row"><span>关联关系数</span><span>${state.xmlData.stats.totalRelations}</span></div>
            </div>`
          : ''
      }
    `;
    return;
  }

  const obj = state.vueData.objects[id];
  const xmlRec = getXmlRecordForVueObj(obj);
  const [r, g, b] = obj.material.diffuse.map((v) => Math.round(v * 255));
  const bb = obj.bbox;
  const dx = (bb[3] - bb[0]).toFixed(3);
  const dy = (bb[4] - bb[1]).toFixed(3);
  const dz = (bb[5] - bb[2]).toFixed(3);

  let html = `
    <div class="prop-section">
      <div class="prop-title">基本信息</div>
      <div class="prop-row"><span>名称</span><span>${escapeHtml(getDisplayName(obj))}</span></div>
      <div class="prop-row"><span>专业 (Discipline)</span><span>${escapeHtml(obj.discipline)}</span></div>
      ${xmlRec ? `<div class="prop-row"><span>SP3D 类型</span><span>${escapeHtml(xmlRec.type)}</span></div>` : ''}
      <div class="prop-row"><span>UID</span><span class="mono">${escapeHtml(obj.uid)}</span></div>
    </div>
    <div class="prop-section">
      <div class="prop-title">几何与材质</div>
      <div class="prop-row"><span>几何类型码</span><span>${obj.geomType}</span></div>
      <div class="prop-row"><span>三角面 / 线段</span><span>${obj.triangleCount.toLocaleString()} / ${obj.lineCount}</span></div>
      <div class="prop-row"><span>尺寸 (m)</span><span>${dx} × ${dy} × ${dz}</span></div>
      <div class="prop-row"><span>包围盒 Min</span><span class="mono">${bb[0].toFixed(2)}, ${bb[1].toFixed(2)}, ${bb[2].toFixed(2)}</span></div>
      <div class="prop-row"><span>包围盒 Max</span><span class="mono">${bb[3].toFixed(2)}, ${bb[4].toFixed(2)}, ${bb[5].toFixed(2)}</span></div>
      <div class="prop-row"><span>颜色 / 不透明度</span><span><i class="swatch inline" style="background:rgb(${r},${g},${b})"></i> rgb(${r},${g},${b}) · ${(obj.material.opacity * 100).toFixed(0)}%</span></div>
    </div>
  `;

  if (xmlRec && xmlRec.interfaces) {
    for (const [iface, attrs] of Object.entries(xmlRec.interfaces)) {
      const entries = Object.entries(attrs).filter(([, v]) => v !== '');
      if (entries.length === 0) continue;
      html += `<div class="prop-section"><div class="prop-title">${escapeHtml(iface)}</div>`;
      for (const [k, v] of entries) {
        html += `<div class="prop-row"><span>${escapeHtml(k)}</span><span class="mono">${escapeHtml(v)}</span></div>`;
      }
      html += '</div>';
    }
  }

  el.inspectorContent.innerHTML = html;
}

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

el.btnOpen.addEventListener('click', () => el.fileInput.click());
el.fileInput.addEventListener('change', (e) => {
  handleFiles(e.target.files);
  e.target.value = '';
});

el.btnFitAll.addEventListener('click', () => viewer.fitToModel());
el.btnFitSel.addEventListener('click', () => viewer.fitToSelected());
el.btnIsolate.addEventListener('click', () => viewer.isolateSelected());
el.btnHide.addEventListener('click', () => viewer.hideSelected());
el.btnShowAll.addEventListener('click', () => {
  viewer.showAll();
  el.treeContent.querySelectorAll('input[type="checkbox"]').forEach((c) => (c.checked = true));
});
el.renderMode.addEventListener('change', (e) => viewer.applyRenderMode(e.target.value));

el.viewButtons.forEach((btn) => {
  btn.addEventListener('click', () => viewer.setStandardView(btn.dataset.view));
});

el.tabButtons.forEach((btn) => {
  btn.addEventListener('click', () => {
    el.tabButtons.forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
    state.activeTab = btn.dataset.tab;
    renderTree();
  });
});

el.searchInput.addEventListener('input', (e) => {
  state.searchQuery = e.target.value;
  renderTree();
});

window.addEventListener('dragover', (e) => {
  e.preventDefault();
  el.dropOverlay.classList.remove('hidden');
});
window.addEventListener('dragleave', (e) => {
  if (e.relatedTarget === null && state.vueData) {
    el.dropOverlay.classList.add('hidden');
  }
});
window.addEventListener('drop', (e) => {
  e.preventDefault();
  if (state.vueData) el.dropOverlay.classList.add('hidden');
  handleFiles(e.dataTransfer.files);
});
