import { parseVueFileAsync } from './parser/vueParser.js';
import { parseSmartPlantXml, isSystemNodeType } from './parser/xmlParser.js';
import { SceneManager } from './viewer/sceneManager.js';
import { SectionManager } from './tools/sectionManager.js';
import { MeasureManager } from './tools/measureManager.js';
import { runClashDetection, exportClashesToCsv } from './tools/clashDetector.js';
import { ViewpointManager } from './tools/viewpointManager.js';
import { ViewCube } from './viewer/viewCube.js';
import { getCachedModel, setCachedModel, MAX_CACHE_FILE_BYTES } from './utils/modelCache.js';
import { getSp3dIconHtml } from './utils/sp3dIcons.js';

const EYE_ON_SVG = `<svg viewBox="0 0 20 20" fill="none"><path d="M2.5 10s2.8-4.6 7.5-4.6 7.5 4.6 7.5 4.6-2.8 4.6-7.5 4.6S2.5 10 2.5 10z" stroke="currentColor" stroke-width="1.5"/><circle cx="10" cy="10" r="2.2" fill="currentColor"/></svg>`;
const EYE_OFF_SVG = `<svg viewBox="0 0 20 20" fill="none"><path d="M2.5 10s2.8-4.6 7.5-4.6 7.5 4.6 7.5 4.6-2.8 4.6-7.5 4.6S2.5 10 2.5 10z" stroke="currentColor" stroke-width="1.4" opacity="0.55"/><path d="M4 16L16 4" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>`;

const state = {
  vueData: null,
  xmlData: null,
  vueByUid: new Map(),
  leftTab: 'disciplines', // 'disciplines' | 'xml' | 'sets'
  rightTab: 'inspector',  // 'inspector' | 'section' | 'measure' | 'clash' | 'viewpoints'
  searchQuery: '',
  selectedId: null,
  discColorOverride: false,
  clashes: [],
  selectionSets: [],
};

const el = {
  viewport: document.getElementById('viewport'),
  labelLayer: document.getElementById('labelLayer'),
  perfToast: document.getElementById('perfToast'),
  walkHint: document.getElementById('walkHint'),
  dropOverlay: document.getElementById('dropOverlay'),
  loadingOverlay: document.getElementById('loadingOverlay'),
  loadingTitle: document.getElementById('loadingTitle'),
  loadingPercent: document.getElementById('loadingPercent'),
  progressBar: document.getElementById('progressBar'),
  loadingDetail: document.getElementById('loadingDetail'),
  fileInput: document.getElementById('fileInput'),
  importJsonInput: document.getElementById('importJsonInput'),
  rightPanel: document.getElementById('rightPanel'),
  btnToggleRight: document.getElementById('btnToggleRight'),
  btnOpen: document.getElementById('btnOpen'),
  btnHomeTop: document.getElementById('btnHomeTop'),
  walkSpeed: document.getElementById('walkSpeed'),
  walkSpeedVal: document.getElementById('walkSpeedVal'),
  groundMode: document.getElementById('groundMode'),
  chkShadows: document.getElementById('chkShadows'),
  chkEdges: document.getElementById('chkEdges'),
  navMode: document.getElementById('navMode'),
  projMode: document.getElementById('projMode'),
  btnFitAll: document.getElementById('btnFitAll'),
  btnFitSel: document.getElementById('btnFitSel'),
  renderMode: document.getElementById('renderMode'),
  btnDiscColor: document.getElementById('btnDiscColor'),
  btnIsolate: document.getElementById('btnIsolate'),
  btnHide: document.getElementById('btnHide'),
  btnShowAll: document.getElementById('btnShowAll'),
  btnToolSection: document.getElementById('btnToolSection'),
  btnToolMeasure: document.getElementById('btnToolMeasure'),
  btnToolClash: document.getElementById('btnToolClash'),
  btnToolPin: document.getElementById('btnToolPin'),
  btnSnapshot: document.getElementById('btnSnapshot'),
  btnAudit: document.getElementById('btnAudit'),
  leftSearchWrap: document.getElementById('leftSearchWrap'),
  searchInput: document.getElementById('searchInput'),
  treeContent: document.getElementById('treeContent'),
  inspectorContent: document.getElementById('tab-inspector'),
  statusLeft: document.getElementById('statusLeft'),
  statusRight: document.getElementById('statusRight'),
  leftTabBtns: document.querySelectorAll('[data-left-tab]'),
  rightTabBtns: document.querySelectorAll('[data-right-tab]'),
  rightTabPanes: document.querySelectorAll('.right-tab-pane'),
  // Section controls
  secEnable: document.getElementById('secEnable'),
  secShowBox: document.getElementById('secShowBox'),
  secModeSingle: document.getElementById('secModeSingle'),
  secModeBox: document.getElementById('secModeBox'),
  secBoxSliders: document.getElementById('secBoxSliders'),
  secReset: document.getElementById('secReset'),
  secXMin: document.getElementById('secXMin'),
  secXMax: document.getElementById('secXMax'),
  secYMin: document.getElementById('secYMin'),
  secYMax: document.getElementById('secYMax'),
  secZMin: document.getElementById('secZMin'),
  secZMax: document.getElementById('secZMax'),
  secXVal: document.getElementById('secXVal'),
  secYVal: document.getElementById('secYVal'),
  secZVal: document.getElementById('secZVal'),
  // Quick Single-Plane Slice Rail
  quickSliceRail: document.getElementById('quickSliceRail'),
  qsAxisBtns: document.querySelectorAll('[data-qs-axis]'),
  qsSlider: document.getElementById('qsSlider'),
  qsVal: document.getElementById('qsVal'),
  qsFlip: document.getElementById('qsFlip'),
  qsToBox: document.getElementById('qsToBox'),
  // Measure Card (Bottom-Right Floating) & Tab controls
  measureCard: document.getElementById('measureCard'),
  mcModeBtns: document.querySelectorAll('[data-m-mode]'),
  mcLockBtns: document.querySelectorAll('[data-m-lock]'),
  mcUnit: document.getElementById('mcUnit'),
  mcClose: document.getElementById('mcClose'),
  mcShowXYZ: document.getElementById('mcShowXYZ'),
  mcUndo: document.getElementById('mcUndo'),
  mcClear: document.getElementById('mcClear'),
  mBtnDist: document.getElementById('mBtnDist'),
  mBtnCoord: document.getElementById('mBtnCoord'),
  mBtnClear: document.getElementById('mBtnClear'),
  measureList: document.getElementById('measureList'),
  // Clash controls
  clashDiscA: document.getElementById('clashDiscA'),
  clashDiscB: document.getElementById('clashDiscB'),
  clashMode: document.getElementById('clashMode'),
  clashTol: document.getElementById('clashTol'),
  btnRunClash: document.getElementById('btnRunClash'),
  btnClearClash: document.getElementById('btnClearClash'),
  btnExportClash: document.getElementById('btnExportClash'),
  clashSummary: document.getElementById('clashSummary'),
  clashList: document.getElementById('clashList'),
  // Viewpoints controls
  vpTitle: document.getElementById('vpTitle'),
  vpNote: document.getElementById('vpNote'),
  btnSaveVp: document.getElementById('btnSaveVp'),
  btnPlacePin: document.getElementById('btnPlacePin'),
  btnExportVp: document.getElementById('btnExportVp'),
  btnImportVp: document.getElementById('btnImportVp'),
  vpList: document.getElementById('vpList'),
};

let sectionMgr = null;
let measureMgr = null;
let vpMgr = null;
let viewCube = null;
let perfToastTimer = null;

function ensureRightPanelOpen() {
  if (el.rightPanel.classList.contains('collapsed')) {
    el.rightPanel.classList.remove('collapsed');
    el.btnToggleRight?.classList.add('active');
  }
}

function showPerfToast(text) {
  if (!el.perfToast) return;
  el.perfToast.textContent = text;
  el.perfToast.classList.remove('hidden');
  el.perfToast.style.opacity = '1';
  clearTimeout(perfToastTimer);
  perfToastTimer = setTimeout(() => {
    el.perfToast.style.opacity = '0';
    setTimeout(() => el.perfToast.classList.add('hidden'), 320);
  }, 3600);
}

const viewer = new SceneManager(el.viewport, {
  onSelect(id) {
    state.selectedId = id;
    renderInspector(id);
    highlightTreeSelection(id);
    if (id !== null) {
      switchRightTab('inspector');
      ensureRightPanelOpen();
    }
  },
  onRender() {
    if (measureMgr) measureMgr.updateLabels();
    if (vpMgr) vpMgr.updatePinPositions();
    if (viewCube) viewCube.update();
  },
  onSurfaceClick(hit) {
    if (measureMgr && measureMgr.mode !== 'none') {
      if (hit) measureMgr.handlePick(hit);
      return true;
    }
    if (vpMgr && vpMgr.pinMode) {
      if (hit) {
        const title = el.vpTitle.value.trim() || `审查批注 #${vpMgr.viewpoints.length + 1}`;
        const note = el.vpNote.value.trim();
        vpMgr.saveCurrentViewpoint(title, note, hit);
        el.vpTitle.value = '';
        el.vpNote.value = '';
        setActiveTool('none');
      }
      return true;
    }
    return false;
  },
});

sectionMgr = new SectionManager(viewer, syncSectionUI);
measureMgr = new MeasureManager(viewer, el.labelLayer, renderMeasureList);
vpMgr = new ViewpointManager(viewer, sectionMgr, el.labelLayer, renderViewpointList);
viewCube = new ViewCube(el.viewport.parentElement, viewer);
viewCube.update();

let parseWorkerInstance = null;
let parseWorkerJobId = 1;

function parseVueInWorker(file, onProgress, onStage) {
  return new Promise((resolve, reject) => {
    const fallbackMain = async () => {
      try {
        const buf = await file.arrayBuffer();
        const data = await parseVueFileAsync(buf, onProgress, { packedBatches: true });
        resolve(data);
      } catch (err) {
        reject(err);
      }
    };
    if (typeof Worker === 'undefined') {
      fallbackMain();
      return;
    }
    try {
      if (!parseWorkerInstance) {
        parseWorkerInstance = new Worker(new URL('./workers/parseWorker.js', import.meta.url), { type: 'module' });
      }
      const id = parseWorkerJobId++;
      const handleMsg = (e) => {
        if (!e.data || e.data.id !== id) return;
        if (e.data.type === 'stage') {
          if (onStage) onStage(e.data);
        } else if (e.data.type === 'progress') {
          if (onProgress) onProgress(e.data.progress);
        } else if (e.data.type === 'done') {
          cleanup();
          resolve(e.data.vueData);
        } else if (e.data.type === 'error') {
          cleanup();
          reject(new Error(e.data.message));
        }
      };
      const handleErr = () => {
        cleanup();
        parseWorkerInstance = null;
        fallbackMain();
      };
      const cleanup = () => {
        if (parseWorkerInstance) {
          parseWorkerInstance.removeEventListener('message', handleMsg);
          parseWorkerInstance.removeEventListener('error', handleErr);
        }
      };
      parseWorkerInstance.addEventListener('message', handleMsg);
      parseWorkerInstance.addEventListener('error', handleErr);
      parseWorkerInstance.postMessage({ id, file });
    } catch {
      fallbackMain();
    }
  });
}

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

function switchRightTab(tab) {
  state.rightTab = tab;
  el.rightTabBtns.forEach((b) => b.classList.toggle('active', b.dataset.rightTab === tab));
  el.rightTabPanes.forEach((p) => p.classList.toggle('hidden', p.id !== `tab-${tab}`));
}

function setActiveTool(tool) {
  const isMeasure = ['distance', 'chain', 'angle', 'coords'].includes(tool);
  measureMgr.setMode(isMeasure ? tool : 'none');
  vpMgr.setPinMode(tool === 'pin');
  viewer.renderer.domElement.style.cursor = isMeasure ? 'crosshair' : tool === 'pin' ? 'copy' : '';

  el.btnToolMeasure.classList.toggle('active', isMeasure);
  el.btnToolPin.classList.toggle('active', tool === 'pin');
  el.mBtnDist?.classList.toggle('active', tool === 'distance');
  el.mBtnCoord?.classList.toggle('active', tool === 'coords');
  el.btnPlacePin?.classList.toggle('active', tool === 'pin');

  el.measureCard.classList.toggle('hidden', !isMeasure);
  if (isMeasure) {
    el.mcModeBtns.forEach((b) => b.classList.toggle('active', b.dataset.mMode === tool));
  }
}

function readFileWithProgress(file, mode, onProgress) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onprogress = (ev) => {
      if (onProgress) {
        const total = ev.lengthComputable ? ev.total : file.size || 1;
        onProgress(ev.loaded, total, Math.min(100, (ev.loaded / total) * 100));
      }
    };
    reader.onerror = () => reject(reader.error || new Error(`读取文件失败: ${file.name}`));
    reader.onload = () => {
      if (onProgress) onProgress(file.size, file.size || 1, 100);
      resolve(reader.result);
    };
    if (mode === 'text') reader.readAsText(file, 'utf-8');
    else reader.readAsArrayBuffer(file);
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
      const readSpan = hasBoth ? 12 : 65;
      showLoading(`读取属性文件 ${xmlFile.name}`, 0, `0.00 MB / ${formatMB(xmlFile.size)}`);
      const xmlText = await readFileWithProgress(xmlFile, 'text', (loaded, total, pct) => {
        updateLoading(`读取属性文件 ${xmlFile.name}`, (pct / 100) * readSpan, `${formatMB(loaded)} / ${formatMB(total)}`);
      });
      updateLoading(`解析 XML 层级与属性`, hasBoth ? 16 : 80, `正在构建工厂层级树...`);
      await new Promise((r) => setTimeout(r, 0));
      state.xmlData = parseSmartPlantXml(xmlText);
    }

    if (vueFile) {
      const readBase = hasBoth ? 20 : 0;
      const readSpan = hasBoth ? 20 : 30;
      const parseBase = readBase + readSpan;
      const parseSpan = hasBoth ? 35 : 40;
      const buildBase = parseBase + parseSpan;
      const buildSpan = 100 - buildBase;

      const canCache = vueFile.size <= MAX_CACHE_FILE_BYTES;
      let cached = null;
      if (canCache) {
        showLoading(`检查本地缓存 ${vueFile.name}`, readBase, `正在检索 IndexedDB 缓存...`);
        cached = await getCachedModel(vueFile);
      }
      let fromCache = false;
      if (cached && cached.objects && cached.diagnostics && cached.packedMeshBatches) {
        fromCache = true;
        state.vueData = cached;
        updateLoading(`命中本地缓存，极速加载中`, buildBase, `跳过解析，直接构建 ${cached.stats.objectCount} 个对象...`);
      } else {
        showLoading(
          `后台线程加载 ${vueFile.name}`,
          readBase + 2,
          `零主线程拷贝读取 ${formatMB(vueFile.size)}（压缩合批模式）...`
        );
        state.vueData = await parseVueInWorker(
          vueFile,
          ({ current, total, percent, triangles }) => {
            updateLoading(
              `后台 Worker 压缩合批解析`,
              parseBase + (percent / 100) * parseSpan,
              `对象 ${current.toLocaleString()} / ${total.toLocaleString()} · 已生成 ${triangles.toLocaleString()} 三角面`
            );
          },
          ({ detail }) => {
            updateLoading(`后台线程读取 ${vueFile.name}`, readBase + readSpan * 0.5, detail);
          }
        );
        if (canCache) {
          await setCachedModel(vueFile, state.vueData);
        }
      }

      state.vueByUid.clear();
      for (const obj of state.vueData.objects) {
        state.vueByUid.set(obj.uid, obj);
        state.vueByUid.set(obj.uid.toLowerCase(), obj);
      }

      updateLoading(`构建合批三维场景`, buildBase, `正在按专业与材质合并几何批次...`);
      await viewer.loadVueDataAsync(state.vueData, ({ current, total, percent }) => {
        updateLoading(`构建合批三维场景`, buildBase + (percent / 100) * buildSpan, `合并渲染批次 ${current} / ${total}`);
      });

      el.chkEdges.checked = viewer._edgesBuilt && viewer.edgesEnabled;
      el.chkShadows.checked = viewer.shadowsEnabled;

      updateAuditBadge();
      sectionMgr.initFromModelBBox(state.vueData.bbox);
      syncSectionUI();
      populateClashDisciplines();
      measureMgr.clearAll();
      state.clashes = [];
      renderClashList();

      const elapsed = Math.round(performance.now() - tStart);
      const s = state.vueData.stats;
      const xmlMatched = countXmlMatches();
      showPerfToast(`${fromCache ? '缓存载入' : '解析载入'} ${elapsed} ms · ${s.objectCount} 对象`);
      setStatus(
        `已加载 ${vueFile.name} (${state.vueData.header.sourceApp} ${state.vueData.header.version})`,
        `对象: ${s.objectCount} | 三角面: ${s.totalTriangles.toLocaleString()} | 批次: ${viewer.drawCallCount}${state.xmlData ? ` | XML: ${xmlMatched}` : ''}`
      );
    } else if (xmlFile && state.vueData) {
      const s = state.vueData.stats;
      setStatus(
        `已关联属性文件 ${xmlFile.name}`,
        `对象: ${s.objectCount} | 三角面: ${s.totalTriangles.toLocaleString()} | XML匹配: ${countXmlMatches()}`
      );
    }

    renderLeftPanel();
    renderInspector(state.selectedId);
    updateLoading(`加载完成`, 100, `就绪`);
    setTimeout(hideLoading, 160);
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

/* ================= Section UI (Single Quick-Slice + 6-Plane Box) ================= */
function syncSectionUI() {
  const b = sectionMgr.bounds;
  const c = sectionMgr.current;
  const cfg = [
    [el.secXMin, el.secXMax, el.secXVal, b[0], b[3], c[0], c[3]],
    [el.secYMin, el.secYMax, el.secYVal, b[1], b[4], c[1], c[4]],
    [el.secZMin, el.secZMax, el.secZVal, b[2], b[5], c[2], c[5]],
  ];
  for (const [minEl, maxEl, valEl, bMin, bMax, cMin, cMax] of cfg) {
    minEl.min = maxEl.min = bMin.toFixed(2);
    minEl.max = maxEl.max = bMax.toFixed(2);
    minEl.value = cMin.toFixed(2);
    maxEl.value = cMax.toFixed(2);
    valEl.textContent = `${cMin.toFixed(2)} ~ ${cMax.toFixed(2)} m`;
  }
  el.secEnable.checked = sectionMgr.enabled;
  el.btnToolSection.classList.toggle('active', sectionMgr.enabled);
  el.secModeSingle.classList.toggle('active', sectionMgr.mode === 'single');
  el.secModeBox.classList.toggle('active', sectionMgr.mode === 'box');
  el.secBoxSliders.classList.toggle('hidden', sectionMgr.mode !== 'box');

  const showRail = sectionMgr.enabled && sectionMgr.mode === 'single';
  el.quickSliceRail.classList.toggle('hidden', !showRail);
  if (showRail) {
    el.qsSlider.value = String(sectionMgr.singleRatio);
    el.qsVal.textContent = `${sectionMgr.getSingleValue().toFixed(1)}m`;
    el.qsAxisBtns.forEach((btn) => btn.classList.toggle('active', btn.dataset.qsAxis === sectionMgr.singleAxis));
  }
}

/* ================= Clash Detective UI ================= */
function populateClashDisciplines() {
  if (!state.vueData) return;
  const opts = ['<option value="__ALL__">全部专业</option>'];
  for (const d of state.vueData.disciplines) {
    const label = d.name.startsWith('{') ? 'Grids / Reference' : d.name;
    opts.push(`<option value="${escapeHtml(d.name)}">${escapeHtml(label)} (${d.objectCount})</option>`);
  }
  el.clashDiscA.innerHTML = opts.join('');
  el.clashDiscB.innerHTML = opts.join('');
  const names = state.vueData.disciplines.map((d) => d.name);
  if (names.includes('Piping')) el.clashDiscA.value = 'Piping';
  if (names.includes('Structure')) el.clashDiscB.value = 'Structure';
}

function renderClashList() {
  if (state.clashes.length === 0) {
    el.clashSummary.classList.add('hidden');
    el.clashList.innerHTML = '<div class="empty-hint">未检测到碰撞，或尚未运行检查</div>';
    return;
  }
  el.clashSummary.classList.remove('hidden');
  el.clashSummary.textContent = `共检出 ${state.clashes.length} 处冲突（点击列表项自动定位并红/绿双色高亮）`;
  el.clashList.innerHTML = '';
  for (const c of state.clashes) {
    const card = document.createElement('div');
    card.className = 'review-card';
    card.innerHTML = `
      <div class="review-card-head">
        <span>Clash #${c.id} · ${c.type} (${c.valueMm} mm)</span>
        <span class="status-pill" data-status="${c.status}">${c.status}</span>
      </div>
      <div class="review-card-sub">
        <div style="color:#fca5a5">A: ${escapeHtml(c.nameA)} [${escapeHtml(c.discA)}]</div>
        <div style="color:#86efac">B: ${escapeHtml(c.nameB)} [${escapeHtml(c.discB)}]</div>
        <div class="mono">位置: ${c.center[0].toFixed(2)}, ${c.center[1].toFixed(2)}, ${c.center[2].toFixed(2)} m</div>
      </div>
    `;
    card.addEventListener('click', () => {
      viewer.highlightClash(c.objAId, c.objBId, true);
    });
    el.clashList.appendChild(card);
  }
}

/* ================= Measure List UI ================= */
function renderMeasureList(list) {
  if (!list || list.length === 0) {
    el.measureList.innerHTML = '<div class="empty-hint">暂无测量记录</div>';
    return;
  }
  el.measureList.innerHTML = '';
  const fmt = (v) => (measureMgr.unit === 'mm' ? `${Math.round(v * 1000).toLocaleString()} mm` : `${v.toFixed(3)} m`);
  for (const m of list) {
    const card = document.createElement('div');
    card.className = 'review-card';
    let body = '';
    if (m.type === 'distance') {
      body = `<div class="review-card-head"><span>测距 #${m.id}: ${fmt(m.dist)}</span><button class="btn sm del-m">删除</button></div>
              <div class="review-card-sub mono">ΔX:${fmt(m.dx)}  ΔY:${fmt(m.dy)}  ΔZ:${fmt(m.dz)}</div>`;
    } else if (m.type === 'chain') {
      body = `<div class="review-card-head"><span>连续 #${m.id}: ${fmt(m.dist)}</span><button class="btn sm del-m">删除</button></div>
              <div class="review-card-sub mono">共 ${Math.max(0, m.points.length - 1)} 段折线</div>`;
    } else if (m.type === 'angle') {
      body = `<div class="review-card-head"><span>角度 #${m.id}: ${m.angleDeg.toFixed(2)}°</span><button class="btn sm del-m">删除</button></div>`;
    } else {
      body = `<div class="review-card-head"><span>坐标 #${m.id}</span><button class="btn sm del-m">删除</button></div>
              <div class="review-card-sub mono">E:${fmt(m.p1.spPoint[0])}  N:${fmt(m.p1.spPoint[1])}  EL:${fmt(m.p1.spPoint[2])}</div>`;
    }
    card.innerHTML = body;
    card.querySelector('.del-m').addEventListener('click', (e) => {
      e.stopPropagation();
      measureMgr.removeMeasurement(m.id);
    });
    el.measureList.appendChild(card);
  }
}

/* ================= Viewpoints & Pins UI ================= */
function renderViewpointList(list) {
  if (!list || list.length === 0) {
    el.vpList.innerHTML = '<div class="empty-hint">暂无保存的视点或审查批注</div>';
    return;
  }
  el.vpList.innerHTML = '';
  for (const vp of list) {
    const card = document.createElement('div');
    card.className = 'review-card';
    card.innerHTML = `
      ${vp.thumbnail ? `<img class="vp-thumb" src="${vp.thumbnail}" alt="${escapeHtml(vp.title)}" />` : ''}
      <div class="review-card-head">
        <span>${vp.pinWorld ? '📌 ' : '📷 '}${escapeHtml(vp.title)}</span>
        <span class="status-pill st-btn" data-status="${vp.status}" title="点击切换状态">${vp.status}</span>
      </div>
      ${vp.note ? `<div class="review-card-sub">${escapeHtml(vp.note)}</div>` : ''}
      <div class="tool-row" style="margin-top:6px;">
        <span class="review-card-sub mono">${vp.createdAt || ''}</span>
        <button class="btn sm del-vp">删除</button>
      </div>
    `;
    card.addEventListener('click', () => {
      vpMgr.activateViewpoint(vp.id);
      syncSectionUI();
    });
    card.querySelector('.st-btn').addEventListener('click', (e) => {
      e.stopPropagation();
      vpMgr.cycleStatus(vp.id);
    });
    card.querySelector('.del-vp').addEventListener('click', (e) => {
      e.stopPropagation();
      vpMgr.deleteViewpoint(vp.id);
    });
    el.vpList.appendChild(card);
  }
}

/* ================= Left Panel (Disciplines / XML / Find & Sets) ================= */
function createEyeToggle(initialVisible, onToggle, title = '显示/隐藏') {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = initialVisible ? 'eye-btn' : 'eye-btn is-off';
  btn.dataset.visible = initialVisible ? '1' : '0';
  btn.title = title;
  btn.innerHTML = initialVisible ? EYE_ON_SVG : EYE_OFF_SVG;
  btn.addEventListener('click', (e) => {
    e.preventDefault();
    e.stopPropagation();
    const next = btn.dataset.visible !== '1';
    setEyeState(btn, next);
    onToggle(next);
  });
  return btn;
}

function setEyeState(btn, visible) {
  btn.dataset.visible = visible ? '1' : '0';
  btn.classList.toggle('is-off', !visible);
  btn.innerHTML = visible ? EYE_ON_SVG : EYE_OFF_SVG;
}

function renderLeftPanel() {
  el.treeContent.innerHTML = '';
  el.leftSearchWrap.classList.toggle('hidden', state.leftTab === 'sets');

  if (!state.vueData) {
    el.treeContent.innerHTML = '<div class="empty-hint">请加载 .vue（及可选 .xml）文件</div>';
    return;
  }

  const q = state.searchQuery.trim().toLowerCase();

  if (state.leftTab === 'sets') {
    renderFindAndSetsPanel();
    return;
  }

  if (state.leftTab === 'disciplines') {
    const groups = new Map();
    for (const d of state.vueData.disciplines) groups.set(d.name, []);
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
      const eyeBtn = createEyeToggle(
        !viewer.disciplineHidden.has(discName),
        (vis) => viewer.setDisciplineVisible(discName, vis),
        '显示/隐藏该专业'
      );

      const label = document.createElement('span');
      label.className = 'group-label';
      label.textContent = discName.startsWith('{') ? 'Grids / Reference' : discName;

      const badge = document.createElement('span');
      badge.className = 'badge';
      badge.textContent = String(objs.length);

      summary.append(eyeBtn, label, badge);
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
          moreBtn.className = 'btn load-more-btn full';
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
      el.treeContent.innerHTML = '<div class="empty-hint">未加载配套 .xml 文件，可拖入 .xml 以查看工厂层级树</div>';
      return;
    }

    const getVueObj = (node) =>
      node.isVirtual
        ? null
        : state.vueByUid.get(node.normalizedUid) ||
          state.vueByUid.get(node.normalizedUid.toLowerCase()) ||
          null;

    const subtreeIdsMap = new WeakMap();
    const collectSubtreeIds = (node) => {
      const ids = [];
      const vo = getVueObj(node);
      if (vo) ids.push(vo.id);
      if (node.children) {
        for (const ch of node.children) {
          const chIds = collectSubtreeIds(ch);
          for (let i = 0; i < chIds.length; i++) ids.push(chIds[i]);
        }
      }
      subtreeIdsMap.set(node, ids);
      return ids;
    };
    for (const root of state.xmlData.roots) collectSubtreeIds(root);

    const frag = document.createDocumentFragment();
    const renderNode = (node, depth = 0) => {
      const vueObj = getVueObj(node);
      const subtreeIds = subtreeIdsMap.get(node) || [];
      const hasKids = node.children && node.children.length > 0;
      const isSys = isSystemNodeType(node.type);
      const matchesSelf =
        !q ||
        node.name.toLowerCase().includes(q) ||
        node.type.toLowerCase().includes(q) ||
        node.normalizedUid.toLowerCase().includes(q);

      const childNodes = [];
      if (hasKids) {
        for (const ch of node.children) {
          const c = renderNode(ch, depth + 1);
          if (c) childNodes.push(c);
        }
      }
      if (q && !matchesSelf && childNodes.length === 0) return null;
      if (!vueObj && !isSys && childNodes.length === 0 && !q) return null;

      if (childNodes.length > 0) {
        const det = document.createElement('details');
        det.className = 'tree-group plant-node';
        det.open = Boolean(q) || node.isVirtual || depth < 1;

        const sum = document.createElement('summary');
        if (vueObj) {
          sum.dataset.objId = String(vueObj.id);
          if (vueObj.id === state.selectedId) sum.classList.add('selected');
        }

        if (subtreeIds.length > 0) {
          const eyeBtn = createEyeToggle(
            true,
            (vis) => {
              viewer.setObjectsVisible(subtreeIds, vis);
              det.querySelectorAll('.eye-btn').forEach((childEye) => setEyeState(childEye, vis));
            },
            '显示/隐藏该分支下全部构件'
          );
          sum.appendChild(eyeBtn);
        }

        const iconWrap = document.createElement('span');
        iconWrap.innerHTML = getSp3dIconHtml(node.type, isSys);
        if (iconWrap.firstElementChild) sum.appendChild(iconWrap.firstElementChild);

        const label = document.createElement('span');
        label.className = 'group-label';
        label.textContent = node.name;
        label.title = `${node.name} [${node.type.replace(/^P3D/, '')}]${node.systemPath ? '\n' + node.systemPath : ''}`;
        sum.appendChild(label);

        if (subtreeIds.length > 0) {
          const badge = document.createElement('span');
          badge.className = 'badge';
          badge.textContent = String(subtreeIds.length);
          sum.appendChild(badge);
        } else {
          const tag = document.createElement('span');
          tag.className = 'type-tag';
          tag.textContent = node.type.replace(/^P3D/, '').replace(/System$/, '');
          sum.appendChild(tag);
        }

        sum.addEventListener('click', () => {
          if (vueObj) {
            viewer.selectObject(vueObj.id);
          } else if (!node.isVirtual && subtreeIds.length > 0 && subtreeIds.length <= 250) {
            viewer.highlightMultiple(subtreeIds);
          }
        });

        det.appendChild(sum);
        const box = document.createElement('div');
        box.className = 'tree-list plant-branch';
        for (const c of childNodes) box.appendChild(c);
        det.appendChild(box);
        return det;
      }

      const item = document.createElement('div');
      item.className = isSys ? 'tree-item plant-empty-sys' : 'tree-item';
      if (vueObj) {
        item.dataset.objId = String(vueObj.id);
        if (vueObj.id === state.selectedId) item.classList.add('selected');
      }
      const shortType = node.type.replace(/^P3D/, '').replace(/System$/, '');
      item.innerHTML = `${getSp3dIconHtml(node.type, isSys)}<span class="item-name" title="${escapeHtml(node.name)}">${escapeHtml(node.name)}</span><span class="type-tag">${escapeHtml(shortType)}</span>`;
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

function renderFindAndSetsPanel() {
  const discOpts = ['<option value="__ALL__">全部专业</option>'];
  for (const d of state.vueData.disciplines) {
    discOpts.push(`<option value="${escapeHtml(d.name)}">${escapeHtml(d.name.startsWith('{') ? 'Grids / Reference' : d.name)}</option>`);
  }

  el.treeContent.innerHTML = `
    <div class="tool-section">
      <div class="field-row"><label>专业</label><select id="findDisc" class="select full">${discOpts.join('')}</select></div>
      <div class="field-row"><label>属性关键词</label><input id="findKw" class="input full" placeholder="如 Flange / ASTM / Pipe" /></div>
      <div class="btn-row">
        <button id="btnFindHl" class="btn primary full">查询并高亮</button>
        <button id="btnFindIso" class="btn full">孤立结果</button>
      </div>
      <div class="btn-row" style="margin-top:6px;">
        <button id="btnSaveSet" class="btn full">保存为选择集</button>
      </div>
      <div id="findResultHint" class="hint-text">支持跨名称、SP3D类型与材料描述组合查询。</div>
    </div>
    <div id="setsList" class="card-list"></div>
  `;

  const runQuery = () => {
    const disc = document.getElementById('findDisc').value;
    const kw = document.getElementById('findKw').value.trim().toLowerCase();
    const ids = [];
    for (const obj of state.vueData.objects) {
      if (disc !== '__ALL__' && obj.discipline !== disc) continue;
      if (kw) {
        const rec = getXmlRecordForVueObj(obj);
        const matDesc = rec?.interfaces?.ISpecifiedMatlItem?.ShortMaterialDescription || '';
        const catPart = rec?.interfaces?.IPartOcc?.CatalogPartNumber || '';
        const hay = `${getDisplayName(obj)} ${obj.uid} ${rec?.type || ''} ${matDesc} ${catPart}`.toLowerCase();
        if (!hay.includes(kw)) continue;
      }
      ids.push(obj.id);
    }
    document.getElementById('findResultHint').textContent = `匹配到 ${ids.length} 个构件`;
    return { ids, disc, kw };
  };

  document.getElementById('btnFindHl').addEventListener('click', () => {
    const { ids } = runQuery();
    if (ids.length > 0) viewer.highlightMultiple(ids);
  });
  document.getElementById('btnFindIso').addEventListener('click', () => {
    const { ids } = runQuery();
    if (ids.length > 0) viewer.isolateObjects(new Set(ids));
  });
  document.getElementById('btnSaveSet').addEventListener('click', () => {
    const { ids, disc, kw } = runQuery();
    if (ids.length === 0) return;
    const name = kw ? `${disc === '__ALL__' ? '全部' : disc}:${kw}` : `${disc === '__ALL__' ? '全部构件' : disc}`;
    state.selectionSets.push({ id: Date.now(), name, ids });
    renderSetsList();
  });

  const renderSetsList = () => {
    const box = document.getElementById('setsList');
    if (!box) return;
    if (state.selectionSets.length === 0) {
      box.innerHTML = '<div class="empty-hint">暂无已保存的选择集</div>';
      return;
    }
    box.innerHTML = '';
    for (const s of state.selectionSets) {
      const card = document.createElement('div');
      card.className = 'review-card';
      card.innerHTML = `
        <div class="review-card-head">
          <span>${escapeHtml(s.name)}</span>
          <span class="badge">${s.ids.length}</span>
        </div>
        <div class="btn-row" style="margin-top:6px;">
          <button class="btn sm full s-hl">高亮</button>
          <button class="btn sm full s-iso">孤立</button>
          <button class="btn sm s-del">删</button>
        </div>
      `;
      card.querySelector('.s-hl').addEventListener('click', () => viewer.highlightMultiple(s.ids));
      card.querySelector('.s-iso').addEventListener('click', () => viewer.isolateObjects(new Set(s.ids)));
      card.querySelector('.s-del').addEventListener('click', () => {
        state.selectionSets = state.selectionSets.filter((x) => x.id !== s.id);
        renderSetsList();
      });
      box.appendChild(card);
    }
  };
  renderSetsList();
}

function highlightTreeSelection(id) {
  el.treeContent.querySelectorAll('.tree-item.selected, .tree-group > summary.selected').forEach((n) => n.classList.remove('selected'));
  if (id === null) return;
  const target = el.treeContent.querySelector(`[data-obj-id="${id}"]`);
  if (target) {
    let parent = target.parentElement;
    while (parent && parent !== el.treeContent) {
      if (parent.tagName === 'DETAILS') parent.open = true;
      parent = parent.parentElement;
    }
    target.classList.add('selected');
    target.scrollIntoView({ block: 'nearest' });
  }
}

function updateAuditBadge() {
  const diag = state.vueData?.diagnostics;
  if (!diag || !el.btnAudit) return;
  el.btnAudit.classList.remove('hidden', 'audit-ok', 'audit-warn');
  const s = diag.summary;
  if (s.isClean) {
    el.btnAudit.textContent = '✓ 完整';
    el.btnAudit.classList.add('audit-ok');
    el.btnAudit.title = '模型几何完整性 100%（0 未支持图元，0 包围盒异常）';
  } else {
    const issues = s.unhandledPrimCount + s.unhandledCurveCount + s.emptyObjectCount + s.bboxAnomalyCount;
    el.btnAudit.textContent = `⚠ 缺失 ${issues}`;
    el.btnAudit.classList.add('audit-warn');
    el.btnAudit.title = '检测到未支持图元或包围盒异常，点击查看体检报告';
  }
}

function renderDiagnosticsHtml() {
  const diag = state.vueData?.diagnostics;
  if (!diag) return '';
  const s = diag.summary;
  const uPrims = Object.entries(diag.unhandledPrimTypes);
  const uCurves = Object.entries(diag.unhandledCurveTypes);

  let html = `
    <div class="prop-section">
      <div class="prop-title">模型完整性自动体检 ${s.isClean ? '<span style="color:#86efac;float:right">100% 完整</span>' : '<span style="color:#fcd34d;float:right">发现异常</span>'}</div>
      <div class="prop-row"><span>未支持图元类型</span><span class="mono">${uPrims.length === 0 ? '0' : uPrims.map(([k,v]) => `type ${k} (×${v.count})`).join(', ')}</span></div>
      <div class="prop-row"><span>未支持曲线类型</span><span class="mono">${uCurves.length === 0 ? '0' : uCurves.map(([k,v]) => `type ${k} (×${v.count})`).join(', ')}</span></div>
      <div class="prop-row"><span>静默丢弃图元</span><span class="mono">${s.silentDropCount}</span></div>
      <div class="prop-row"><span>空几何对象</span><span class="mono">${s.emptyObjectCount}</span></div>
      <div class="prop-row"><span>包围盒缺失/越界</span><span class="mono">${s.bboxAnomalyCount}</span></div>
      <div style="padding:8px 10px;">
        <button id="btnExportDiag" class="btn sm full">导出完整性诊断报告 (JSON)</button>
      </div>
    </div>
  `;

  if (diag.emptyObjects.length > 0 || diag.bboxAnomalies.length > 0) {
    html += `<div class="prop-section"><div class="prop-title">异常构件列表（点击定位）</div>`;
    for (const item of diag.bboxAnomalies.slice(0, 30)) {
      const obj = state.vueData.objects[item.id];
      html += `<div class="audit-item" data-audit-id="${item.id}">
        <div style="color:#fcd34d;font-weight:600">包围盒偏差 ${item.errM} m · ${escapeHtml(obj ? getDisplayName(obj) : item.uid)}</div>
        <div class="mono" style="color:var(--muted)">[${escapeHtml(item.discipline)}] prims: ${escapeHtml(JSON.stringify(item.primStats))}</div>
      </div>`;
    }
    for (const item of diag.emptyObjects.slice(0, 30)) {
      const obj = state.vueData.objects[item.id];
      html += `<div class="audit-item" data-audit-id="${item.id}">
        <div style="color:#fca5a5;font-weight:600">空几何 · ${escapeHtml(obj ? getDisplayName(obj) : item.uid)}</div>
        <div class="mono" style="color:var(--muted)">[${escapeHtml(item.discipline)}] geomType: ${item.geomType}, prims: ${escapeHtml(JSON.stringify(item.primStats))}</div>
      </div>`;
    }
    html += `</div>`;
  }
  return html;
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
        <div class="prop-row"><span>绘制批次</span><span>${viewer.drawCallCount}</span></div>
        <div class="prop-row"><span>材质数</span><span>${s.materialCount}</span></div>
        <div class="prop-row"><span>范围 X (m)</span><span>${bb[0].toFixed(2)} ~ ${bb[3].toFixed(2)}</span></div>
        <div class="prop-row"><span>范围 Y (m)</span><span>${bb[1].toFixed(2)} ~ ${bb[4].toFixed(2)}</span></div>
        <div class="prop-row"><span>范围 Z (m)</span><span>${bb[2].toFixed(2)} ~ ${bb[5].toFixed(2)}</span></div>
      </div>
      ${renderDiagnosticsHtml()}
      ${
        state.xmlData
          ? `<div class="prop-section">
              <div class="prop-title">XML 文档信息</div>
              <div class="prop-row"><span>文档名称</span><span>${escapeHtml(state.xmlData.meta.DocName || '-')}</span></div>
              <div class="prop-row"><span>XML 对象数</span><span>${state.xmlData.stats.totalObjects}</span></div>
              <div class="prop-row"><span>关联关系数</span><span>${state.xmlData.stats.totalRelations}</span></div>
            </div>`
          : ''
      }
    `;
    const expBtn = document.getElementById('btnExportDiag');
    if (expBtn) {
      expBtn.addEventListener('click', () => {
        const report = {
          header: state.vueData.header,
          stats: state.vueData.stats,
          diagnostics: state.vueData.diagnostics,
        };
        downloadFile(`ViewVue_Diagnostics_${Date.now()}.json`, JSON.stringify(report, null, 2), 'application/json');
      });
    }
    el.inspectorContent.querySelectorAll('[data-audit-id]').forEach((node) => {
      node.addEventListener('click', () => {
        const oid = Number(node.dataset.auditId);
        viewer.selectObject(oid);
        viewer.fitToSelected();
      });
    });
    return;
  }

  const obj = state.vueData.objects[id];
  const xmlRec = getXmlRecordForVueObj(obj);
  const [r, g, b] = obj.material.diffuse.map((v) => Math.round(v * 255));
  const bb = obj.bbox;

  let html = `
    <div class="prop-section">
      <div class="prop-title">基本信息</div>
      <div class="prop-row"><span>名称</span><span>${escapeHtml(getDisplayName(obj))}</span></div>
      <div class="prop-row"><span>专业</span><span>${escapeHtml(obj.discipline)}</span></div>
      ${xmlRec ? `<div class="prop-row"><span>SP3D 类型</span><span>${escapeHtml(xmlRec.type)}</span></div>` : ''}
      <div class="prop-row"><span>UID</span><span class="mono">${escapeHtml(obj.uid)}</span></div>
    </div>
    <div class="prop-section">
      <div class="prop-title">几何与材质</div>
      <div class="prop-row"><span>三角面 / 线段</span><span>${obj.triangleCount.toLocaleString()} / ${obj.lineCount}</span></div>
      <div class="prop-row"><span>尺寸 (m)</span><span>${(bb[3]-bb[0]).toFixed(3)} × ${(bb[4]-bb[1]).toFixed(3)} × ${(bb[5]-bb[2]).toFixed(3)}</span></div>
      <div class="prop-row"><span>包围盒 Min</span><span class="mono">${bb[0].toFixed(2)}, ${bb[1].toFixed(2)}, ${bb[2].toFixed(2)}</span></div>
      <div class="prop-row"><span>包围盒 Max</span><span class="mono">${bb[3].toFixed(2)}, ${bb[4].toFixed(2)}, ${bb[5].toFixed(2)}</span></div>
      <div class="prop-row"><span>材质颜色</span><span><i class="swatch inline" style="background:rgb(${r},${g},${b})"></i> rgb(${r},${g},${b})</span></div>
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

function downloadFile(filename, content, mime = 'text/plain;charset=utf-8') {
  const blob = new Blob([content], { type: mime });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/* ================= Event Wiring ================= */
el.btnOpen.addEventListener('click', () => el.fileInput.click());
el.fileInput.addEventListener('change', (e) => {
  handleFiles(e.target.files);
  e.target.value = '';
});

el.btnHomeTop.addEventListener('click', () => viewer.fitToModel());
el.walkSpeed.addEventListener('input', () => {
  const pct = Number(el.walkSpeed.value);
  el.walkSpeedVal.textContent = `${pct}%`;
  viewer.setWalkSpeedFactor(pct / 100);
});
el.groundMode.addEventListener('change', (e) => viewer.setGroundMode(e.target.value));
el.chkShadows.addEventListener('change', () => viewer.setShadowsEnabled(el.chkShadows.checked));
el.chkEdges.addEventListener('change', () => viewer.setEdgesEnabled(el.chkEdges.checked));

el.navMode.addEventListener('change', (e) => {
  viewer.setNavMode(e.target.value);
  el.walkHint.classList.toggle('hidden', e.target.value !== 'walk');
  e.target.blur();
});
el.projMode.addEventListener('change', (e) => {
  viewer.setProjection(e.target.value);
  e.target.blur();
});
el.btnFitAll.addEventListener('click', () => viewer.fitToModel());
el.btnFitSel.addEventListener('click', () => viewer.fitToSelected());

el.renderMode.addEventListener('change', (e) => {
  viewer.applyRenderMode(e.target.value);
  e.target.blur();
});
el.btnDiscColor.addEventListener('click', () => {
  state.discColorOverride = !state.discColorOverride;
  el.btnDiscColor.classList.toggle('active', state.discColorOverride);
  if (state.discColorOverride) viewer.applyDisciplinePalette();
  else viewer.resetOriginalColors();
});

el.btnIsolate.addEventListener('click', () => viewer.isolateSelected());
el.btnHide.addEventListener('click', () => viewer.hideSelected());
el.btnShowAll.addEventListener('click', () => {
  viewer.showAll();
  el.treeContent.querySelectorAll('.eye-btn').forEach((btn) => setEyeState(btn, true));
});

// Bottom Dock review tools
el.btnToolSection.addEventListener('click', () => {
  sectionMgr.setEnabled(!sectionMgr.enabled);
  syncSectionUI();
});
el.btnToolMeasure.addEventListener('click', () => {
  const isOpen = !el.measureCard.classList.contains('hidden');
  setActiveTool(isOpen ? 'none' : 'distance');
});
el.btnToolClash.addEventListener('click', () => {
  switchRightTab('clash');
  ensureRightPanelOpen();
});
el.btnToolPin.addEventListener('click', () => {
  switchRightTab('viewpoints');
  ensureRightPanelOpen();
  setActiveTool(vpMgr.pinMode ? 'none' : 'pin');
});
el.btnSnapshot.addEventListener('click', () => {
  const url = viewer.captureSnapshotDataUrl();
  const a = document.createElement('a');
  a.href = url;
  a.download = `ViewVue_Snapshot_${Date.now()}.png`;
  a.click();
});
el.btnAudit.addEventListener('click', () => {
  switchRightTab('inspector');
  ensureRightPanelOpen();
  viewer.selectObject(null);
  renderInspector(null);
});

// Quick Single-Plane Slice Rail events
el.qsAxisBtns.forEach((btn) => {
  btn.addEventListener('click', () => {
    sectionMgr.setSingleAxis(btn.dataset.qsAxis);
    syncSectionUI();
  });
});
el.qsSlider.addEventListener('input', () => {
  sectionMgr.setSingleRatio(parseFloat(el.qsSlider.value));
});
el.qsFlip.addEventListener('click', () => sectionMgr.setSingleFlip(!sectionMgr.singleFlip));
el.qsToBox.addEventListener('click', () => {
  sectionMgr.setMode('box');
  switchRightTab('section');
  ensureRightPanelOpen();
  syncSectionUI();
});

// Section tab controls
el.secEnable.addEventListener('change', () => {
  sectionMgr.setEnabled(el.secEnable.checked);
  syncSectionUI();
});
el.secShowBox.addEventListener('change', () => sectionMgr.setShowBox(el.secShowBox.checked));
el.secModeSingle.addEventListener('click', () => {
  sectionMgr.setMode('single');
  if (!sectionMgr.enabled) sectionMgr.setEnabled(true);
  syncSectionUI();
});
el.secModeBox.addEventListener('click', () => {
  sectionMgr.setMode('box');
  if (!sectionMgr.enabled) sectionMgr.setEnabled(true);
  syncSectionUI();
});
el.secReset.addEventListener('click', () => {
  sectionMgr.reset();
  syncSectionUI();
});
const bindSecAxis = (axis, minEl, maxEl, valEl) => {
  const onSlide = () => {
    if (!sectionMgr.enabled) sectionMgr.setEnabled(true);
    if (sectionMgr.mode !== 'box') sectionMgr.setMode('box');
    const lo = parseFloat(minEl.value);
    const hi = parseFloat(maxEl.value);
    sectionMgr.setRange(axis, Math.min(lo, hi), Math.max(lo, hi));
    valEl.textContent = `${Math.min(lo, hi).toFixed(2)} ~ ${Math.max(lo, hi).toFixed(2)} m`;
    syncSectionUI();
  };
  minEl.addEventListener('input', onSlide);
  maxEl.addEventListener('input', onSlide);
};
bindSecAxis('x', el.secXMin, el.secXMax, el.secXVal);
bindSecAxis('y', el.secYMin, el.secYMax, el.secYVal);
bindSecAxis('z', el.secZMin, el.secZMax, el.secZVal);

// Bottom-Right CAD Measure Card events
el.mcModeBtns.forEach((btn) => {
  btn.addEventListener('click', () => setActiveTool(btn.dataset.mMode));
});
el.mcLockBtns.forEach((btn) => {
  btn.addEventListener('click', () => {
    el.mcLockBtns.forEach((x) => x.classList.remove('active'));
    btn.classList.add('active');
    measureMgr.setAxisLock(btn.dataset.mLock);
  });
});
el.mcUnit.addEventListener('click', () => {
  const next = measureMgr.unit === 'm' ? 'mm' : 'm';
  el.mcUnit.textContent = next;
  measureMgr.setUnit(next);
});
el.mcShowXYZ.addEventListener('change', () => measureMgr.setShowXYZ(el.mcShowXYZ.checked));
el.mcUndo.addEventListener('click', () => measureMgr.undo());
el.mcClear.addEventListener('click', () => measureMgr.clearAll());
el.mcClose.addEventListener('click', () => setActiveTool('none'));

// Measure tab buttons (synced)
el.mBtnDist?.addEventListener('click', () => setActiveTool(measureMgr.mode === 'distance' ? 'none' : 'distance'));
el.mBtnCoord?.addEventListener('click', () => setActiveTool(measureMgr.mode === 'coords' ? 'none' : 'coords'));
el.mBtnClear?.addEventListener('click', () => measureMgr.clearAll());

// Clash tab buttons
el.btnRunClash.addEventListener('click', () => {
  if (!state.vueData) return;
  state.clashes = runClashDetection(state.vueData, {
    disciplineA: el.clashDiscA.value,
    disciplineB: el.clashDiscB.value,
    mode: el.clashMode.value,
    toleranceMm: parseFloat(el.clashTol.value) || 0,
    getDisplayName,
  });
  renderClashList();
});
el.btnClearClash.addEventListener('click', () => viewer.clearClashHighlight());
el.btnExportClash.addEventListener('click', () => {
  if (state.clashes.length === 0) return;
  downloadFile(`ViewVue_Clashes_${Date.now()}.csv`, exportClashesToCsv(state.clashes), 'text/csv;charset=utf-8');
});

// Viewpoint tab buttons
el.btnSaveVp.addEventListener('click', () => {
  const title = el.vpTitle.value.trim() || `视点 #${vpMgr.viewpoints.length + 1}`;
  vpMgr.saveCurrentViewpoint(title, el.vpNote.value.trim(), null);
  el.vpTitle.value = '';
  el.vpNote.value = '';
});
el.btnPlacePin.addEventListener('click', () => setActiveTool(vpMgr.pinMode ? 'none' : 'pin'));
el.btnExportVp.addEventListener('click', () => {
  downloadFile(`ViewVue_Review_${Date.now()}.json`, vpMgr.exportJson(), 'application/json');
});
el.btnImportVp.addEventListener('click', () => el.importJsonInput.click());
el.importJsonInput.addEventListener('change', async (e) => {
  const file = e.target.files?.[0];
  if (!file) return;
  try {
    const count = vpMgr.importJson(await file.text());
    setStatus(`已导入 ${count} 条视点与批注`);
  } catch (err) {
    setStatus(`导入失败: ${err.message}`);
  }
  e.target.value = '';
});

// Tabs & Search
el.leftTabBtns.forEach((b) =>
  b.addEventListener('click', () => {
    el.leftTabBtns.forEach((x) => x.classList.remove('active'));
    b.classList.add('active');
    state.leftTab = b.dataset.leftTab;
    renderLeftPanel();
  })
);
el.rightTabBtns.forEach((b) =>
  b.addEventListener('click', () => switchRightTab(b.dataset.rightTab))
);
el.searchInput.addEventListener('input', (e) => {
  state.searchQuery = e.target.value;
  renderLeftPanel();
});

// Keyboard shortcuts
window.addEventListener('keydown', (e) => {
  if (e.target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(e.target.tagName)) return;
  if (e.key === 'Escape') {
    setActiveTool('none');
    viewer.clearClashHighlight();
    viewer.selectObject(null);
  } else if (e.key.toLowerCase() === 'f') {
    viewer.fitToModel();
  } else if (e.key.toLowerCase() === 'h') {
    viewer.hideSelected();
  } else if (e.key.toLowerCase() === 'i') {
    viewer.isolateSelected();
  }
});

// Drag & Drop
window.addEventListener('dragover', (e) => {
  e.preventDefault();
  el.dropOverlay.classList.remove('hidden');
});
window.addEventListener('dragleave', (e) => {
  if (e.relatedTarget === null && state.vueData) el.dropOverlay.classList.add('hidden');
});
window.addEventListener('drop', (e) => {
  e.preventDefault();
  if (state.vueData) el.dropOverlay.classList.add('hidden');
  handleFiles(e.dataTransfer.files);
});

// Sync Three.js viewport background with Studio Dark / Light theme toggle
window.addEventListener('viewvue:theme', (e) => {
  if (viewer.groundMode === 'grass') return;
  const isLight = e.detail?.theme === 'light';
  if (viewer?.scene?.background) {
    viewer.scene.background.setHex(isLight ? 0xe7edf5 : 0x0b1019);
    viewer.requestRender(2);
  }
});
