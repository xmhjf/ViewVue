/**
 * SmartPlant 3D (.xml) Metadata & Plant Hierarchy Parser
 *
 * Parses the companion .xml file exported alongside .vue from SmartPlant 3D
 * and reconstructs the design-side SP3D Workspace Explorer system hierarchy
 * (Plant -> Area -> Unit -> Discipline Systems -> Pipelines/Equipment/Structures -> Parts).
 *
 * Works in browsers (native DOMParser) and in Node.js (via lightweight regex fallback).
 */

/**
 * SP3D relationships where UID1 = Child and UID2 = Parent.
 * Ordered by priority (primary system hierarchy before sub-component links).
 */
const CHILD_TO_PARENT_RELS = new Set([
  'PBSSystemHierarchy',
  'PipingConnectors',
  'CablewayConnectors',
  'ConduitConnectors',
  'DuctingConnectors',
  'SPSMemberSystemSysParent',
  'MemberDesignParent',
  'EquipmentNozzle',
  'EquipmentFoundationPortComposition',
  'EquipmentComponents',
  'EquipmentComponentComponents',
  'SupportHasComponents',
  'FootingComponents',
  'SlabComponents',
  'WallComponents',
  'StairComponents',
  'LadderComponents',
  'HandrailComponents',
]);

/**
 * SP3D relationships where UID1 = Parent and UID2 = Child.
 */
const PARENT_TO_CHILD_RELS = new Set([
  'OwnsPartOcc',
  'OwnsImpliedParts',
  'OwnsImpliedItems',
]);

/**
 * Non-tree wrapper / topology / routing-feature object types that belong in
 * attribute lookup maps, but should NOT appear as nodes in the Plant Hierarchy tree.
 */
const NON_TREE_TYPES = new Set([
  'P3DDrawingRepresentation',
  'P3DSmartPlantReviewDocument',
  'SameAs',
  'P3DDistributionConnection',
  'P3DFrameConnection',
  'P3DProcessPoint',
  'P3DGeneralNote',
]);

/**
 * SP3D system/container types that should always remain visible in the plant tree
 * (matching design-side Workspace Explorer) even when they contain 0 3D geometries.
 */
const SYSTEM_NODE_TYPES = new Set([
  'P3DPlantRoot',
  'P3DAreaSystem',
  'P3DUnitSystem',
  'P3DGenericSystem',
  'P3DElectricalSystem',
  'P3DMachinerySystem',
  'P3DPipingSystem',
  'P3DPipelineSystem',
  'P3DStructuralSystem',
  'P3DDuctingSystem',
  'P3DConduitSystem',
  'P3DCablewaySystem',
  'P3DEquipment',
  'P3DPipeRun',
  'P3DMemberSystemLinear',
  'P3DFooting',
  'P3DStructAssemblyConnection',
  'P3DHangerDesignSupport',
]);

function isExcludedTreeType(type) {
  if (!type) return true;
  if (NON_TREE_TYPES.has(type)) return true;
  if (type.endsWith('PathFeature')) return true;
  return false;
}

export function isSystemNodeType(type) {
  if (!type) return false;
  if (SYSTEM_NODE_TYPES.has(type)) return true;
  return type.endsWith('System');
}

/**
 * Normalize SmartPlant 3D UID by stripping common model prefix ("AAAV:M:" or similar "XXXX:M:")
 * so it matches the UID stored inside .vue binary objects.
 */
export function normalizeUid(uid) {
  if (!uid) return '';
  const idx = uid.indexOf(':M:');
  if (idx !== -1 && idx <= 8) {
    return uid.slice(idx + 3);
  }
  return uid;
}

/**
 * Strip common test/export suffixes (e.g. "-ModifyByCode") when matching against SP3D_SystemPath.
 */
function normalizeMatchName(name) {
  if (!name) return '';
  return name.replace(/-ModifyByCode$/i, '').trim().toLowerCase();
}

function parseRange(rec) {
  const r = rec?.interfaces?.I3DRange;
  if (!r) return null;
  const x1 = parseFloat(r.Range1X);
  const y1 = parseFloat(r.Range1Y);
  const z1 = parseFloat(r.Range1Z);
  const x2 = parseFloat(r.Range2X);
  const y2 = parseFloat(r.Range2Y);
  const z2 = parseFloat(r.Range2Z);
  if (![x1, y1, z1, x2, y2, z2].every(Number.isFinite)) return null;
  return [
    Math.min(x1, x2), Math.min(y1, y2), Math.min(z1, z2),
    Math.max(x1, x2), Math.max(y1, y2), Math.max(z1, z2),
  ];
}

function rangeContains(outer, inner, tol = 0.08) {
  return (
    inner[0] >= outer[0] - tol && inner[3] <= outer[3] + tol &&
    inner[1] >= outer[1] - tol && inner[4] <= outer[4] + tol &&
    inner[2] >= outer[2] - tol && inner[5] <= outer[5] + tol
  );
}

function rangeCenterDistSq(a, b) {
  const ax = (a[0] + a[3]) * 0.5, ay = (a[1] + a[4]) * 0.5, az = (a[2] + a[5]) * 0.5;
  const bx = (b[0] + b[3]) * 0.5, by = (b[1] + b[4]) * 0.5, bz = (b[2] + b[5]) * 0.5;
  const dx = ax - bx, dy = ay - by, dz = az - bz;
  return dx * dx + dy * dy + dz * dz;
}

function isAncestor(potentialAncestor, node, objectsByUid) {
  let cur = node;
  let guard = 0;
  while (cur && cur.parentUid && guard++ < 64) {
    if (cur.parentUid === potentialAncestor.uid) return true;
    cur = objectsByUid.get(cur.parentUid);
  }
  return false;
}

function attachChild(parent, child, objectsByUid) {
  if (!parent || !child || parent === child || child.parentUid) return false;
  if (isAncestor(child, parent, objectsByUid)) return false;
  child.parentUid = parent.uid;
  parent.children.push(child);
  return true;
}

const naturalCompare = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' }).compare;

function sortTreeRecursive(nodes) {
  nodes.sort((a, b) => {
    const aSys = a.children.length > 0 || isSystemNodeType(a.type) ? 0 : 1;
    const bSys = b.children.length > 0 || isSystemNodeType(b.type) ? 0 : 1;
    if (aSys !== bSys) return aSys - bSys;
    return naturalCompare(a.name || '', b.name || '');
  });
  for (const n of nodes) {
    if (n.children.length > 0) sortTreeRecursive(n.children);
  }
}

/**
 * Parse SmartPlant 3D XML string into structured metadata, object map, and design-side plant hierarchy tree.
 */
export function parseSmartPlantXml(xmlText) {
  const objectsByUid = new Map();
  const objectsByNormalizedUid = new Map();
  const relations = [];
  let containerMeta = {};

  if (typeof DOMParser !== 'undefined') {
    const doc = new DOMParser().parseFromString(xmlText, 'application/xml');
    const root = doc.documentElement;
    if (root && root.tagName === 'Container') {
      for (const attr of Array.from(root.attributes)) {
        containerMeta[attr.name] = attr.value;
      }
      for (const el of Array.from(root.children)) {
        const tag = el.tagName;
        if (tag === 'Rel') {
          const irel = el.getElementsByTagName('IRel')[0];
          if (irel) {
            relations.push({
              uid1: irel.getAttribute('UID1') || '',
              uid2: irel.getAttribute('UID2') || '',
              defUid: irel.getAttribute('DefUID') || '',
            });
          }
          continue;
        }
        const iobj = el.getElementsByTagName('IObject')[0];
        if (!iobj) continue;
        const uid = iobj.getAttribute('UID') || '';
        const name = iobj.getAttribute('Name') || '';
        const interfaces = {};
        for (const child of Array.from(el.children)) {
          const attrs = {};
          for (const attr of Array.from(child.attributes)) {
            attrs[attr.name] = attr.value;
          }
          if (Object.keys(attrs).length > 0) {
            interfaces[child.tagName] = attrs;
          }
        }
        const rec = {
          uid,
          normalizedUid: normalizeUid(uid),
          name: name || tag.replace(/^P3D/, ''),
          type: tag,
          systemPath: interfaces.I3DSystemHierarchy?.SP3D_SystemPath || '',
          interfaces,
          children: [],
          parentUid: null,
          isVirtual: false,
        };
        objectsByUid.set(uid, rec);
        objectsByNormalizedUid.set(rec.normalizedUid, rec);
        objectsByNormalizedUid.set(rec.normalizedUid.toLowerCase(), rec);
      }
    }
  } else {
    // Lightweight Node.js fallback parser for automated testing
    const containerMatch = xmlText.match(/<Container\s+([^>]+)>/);
    if (containerMatch) {
      containerMeta = parseAttrs(containerMatch[1]);
    }
    const blockRe = /<([A-Za-z0-9_]+)>([\s\S]*?)<\/\1>/g;
    let m;
    while ((m = blockRe.exec(xmlText)) !== null) {
      const tag = m[1];
      const body = m[2];
      if (tag === 'Rel') {
        const relM = body.match(/<IRel\s+([^/>]+)\/>/);
        if (relM) {
          const a = parseAttrs(relM[1]);
          relations.push({ uid1: a.UID1 || '', uid2: a.UID2 || '', defUid: a.DefUID || '' });
        }
        continue;
      }
      const objM = body.match(/<IObject\s+([^/>]+)\/>/);
      if (!objM) continue;
      const objAttrs = parseAttrs(objM[1]);
      const uid = objAttrs.UID || '';
      const name = objAttrs.Name || '';
      const interfaces = {};
      const ifaceRe = /<([A-Za-z0-9_]+)\s+([^/>]+)\/>/g;
      let im;
      while ((im = ifaceRe.exec(body)) !== null) {
        interfaces[im[1]] = parseAttrs(im[2]);
      }
      const rec = {
        uid,
        normalizedUid: normalizeUid(uid),
        name: name || tag.replace(/^P3D/, ''),
        type: tag,
        systemPath: interfaces.I3DSystemHierarchy?.SP3D_SystemPath || '',
        interfaces,
        children: [],
        parentUid: null,
        isVirtual: false,
      };
      objectsByUid.set(uid, rec);
      objectsByNormalizedUid.set(rec.normalizedUid, rec);
      objectsByNormalizedUid.set(rec.normalizedUid.toLowerCase(), rec);
    }
  }

  // Pass 1: Primary child -> parent hierarchy relationships (UID1 = child, UID2 = parent)
  for (const rel of relations) {
    if (!CHILD_TO_PARENT_RELS.has(rel.defUid)) continue;
    const child = objectsByUid.get(rel.uid1);
    const parent = objectsByUid.get(rel.uid2);
    if (!child || !parent) continue;
    if (isExcludedTreeType(child.type) || isExcludedTreeType(parent.type)) continue;
    attachChild(parent, child, objectsByUid);
  }

  // Pass 2: Parent -> child ownership relationships (UID1 = parent, UID2 = child)
  // Run OwnsPartOcc before OwnsImpliedParts / OwnsImpliedItems so primary parts take precedence.
  for (const passDef of ['OwnsPartOcc', 'OwnsImpliedParts', 'OwnsImpliedItems']) {
    for (const rel of relations) {
      if (rel.defUid !== passDef) continue;
      const parent = objectsByUid.get(rel.uid1);
      const child = objectsByUid.get(rel.uid2);
      if (!parent || !child) continue;
      if (isExcludedTreeType(child.type) || isExcludedTreeType(parent.type)) continue;
      attachChild(parent, child, objectsByUid);
    }
  }

  // Pass 3: Fallback parenting via I3DSystemHierarchy.SP3D_SystemPath (e.g. P3DFireProofing)
  // Build a lookup from canonical system path -> node
  const nodeByPath = new Map();
  const nameCandidates = new Map();
  for (const rec of objectsByUid.values()) {
    if (isExcludedTreeType(rec.type)) continue;
    const clean = normalizeMatchName(rec.name);
    if (clean) {
      if (!nameCandidates.has(clean)) nameCandidates.set(clean, []);
      nameCandidates.get(clean).push(rec);
    }
    if (rec.systemPath && clean) {
      const fullPath = `${rec.systemPath.toLowerCase()}\\${clean}`;
      if (!nodeByPath.has(fullPath)) nodeByPath.set(fullPath, rec);
    }
  }

  for (const rec of objectsByUid.values()) {
    if (rec.parentUid || isExcludedTreeType(rec.type) || !rec.systemPath) continue;
    const targetPath = rec.systemPath.toLowerCase();
    let parent = nodeByPath.get(targetPath);
    if (!parent) {
      // Walk up path segments to find deepest existing node
      const segs = targetPath.split('\\').filter(Boolean);
      for (let i = segs.length - 1; i >= 0 && !parent; i--) {
        const subPath = segs.slice(0, i + 1).join('\\');
        parent = nodeByPath.get(subPath);
        if (!parent) {
          const cands = nameCandidates.get(segs[i]);
          if (cands && cands.length === 1) parent = cands[0];
        }
      }
    }
    if (parent) attachChild(parent, rec, objectsByUid);
  }

  // Pass 4: Spatial/type fallback for unlinked structural sub-parts (e.g. P3DFootingComponent, P3DCustomPlatePart)
  const footings = [];
  const asmConns = [];
  let footingsSys = null;
  let asmConnsSys = null;
  for (const rec of objectsByUid.values()) {
    if (rec.type === 'P3DFooting') footings.push({ rec, range: parseRange(rec) });
    else if (rec.type === 'P3DStructAssemblyConnection') asmConns.push({ rec, range: parseRange(rec) });
    else if (rec.type === 'P3DStructuralSystem') {
      const cname = normalizeMatchName(rec.name);
      if (cname === 'footings') footingsSys = rec;
      else if (cname === 'assembly connections') asmConnsSys = rec;
    }
  }

  for (const rec of objectsByUid.values()) {
    if (rec.parentUid || isExcludedTreeType(rec.type)) continue;
    if (rec.type === 'P3DFootingComponent') {
      const r = parseRange(rec);
      let best = null;
      if (r) {
        let bestDist = Infinity;
        for (const f of footings) {
          if (f.range && rangeContains(f.range, r, 0.08)) {
            const d = rangeCenterDistSq(f.range, r);
            if (d < bestDist) { bestDist = d; best = f.rec; }
          }
        }
      }
      attachChild(best || footingsSys, rec, objectsByUid);
    } else if (rec.type === 'P3DCustomPlatePart') {
      const r = parseRange(rec);
      let best = null;
      if (r) {
        let bestDist = Infinity;
        for (const ac of asmConns) {
          if (ac.range && rangeContains(ac.range, r, 0.15)) {
            const d = rangeCenterDistSq(ac.range, r);
            if (d < bestDist) { bestDist = d; best = ac.rec; }
          }
        }
      }
      attachChild(best || asmConnsSys, rec, objectsByUid);
    }
  }

  // Collect top-level roots
  const rawRoots = [];
  for (const rec of objectsByUid.values()) {
    if (!rec.parentUid && !isExcludedTreeType(rec.type)) {
      rawRoots.push(rec);
    }
  }

  // Pass 5: Reconstruct virtual ancestor chain (Plant -> Area -> Unit) from SP3D_SystemPath
  // e.g. "SP3DTrain\A2\U02\Equipment" -> prefix ["SP3DTrain", "A2", "U02"]
  const prefixCounts = new Map();
  for (const rootRec of rawRoots) {
    const rootClean = normalizeMatchName(rootRec.name);
    const stack = [...rootRec.children];
    let inspected = 0;
    while (stack.length > 0 && inspected < 40) {
      const cur = stack.pop();
      inspected++;
      if (cur.systemPath) {
        const segs = cur.systemPath.split('\\').filter(Boolean);
        const idx = segs.findIndex((s) => s.toLowerCase() === rootClean);
        if (idx > 0) {
          const prefixKey = segs.slice(0, idx).join('\\');
          prefixCounts.set(prefixKey, (prefixCounts.get(prefixKey) || 0) + 1);
          break;
        }
      }
      if (cur.children.length > 0) {
        for (const ch of cur.children) stack.push(ch);
      }
    }
  }

  let bestPrefix = '';
  let bestPrefixCount = 0;
  for (const [k, cnt] of prefixCounts.entries()) {
    if (cnt > bestPrefixCount) {
      bestPrefixCount = cnt;
      bestPrefix = k;
    }
  }

  let roots = rawRoots;
  if (bestPrefix) {
    const segs = bestPrefix.split('\\').filter(Boolean);
    const virtualTypes = ['P3DPlantRoot', 'P3DAreaSystem', 'P3DUnitSystem'];
    let prevNode = null;
    let topVirtual = null;
    for (let i = 0; i < segs.length; i++) {
      const vType = virtualTypes[Math.min(i, virtualTypes.length - 1)];
      const vUid = `__VIRTUAL__:${segs.slice(0, i + 1).join('\\')}`;
      const vNode = {
        uid: vUid,
        normalizedUid: vUid,
        name: segs[i],
        type: vType,
        systemPath: segs.slice(0, i).join('\\'),
        interfaces: {},
        children: [],
        parentUid: prevNode ? prevNode.uid : null,
        isVirtual: true,
      };
      if (prevNode) prevNode.children.push(vNode);
      else topVirtual = vNode;
      prevNode = vNode;
    }
    if (prevNode) {
      for (const r of rawRoots) {
        r.parentUid = prevNode.uid;
        prevNode.children.push(r);
      }
      roots = [topVirtual];
    }
  }

  sortTreeRecursive(roots);

  return {
    meta: containerMeta,
    objectsByUid,
    objectsByNormalizedUid,
    relations,
    roots,
    stats: {
      totalObjects: objectsByUid.size,
      totalRelations: relations.length,
      rootCount: roots.length,
    },
  };
}

function parseAttrs(attrStr) {
  const attrs = {};
  const re = /([A-Za-z0-9_:-]+)="([^"]*)"/g;
  let m;
  while ((m = re.exec(attrStr)) !== null) {
    attrs[m[1]] = m[2];
  }
  return attrs;
}
