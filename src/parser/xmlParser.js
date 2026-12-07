/**
 * SmartPlant 3D (.xml) Metadata & Plant Hierarchy Parser
 *
 * Parses the companion .xml file exported alongside .vue from SmartPlant 3D.
 * Works in browsers (native DOMParser) and in Node.js (via lightweight regex fallback).
 */

const HIERARCHY_REL_TYPES = new Set([
  'PBSSystemHierarchy',
  'OwnsPartOcc',
  'MemberDesignParent',
  'SPSMemberSystemSysParent',
  'PathRunFeatures',
  'OwnsImpliedParts',
]);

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
 * Parse SmartPlant 3D XML string into structured metadata, object map, and plant hierarchy tree.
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
          name: name || tag,
          type: tag,
          interfaces,
          children: [],
          parentUid: null,
        };
        objectsByUid.set(uid, rec);
        objectsByNormalizedUid.set(rec.normalizedUid, rec);
        objectsByNormalizedUid.set(rec.normalizedUid.toLowerCase(), rec);
      }
    }
  } else {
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
        name: name || tag,
        type: tag,
        interfaces,
        children: [],
        parentUid: null,
      };
      objectsByUid.set(uid, rec);
      objectsByNormalizedUid.set(rec.normalizedUid, rec);
      objectsByNormalizedUid.set(rec.normalizedUid.toLowerCase(), rec);
    }
  }

  for (const rel of relations) {
    if (!HIERARCHY_REL_TYPES.has(rel.defUid)) continue;
    const parent = objectsByUid.get(rel.uid1);
    const child = objectsByUid.get(rel.uid2);
    if (parent && child && parent !== child && !child.parentUid) {
      child.parentUid = parent.uid;
      parent.children.push(child);
    }
  }

  const roots = [];
  for (const rec of objectsByUid.values()) {
    if (
      !rec.parentUid &&
      rec.type !== 'P3DDrawingRepresentation' &&
      rec.type !== 'P3DSmartPlantReviewDocument' &&
      rec.type !== 'SameAs'
    ) {
      roots.push(rec);
    }
  }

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
