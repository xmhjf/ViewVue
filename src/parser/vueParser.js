/**
 * SmartPlant Review (.vue) Binary Parser & Geometry Tessellator
 *
 * Parses Hexagon / Intergraph SmartPlant 3D exported .vue binary files
 * directly in the browser (ArrayBuffer) or Node.js.
 *
 * Supported geometry types:
 *  - 231: Multi-group assembly container
 *  - 230: Transformed geometry group (4x4 double matrix + primitive linked list)
 *  -  14: Planar face with outer boundary loop (lines, polylines, circles, arcs)
 *  -  31: Extruded surface / capped solid (circle, polyline, or complex curve along vector)
 *  -  32: Surface of revolution (circle, arc, polyline, or complex curve around axis)
 *  -  33: Ruled surface (loft between two cross-section curves)
 *  -  23: Cone / Frustum
 *  -  29: Sphere
 *  -  30: Torus (full & trimmed elbow)
 *  -   4: Standalone polygon / polyline
 *  -  15: Standalone circle / ellipse
 *  -  16: Standalone arc
 *  -   3: Standalone line segment (e.g. structural grids)
 *  -  40: Point marker
 */

let CURVE_SEGMENTS = 24;
let REV_SEGMENTS = 24;
let TORUS_MAJOR_SEGMENTS = 24;
let TORUS_MINOR_SEGMENTS = 14;

function configureAdaptiveLod(objectCount) {
  if (objectCount > 6000) {
    CURVE_SEGMENTS = 12;
    REV_SEGMENTS = 12;
    TORUS_MAJOR_SEGMENTS = 12;
    TORUS_MINOR_SEGMENTS = 8;
  } else if (objectCount > 1500) {
    CURVE_SEGMENTS = 16;
    REV_SEGMENTS = 16;
    TORUS_MAJOR_SEGMENTS = 16;
    TORUS_MINOR_SEGMENTS = 10;
  } else {
    CURVE_SEGMENTS = 24;
    REV_SEGMENTS = 24;
    TORUS_MAJOR_SEGMENTS = 24;
    TORUS_MINOR_SEGMENTS = 14;
  }
}

function readCString(bytes, offset, maxLen = 256) {
  if (offset < 0 || offset >= bytes.length) return '';
  let end = offset;
  const limit = Math.min(bytes.length, offset + maxLen);
  while (end < limit && bytes[end] !== 0) end++;
  let out = '';
  for (let i = offset; i < end; i++) {
    out += String.fromCharCode(bytes[i]);
  }
  return out;
}

function readMat4(view, offset) {
  const m = new Float64Array(16);
  for (let i = 0; i < 16; i++) {
    m[i] = view.getFloat64(offset + i * 8, true);
  }
  return m;
}

function isIdentityMat4(m) {
  for (let i = 0; i < 16; i++) {
    const expected = (i === 0 || i === 5 || i === 10 || i === 15) ? 1 : 0;
    if (Math.abs(m[i] - expected) > 1e-9) return false;
  }
  return true;
}

function transformPoint(pt, m) {
  if (!m) return pt;
  const [x, y, z] = pt;
  return [
    x * m[0] + y * m[4] + z * m[8] + m[12],
    x * m[1] + y * m[5] + z * m[9] + m[13],
    x * m[2] + y * m[6] + z * m[10] + m[14],
  ];
}

function transformDir(dir, m) {
  if (!m) return dir;
  const [x, y, z] = dir;
  return [
    x * m[0] + y * m[4] + z * m[8],
    x * m[1] + y * m[5] + z * m[9],
    x * m[2] + y * m[6] + z * m[10],
  ];
}

function vecAdd(a, b) { return [a[0] + b[0], a[1] + b[1], a[2] + b[2]]; }
function vecSub(a, b) { return [a[0] - b[0], a[1] - b[1], a[2] - b[2]]; }
function vecScale(a, s) { return [a[0] * s, a[1] * s, a[2] * s]; }
function vecDot(a, b) { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; }
function vecCross(a, b) {
  return [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
}
function vecLen(a) { return Math.hypot(a[0], a[1], a[2]); }
function vecNorm(a) {
  const l = vecLen(a);
  return l > 1e-12 ? [a[0] / l, a[1] / l, a[2] / l] : [0, 0, 1];
}
function ptDistSq(a, b) {
  const dx = a[0] - b[0], dy = a[1] - b[1], dz = a[2] - b[2];
  return dx * dx + dy * dy + dz * dz;
}

function rotatePointAroundAxis(pt, axisOrigin, axisDir, angle) {
  const u = vecNorm(axisDir);
  const p = vecSub(pt, axisOrigin);
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  const dot = vecDot(u, p);
  const cross = vecCross(u, p);
  return [
    axisOrigin[0] + p[0] * c + cross[0] * s + u[0] * dot * (1 - c),
    axisOrigin[1] + p[1] * c + cross[1] * s + u[1] * dot * (1 - c),
    axisOrigin[2] + p[2] * c + cross[2] * s + u[2] * dot * (1 - c),
  ];
}

function readVec3(view, offset) {
  return [
    view.getFloat64(offset, true),
    view.getFloat64(offset + 8, true),
    view.getFloat64(offset + 16, true),
  ];
}

/**
 * Sample any supported curve type into an array of 3D points.
 */
function sampleCurve(view, base, relOffset, curveType, segments = CURVE_SEGMENTS) {
  const pos = base + relOffset;
  if (pos < 0 || pos >= view.byteLength) return [];

  if (curveType === 3) {
    if (pos + 64 > view.byteLength) return [];
    const origin = readVec3(view, pos);
    const dir = readVec3(view, pos + 24);
    const t0 = view.getFloat64(pos + 48, true);
    const t1 = view.getFloat64(pos + 56, true);
    return [
      vecAdd(origin, vecScale(dir, t0)),
      vecAdd(origin, vecScale(dir, t1)),
    ];
  }

  if (curveType === 4) {
    if (pos + 8 > view.byteLength) return [];
    const ptsRel = view.getUint32(pos, true);
    const count = view.getUint32(pos + 4, true);
    const ptsPos = base + ptsRel;
    if (count === 0 || count > 100000 || ptsPos + count * 24 > view.byteLength) return [];
    const pts = new Array(count);
    for (let i = 0; i < count; i++) {
      pts[i] = readVec3(view, ptsPos + i * 24);
    }
    return pts;
  }

  if (curveType === 15 || curveType === 16) {
    const needed = curveType === 16 ? 96 : 80;
    if (pos + needed > view.byteLength) return [];
    const center = readVec3(view, pos);
    const normal = vecNorm(readVec3(view, pos + 24));
    const majorAxis = readVec3(view, pos + 48);
    const ratio = view.getFloat64(pos + 72, true);
    const majorLen = vecLen(majorAxis);
    if (majorLen < 1e-12) return [center];

    const uDir = vecScale(majorAxis, 1 / majorLen);
    const vDir = vecNorm(vecCross(normal, uDir));
    const minorLen = majorLen * (Number.isFinite(ratio) && ratio > 0 ? ratio : 1);

    let startAngle = 0;
    let sweepAngle = Math.PI * 2;
    if (curveType === 16) {
      startAngle = view.getFloat64(pos + 80, true);
      const endAngle = view.getFloat64(pos + 88, true);
      sweepAngle = endAngle - startAngle;
      if (sweepAngle <= 1e-9) sweepAngle += Math.PI * 2;
    }

    const steps = Math.max(4, Math.round((Math.abs(sweepAngle) / (Math.PI * 2)) * segments));
    const pts = [];
    for (let i = 0; i <= steps; i++) {
      const a = startAngle + (sweepAngle * i) / steps;
      const ca = Math.cos(a) * majorLen;
      const sa = Math.sin(a) * minorLen;
      pts.push([
        center[0] + uDir[0] * ca + vDir[0] * sa,
        center[1] + uDir[1] * ca + vDir[1] * sa,
        center[2] + uDir[2] * ca + vDir[2] * sa,
      ]);
    }
    return pts;
  }

  if (curveType === 12) {
    if (pos + 8 > view.byteLength) return [];
    const arrRel = view.getUint32(pos, true);
    const count = view.getUint32(pos + 4, true);
    const arrPos = base + arrRel;
    if (count === 0 || count > 10000 || arrPos + count * 8 > view.byteLength) return [];
    const allPts = [];
    for (let i = 0; i < count; i++) {
      const subRel = view.getUint32(arrPos + i * 8, true);
      const subType = view.getUint32(arrPos + i * 8 + 4, true);
      const subPts = sampleCurve(view, base, subRel, subType, Math.max(8, Math.floor(segments / 2)));
      for (let j = 0; j < subPts.length; j++) {
        if (allPts.length > 0 && j === 0 && ptDistSq(allPts[allPts.length - 1], subPts[j]) < 1e-10) {
          continue;
        }
        allPts.push(subPts[j]);
      }
    }
    return allPts;
  }

  return [];
}

function chainCurveSegments(segList) {
  const valid = segList.filter((s) => s.length >= 2);
  if (valid.length === 0) return [];
  if (valid.length === 1) return valid[0];

  const used = new Uint8Array(valid.length);
  const chain = [...valid[0]];
  used[0] = 1;

  for (let step = 1; step < valid.length; step++) {
    const tail = chain[chain.length - 1];
    let bestIdx = -1;
    let bestRev = false;
    let bestDist = Infinity;

    for (let i = 0; i < valid.length; i++) {
      if (used[i]) continue;
      const seg = valid[i];
      const dStart = ptDistSq(tail, seg[0]);
      if (dStart < bestDist) {
        bestDist = dStart;
        bestIdx = i;
        bestRev = false;
      }
      const dEnd = ptDistSq(tail, seg[seg.length - 1]);
      if (dEnd < bestDist) {
        bestDist = dEnd;
        bestIdx = i;
        bestRev = true;
      }
    }

    if (bestIdx === -1) break;
    used[bestIdx] = 1;
    const seg = bestRev ? [...valid[bestIdx]].reverse() : valid[bestIdx];
    for (let j = 0; j < seg.length; j++) {
      if (j === 0 && ptDistSq(chain[chain.length - 1], seg[j]) < 1e-8) continue;
      chain.push(seg[j]);
    }
  }

  return chain;
}

/**
 * Simple robust 2D ear-clipping triangulation for a planar 3D polygon.
 * Optional `desiredNormalDir` (world space) ensures outward-facing winding & normal.
 */
function triangulatePlanarPolygon(pts, outPos, outNorm, mat, desiredNormalDir = null) {
  const clean = [];
  for (let i = 0; i < pts.length; i++) {
    const p = transformPoint(pts[i], mat);
    if (clean.length === 0 || ptDistSq(clean[clean.length - 1], p) > 1e-10) {
      clean.push(p);
    }
  }
  if (clean.length > 2 && ptDistSq(clean[0], clean[clean.length - 1]) < 1e-10) {
    clean.pop();
  }
  const n = clean.length;
  if (n < 3) return;

  let nx = 0, ny = 0, nz = 0;
  for (let i = 0; i < n; i++) {
    const a = clean[i];
    const b = clean[(i + 1) % n];
    nx += (a[1] - b[1]) * (a[2] + b[2]);
    ny += (a[2] - b[2]) * (a[0] + b[0]);
    nz += (a[0] - b[0]) * (a[1] + b[1]);
  }
  const nLen = Math.hypot(nx, ny, nz);
  if (nLen < 1e-12) return;
  let normal = [nx / nLen, ny / nLen, nz / nLen];

  if (desiredNormalDir && vecDot(normal, desiredNormalDir) < 0) {
    clean.reverse();
    normal = [-normal[0], -normal[1], -normal[2]];
  }

  if (n === 3) {
    pushTri(clean[0], clean[1], clean[2], normal, outPos, outNorm);
    return;
  }
  if (n === 4) {
    pushTri(clean[0], clean[1], clean[2], normal, outPos, outNorm);
    pushTri(clean[0], clean[2], clean[3], normal, outPos, outNorm);
    return;
  }

  const ax = Math.abs(normal[0]), ay = Math.abs(normal[1]), az = Math.abs(normal[2]);
  let ix = 0, iy = 1;
  if (ax >= ay && ax >= az) { ix = 1; iy = 2; }
  else if (ay >= ax && ay >= az) { ix = 2; iy = 0; }

  const pts2d = clean.map((p) => [p[ix], p[iy]]);
  let area2 = 0;
  for (let i = 0; i < n; i++) {
    const a = pts2d[i];
    const b = pts2d[(i + 1) % n];
    area2 += a[0] * b[1] - b[0] * a[1];
  }
  const sign = area2 >= 0 ? 1 : -1;

  const indices = [];
  for (let i = 0; i < n; i++) indices.push(i);

  const cross2d = (a, b, c) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  const ptInTri = (p, a, b, c) => {
    const c1 = cross2d(a, b, p) * sign;
    const c2 = cross2d(b, c, p) * sign;
    const c3 = cross2d(c, a, p) * sign;
    return c1 >= -1e-9 && c2 >= -1e-9 && c3 >= -1e-9;
  };

  let guard = n * n;
  while (indices.length > 3 && guard-- > 0) {
    let earFound = false;
    const m = indices.length;
    for (let i = 0; i < m; i++) {
      const i0 = indices[(i + m - 1) % m];
      const i1 = indices[i];
      const i2 = indices[(i + 1) % m];
      const a = pts2d[i0], b = pts2d[i1], c = pts2d[i2];
      if (cross2d(a, b, c) * sign <= 1e-11) continue;

      let containsOther = false;
      for (let j = 0; j < m; j++) {
        const ij = indices[j];
        if (ij === i0 || ij === i1 || ij === i2) continue;
        if (ptInTri(pts2d[ij], a, b, c)) {
          containsOther = true;
          break;
        }
      }
      if (!containsOther) {
        pushTri(clean[i0], clean[i1], clean[i2], normal, outPos, outNorm);
        indices.splice(i, 1);
        earFound = true;
        break;
      }
    }
    if (!earFound) {
      for (let i = 1; i < indices.length - 1; i++) {
        pushTri(clean[indices[0]], clean[indices[i]], clean[indices[i + 1]], normal, outPos, outNorm);
      }
      return;
    }
  }
  if (indices.length === 3) {
    pushTri(clean[indices[0]], clean[indices[1]], clean[indices[2]], normal, outPos, outNorm);
  }
}

function pushTri(a, b, c, normal, outPos, outNorm) {
  if (!normal) {
    const e1 = vecSub(b, a);
    const e2 = vecSub(c, a);
    const cr = vecCross(e1, e2);
    const l = vecLen(cr);
    if (l < 1e-12) return;
    normal = [cr[0] / l, cr[1] / l, cr[2] / l];
  }
  outPos.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]);
  outNorm.push(
    normal[0], normal[1], normal[2],
    normal[0], normal[1], normal[2],
    normal[0], normal[1], normal[2]
  );
}

function pushQuad(p00, p10, p11, p01, outPos, outNorm) {
  pushTri(p00, p10, p11, null, outPos, outNorm);
  pushTri(p00, p11, p01, null, outPos, outNorm);
}

function resampleCurve(pts, targetCount) {
  if (pts.length === targetCount) return pts;
  if (pts.length < 2) return Array(targetCount).fill(pts[0] || [0, 0, 0]);
  const out = [];
  for (let i = 0; i < targetCount; i++) {
    const t = (i / (targetCount - 1)) * (pts.length - 1);
    const idx = Math.min(pts.length - 2, Math.floor(t));
    const frac = t - idx;
    const a = pts[idx], b = pts[idx + 1];
    out.push([
      a[0] + (b[0] - a[0]) * frac,
      a[1] + (b[1] - a[1]) * frac,
      a[2] + (b[2] - a[2]) * frac,
    ]);
  }
  return out;
}

function tessellatePrimitive(view, base, dp, pType, mat, outPos, outNorm, outLines) {
  if (dp < 0 || dp >= view.byteLength) return;

  if (pType === 14) {
    if (dp + 0x50 > view.byteLength) return;
    const blRel = view.getUint32(dp + 0x48, true);
    const numB = view.getUint32(dp + 0x4c, true);
    if (numB === 0 || numB > 100) return;

    const bPos = base + blRel;
    if (bPos + 8 > view.byteLength) return;
    const loopRel = view.getUint32(bPos, true);
    const numCurves = view.getUint32(bPos + 4, true);
    if (numCurves === 0 || numCurves > 2000) return;

    const lPos = base + loopRel;
    if (lPos + numCurves * 8 > view.byteLength) return;
    const segs = [];
    for (let ci = 0; ci < numCurves; ci++) {
      const cRel = view.getUint32(lPos + ci * 8, true);
      const cType = view.getUint32(lPos + ci * 8 + 4, true);
      const pts = sampleCurve(view, base, cRel, cType);
      if (pts.length >= 2) segs.push(pts);
    }
    const loopPts = chainCurveSegments(segs);
    if (loopPts.length >= 3) {
      triangulatePlanarPolygon(loopPts, outPos, outNorm, mat);
    }
    return;
  }

  if (pType === 31) {
    // Extruded Surface / Solid:
    // +0x00 extrudeVec (3d), +0x1c flags (bit 0x10000 = solid/capped), +0x20 (curve_rel, curve_type)
    if (dp + 0x28 > view.byteLength) return;
    const extVec = readVec3(view, dp);
    const flags = view.getUint32(dp + 0x1c, true);
    const isCapped = (flags & 0x10000) !== 0;
    const cRel = view.getUint32(dp + 0x20, true);
    const cType = view.getUint32(dp + 0x24, true);
    const pts = sampleCurve(view, base, cRel, cType);
    if (pts.length < 2) return;

    const extLen = vecLen(extVec);
    if (extLen > 1e-9) {
      for (let i = 0; i < pts.length - 1; i++) {
        const a0 = transformPoint(pts[i], mat);
        const b0 = transformPoint(pts[i + 1], mat);
        const a1 = transformPoint(vecAdd(pts[i], extVec), mat);
        const b1 = transformPoint(vecAdd(pts[i + 1], extVec), mat);
        pushQuad(a0, b0, b1, a1, outPos, outNorm);
      }
    }

    // Generate solid end caps (fixes hollow flanges, nozzles, cylinders, and capped prisms)
    const isClosedProfile = cType === 15 || (pts.length >= 3 && ptDistSq(pts[0], pts[pts.length - 1]) < 1e-4);
    if (isCapped && isClosedProfile && pts.length >= 3) {
      const worldDir = extLen > 1e-9 ? vecNorm(transformDir(extVec, mat)) : null;
      const negDir = worldDir ? [-worldDir[0], -worldDir[1], -worldDir[2]] : null;
      triangulatePlanarPolygon(pts, outPos, outNorm, mat, negDir);
      if (extLen > 1e-9) {
        const topPts = pts.map((p) => vecAdd(p, extVec));
        triangulatePlanarPolygon(topPts, outPos, outNorm, mat, worldDir);
      }
    }
    return;
  }

  if (pType === 32) {
    if (dp + 0x48 > view.byteLength) return;
    const axisOrigin = readVec3(view, dp);
    const axisDir = readVec3(view, dp + 24);
    const sweepAngle = view.getFloat64(dp + 48, true);
    const flags = view.getUint32(dp + 0x3c, true);
    const isCapped = (flags & 0x10000) !== 0;
    const cRel = view.getUint32(dp + 0x40, true);
    const cType = view.getUint32(dp + 0x44, true);
    const profile = sampleCurve(view, base, cRel, cType);
    if (profile.length < 2 || !Number.isFinite(sweepAngle) || Math.abs(sweepAngle) < 1e-6) return;

    const steps = Math.max(6, Math.round((Math.abs(sweepAngle) / (Math.PI * 2)) * REV_SEGMENTS));
    const rings = [];
    for (let s = 0; s <= steps; s++) {
      const a = (sweepAngle * s) / steps;
      rings.push(profile.map((p) => transformPoint(rotatePointAroundAxis(p, axisOrigin, axisDir, a), mat)));
    }
    for (let s = 0; s < steps; s++) {
      const r0 = rings[s];
      const r1 = rings[s + 1];
      for (let i = 0; i < profile.length - 1; i++) {
        pushQuad(r0[i], r0[i + 1], r1[i + 1], r1[i], outPos, outNorm);
      }
    }

    if (isCapped && Math.abs(sweepAngle) < Math.PI * 2 - 1e-3 && profile.length >= 3) {
      const isClosed = cType === 15 || ptDistSq(profile[0], profile[profile.length - 1]) < 1e-4;
      if (isClosed) {
        triangulatePlanarPolygon(profile, outPos, outNorm, mat);
        const endProfile = profile.map((p) => rotatePointAroundAxis(p, axisOrigin, axisDir, sweepAngle));
        triangulatePlanarPolygon(endProfile, outPos, outNorm, mat);
      }
    }
    return;
  }

  if (pType === 33) {
    if (dp + 8 > view.byteLength) return;
    const r1 = view.getUint32(dp, true);
    const r2 = view.getUint32(dp + 4, true);
    const p1 = base + r1;
    const p2 = base + r2;
    if (p1 + 8 > view.byteLength || p2 + 8 > view.byteLength) return;
    const c1 = sampleCurve(view, base, view.getUint32(p1, true), view.getUint32(p1 + 4, true));
    const c2 = sampleCurve(view, base, view.getUint32(p2, true), view.getUint32(p2 + 4, true));
    if (c1.length < 2 || c2.length < 2) return;

    const count = Math.max(c1.length, c2.length);
    const rc1 = resampleCurve(c1, count).map((p) => transformPoint(p, mat));
    const rc2 = resampleCurve(c2, count).map((p) => transformPoint(p, mat));
    for (let i = 0; i < count - 1; i++) {
      pushQuad(rc1[i], rc1[i + 1], rc2[i + 1], rc2[i], outPos, outNorm);
    }
    return;
  }

  if (pType === 23) {
    if (dp + 0x68 > view.byteLength) return;
    const baseCenter = readVec3(view, dp);
    const axis = vecNorm(readVec3(view, dp + 24));
    const baseRadVec = readVec3(view, dp + 48);
    const cosH = view.getFloat64(dp + 80, true);
    const sinH = view.getFloat64(dp + 88, true);
    const blRel = view.getUint32(dp + 0x60, true);
    const numB = view.getUint32(dp + 0x64, true);

    const r0 = vecLen(baseRadVec);
    if (r0 < 1e-12 || Math.abs(sinH) < 1e-9) return;

    const uDir = vecNorm(baseRadVec);
    const vDir = vecNorm(vecCross(axis, uDir));

    let hMin = Infinity;
    let hMax = -Infinity;
    const angles = [];

    const maxLoops = Math.min(numB, 32);
    for (let bi = 0; bi < maxLoops; bi++) {
      const bPos = base + blRel + bi * 12;
      if (bPos + 8 > view.byteLength) break;
      const lRel = view.getUint32(bPos, true);
      const numCurves = view.getUint32(bPos + 4, true);
      const lPos = base + lRel;
      if (numCurves === 0 || numCurves > 1000 || lPos + numCurves * 8 > view.byteLength) continue;

      for (let ci = 0; ci < numCurves; ci++) {
        const cRel = view.getUint32(lPos + ci * 8, true);
        const cType = view.getUint32(lPos + ci * 8 + 4, true);
        const cPts = sampleCurve(view, base, cRel, cType, 16);
        for (let k = 0; k < cPts.length; k++) {
          const rel = vecSub(cPts[k], baseCenter);
          const hProj = vecDot(rel, axis);
          if (hProj < hMin) hMin = hProj;
          if (hProj > hMax) hMax = hProj;
          if (numB === 1) {
            const u = vecDot(rel, uDir);
            const v = vecDot(rel, vDir);
            if (u * u + v * v > 1e-10) {
              let a = Math.atan2(v, u);
              if (a < 0) a += Math.PI * 2;
              angles.push(a);
            }
          }
        }
      }
    }

    if (!Number.isFinite(hMin) || !Number.isFinite(hMax) || hMax - hMin < 1e-6) {
      hMin = 0;
      hMax = r0;
    }

    let thetaStart = 0;
    let thetaSweep = Math.PI * 2;
    if (numB === 1 && angles.length >= 3) {
      angles.sort((a, b) => a - b);
      let maxGap = 0;
      let gapIdx = -1;
      for (let i = 0; i < angles.length; i++) {
        const next = i + 1 < angles.length ? angles[i + 1] : angles[0] + Math.PI * 2;
        const gap = next - angles[i];
        if (gap > maxGap) {
          maxGap = gap;
          gapIdx = i;
        }
      }
      if (maxGap > 0.35 && gapIdx >= 0) {
        thetaStart = (gapIdx + 1 < angles.length) ? angles[gapIdx + 1] : angles[0];
        thetaSweep = Math.PI * 2 - maxGap;
      }
    }

    const rMin = Math.max(0, r0 + hMin * (cosH / sinH));
    const rMax = Math.max(0, r0 + hMax * (cosH / sinH));
    const botCenter = vecAdd(baseCenter, vecScale(axis, hMin));
    const topCenter = vecAdd(baseCenter, vecScale(axis, hMax));

    const segs = Math.max(4, Math.round((thetaSweep / (Math.PI * 2)) * CURVE_SEGMENTS));
    const ring0 = [];
    const ring1 = [];
    for (let i = 0; i <= segs; i++) {
      const a = thetaStart + (thetaSweep * i) / segs;
      const ca = Math.cos(a), sa = Math.sin(a);
      const radial = [uDir[0] * ca + vDir[0] * sa, uDir[1] * ca + vDir[1] * sa, uDir[2] * ca + vDir[2] * sa];
      ring0.push(transformPoint(vecAdd(botCenter, vecScale(radial, rMin)), mat));
      ring1.push(transformPoint(vecAdd(topCenter, vecScale(radial, rMax)), mat));
    }
    for (let i = 0; i < segs; i++) {
      if (rMax < 1e-7) {
        pushTri(ring0[i], ring0[i + 1], ring1[i], null, outPos, outNorm);
      } else if (rMin < 1e-7) {
        pushTri(ring0[i], ring1[i + 1], ring1[i], null, outPos, outNorm);
      } else {
        pushQuad(ring0[i], ring0[i + 1], ring1[i + 1], ring1[i], outPos, outNorm);
      }
    }
    return;
  }

  if (pType === 30) {
    if (dp + 0x58 > view.byteLength) return;
    const center = readVec3(view, dp);
    const normal = vecNorm(readVec3(view, dp + 24));
    const uDir = vecNorm(readVec3(view, dp + 48));
    const vDir = vecNorm(vecCross(normal, uDir));
    const majorR = view.getFloat64(dp + 72, true);
    const minorR = view.getFloat64(dp + 80, true);
    if (majorR <= 0 || minorR <= 0) return;

    let phiStart = 0;
    let phiSweep = Math.PI * 2;
    if (dp + 0x60 <= view.byteLength) {
      const blRel = view.getUint32(dp + 0x58, true);
      const numB = view.getUint32(dp + 0x5c, true);
      if (numB >= 2 && blRel > 0 && base + blRel + 24 <= view.byteLength) {
        const loopAngles = [];
        for (let bi = 0; bi < 2; bi++) {
          const bPos = base + blRel + bi * 12;
          const lRel = view.getUint32(bPos, true);
          const lPos = base + lRel;
          if (lPos + 8 <= view.byteLength) {
            const cRel = view.getUint32(lPos, true);
            const cType = view.getUint32(lPos + 4, true);
            if (cType === 15 || cType === 16) {
              const cCenter = readVec3(view, base + cRel);
              const rel = vecSub(cCenter, center);
              let a = Math.atan2(vecDot(rel, vDir), vecDot(rel, uDir));
              if (a < 0) a += Math.PI * 2;
              loopAngles.push(a);
            }
          }
        }
        if (loopAngles.length === 2) {
          let diff = loopAngles[1] - loopAngles[0];
          if (diff <= 1e-6) diff += Math.PI * 2;
          if (diff > Math.PI + 1e-4) {
            phiStart = loopAngles[1];
            phiSweep = Math.PI * 2 - diff;
          } else {
            phiStart = loopAngles[0];
            phiSweep = diff;
          }
        }
      }
    }

    const majorSegs = Math.max(4, Math.round((phiSweep / (Math.PI * 2)) * TORUS_MAJOR_SEGMENTS));
    const rings = [];
    for (let i = 0; i <= majorSegs; i++) {
      const phi = phiStart + (phiSweep * i) / majorSegs;
      const cp = Math.cos(phi), sp = Math.sin(phi);
      const radial = [uDir[0] * cp + vDir[0] * sp, uDir[1] * cp + vDir[1] * sp, uDir[2] * cp + vDir[2] * sp];
      const ringCenter = vecAdd(center, vecScale(radial, majorR));
      const ring = [];
      for (let j = 0; j <= TORUS_MINOR_SEGMENTS; j++) {
        const theta = (Math.PI * 2 * j) / TORUS_MINOR_SEGMENTS;
        const ct = Math.cos(theta) * minorR;
        const st = Math.sin(theta) * minorR;
        const pt = [
          ringCenter[0] + radial[0] * ct + normal[0] * st,
          ringCenter[1] + radial[1] * ct + normal[1] * st,
          ringCenter[2] + radial[2] * ct + normal[2] * st,
        ];
        ring.push(transformPoint(pt, mat));
      }
      rings.push(ring);
    }
    for (let i = 0; i < majorSegs; i++) {
      for (let j = 0; j < TORUS_MINOR_SEGMENTS; j++) {
        pushQuad(rings[i][j], rings[i + 1][j], rings[i + 1][j + 1], rings[i][j + 1], outPos, outNorm);
      }
    }
    return;
  }

  if (pType === 29) {
    // Sphere primitive: +0x00 center (3d), +0x48 radius (f64)
    if (dp + 0x50 > view.byteLength) return;
    const center = readVec3(view, dp);
    const radius = view.getFloat64(dp + 0x48, true);
    if (!Number.isFinite(radius) || radius <= 1e-9 || radius > 1e6) return;
    const latSegs = 8;
    const lonSegs = 12;
    const rings = [];
    for (let i = 0; i <= latSegs; i++) {
      const phi = (Math.PI * i) / latSegs;
      const sp = Math.sin(phi), cp = Math.cos(phi);
      const ring = [];
      for (let j = 0; j <= lonSegs; j++) {
        const theta = (Math.PI * 2 * j) / lonSegs;
        const pt = [
          center[0] + radius * sp * Math.cos(theta),
          center[1] + radius * sp * Math.sin(theta),
          center[2] + radius * cp,
        ];
        ring.push(transformPoint(pt, mat));
      }
      rings.push(ring);
    }
    for (let i = 0; i < latSegs; i++) {
      for (let j = 0; j < lonSegs; j++) {
        pushQuad(rings[i][j], rings[i + 1][j], rings[i + 1][j + 1], rings[i][j + 1], outPos, outNorm);
      }
    }
    return;
  }

  if (pType === 4) {
    const pts = sampleCurve(view, base, dp - base, 4);
    if (pts.length >= 3) {
      triangulatePlanarPolygon(pts, outPos, outNorm, mat);
    } else if (pts.length === 2) {
      const a = transformPoint(pts[0], mat);
      const b = transformPoint(pts[1], mat);
      outLines.push(a[0], a[1], a[2], b[0], b[1], b[2]);
    }
    return;
  }

  if (pType === 15) {
    const pts = sampleCurve(view, base, dp - base, 15);
    if (pts.length >= 3) {
      triangulatePlanarPolygon(pts, outPos, outNorm, mat);
    }
    return;
  }

  if (pType === 16) {
    const pts = sampleCurve(view, base, dp - base, 16);
    for (let i = 0; i < pts.length - 1; i++) {
      const a = transformPoint(pts[i], mat);
      const b = transformPoint(pts[i + 1], mat);
      outLines.push(a[0], a[1], a[2], b[0], b[1], b[2]);
    }
    return;
  }

  if (pType === 3) {
    const pts = sampleCurve(view, base, dp - base, 3);
    if (pts.length === 2) {
      const a = transformPoint(pts[0], mat);
      const b = transformPoint(pts[1], mat);
      outLines.push(a[0], a[1], a[2], b[0], b[1], b[2]);
    }
  }
}

function parse230Block(view, base, blkPos, objEnd, outPos, outNorm, outLines, primStats) {
  if (blkPos + 24 > objEnd) return;
  const firstGRel = view.getUint32(blkPos, true);
  let gPos = base + firstGRel;
  let guardG = 0;

  while (gPos > base && gPos + 0x16c <= objEnd && guardG++ < 2000) {
    const nextGRel = view.getUint32(gPos + 0x18, true);
    const m = readMat4(view, gPos + 0x20);
    const mat = isIdentityMat4(m) ? null : m;
    const firstPRel = view.getUint32(gPos + 0x168, true);

    let pPos = firstPRel !== 0 ? base + firstPRel : 0;
    let guardP = 0;
    while (pPos > base && pPos + 16 <= objEnd && guardP++ < 10000) {
      const nextPRel = view.getUint32(pPos, true);
      const dataRel = view.getUint32(pPos + 4, true);
      const pType = view.getUint32(pPos + 8, true);
      primStats[pType] = (primStats[pType] || 0) + 1;

      tessellatePrimitive(view, base, base + dataRel, pType, mat, outPos, outNorm, outLines);
      pPos = nextPRel !== 0 ? base + nextPRel : 0;
    }

    gPos = nextGRel !== 0 ? base + nextGRel : 0;
  }
}

/**
 * Parse a SmartPlant Review .vue binary ArrayBuffer.
 */
export function parseVueFile(buffer) {
  const bytes = new Uint8Array(buffer);
  const view = new DataView(buffer);

  const magic = readCString(bytes, 0x0000, 64);
  if (!magic.startsWith('SmartPlant Review')) {
    throw new Error(`Unsupported file signature: "${magic}". Expected "SmartPlant Review".`);
  }

  const sourceApp = readCString(bytes, 0x0040, 64);
  const version = readCString(bytes, 0x0080, 64);
  const fileSize = view.getUint32(0x0510, true);

  const discNamesPtrTable = view.getUint32(0x0558, true);
  const discObjPtrTable = view.getUint32(0x0564, true);
  const discCountTable = view.getUint32(0x0570, true);
  const numDisciplines = view.getUint32(0x05bc, true);

  const disciplines = [];
  const rawObjects = [];

  for (let d = 0; d < numDisciplines; d++) {
    const namePtr = view.getUint32(discNamesPtrTable + d * 4, true);
    const firstObjPtr = view.getUint32(discObjPtrTable + d * 4, true);
    const expectedCount = view.getUint32(discCountTable + d * 4, true);
    const name = readCString(bytes, namePtr, 128) || `Discipline_${d}`;
    disciplines.push({ index: d, name, expectedCount, objectCount: 0 });

    let p = firstObjPtr;
    let guard = 0;
    while (p > 0 && p < bytes.length && guard++ < 500000) {
      rawObjects.push({ discIndex: d, discName: name, offset: p });
      disciplines[d].objectCount++;
      p = view.getUint32(p + 0x50, true);
    }
  }

  rawObjects.sort((a, b) => a.offset - b.offset);
  configureAdaptiveLod(rawObjects.length);

  const materialsMap = new Map();
  function getMaterial(matOffset) {
    if (materialsMap.has(matOffset)) return materialsMap.get(matOffset);
    let mat = {
      offset: matOffset,
      ambient: [0.3, 0.3, 0.35],
      diffuse: [0.65, 0.72, 0.8],
      specular: [0.3, 0.3, 0.3],
      opacity: 1.0,
    };
    if (matOffset > 0 && matOffset + 0x58 <= bytes.length) {
      const f = [];
      for (let i = 0; i < 10; i++) {
        f.push(view.getFloat32(matOffset + 0x30 + i * 4, true));
      }
      if (f.every((v) => Number.isFinite(v) && v >= -0.01 && v <= 1.01)) {
        mat = {
          offset: matOffset,
          ambient: [clamp01(f[0]), clamp01(f[1]), clamp01(f[2])],
          diffuse: [clamp01(f[3]), clamp01(f[4]), clamp01(f[5])],
          specular: [clamp01(f[6]), clamp01(f[7]), clamp01(f[8])],
          opacity: clamp01(f[9] > 0.02 ? f[9] : 1.0),
        };
      }
    }
    materialsMap.set(matOffset, mat);
    return mat;
  }

  const objects = [];
  const globalBBox = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
  const primitiveTotals = {};
  let totalTriangles = 0;
  let totalLineSegments = 0;

  for (let i = 0; i < rawObjects.length; i++) {
    const { discIndex, discName, offset: p } = rawObjects[i];
    const objEnd = i + 1 < rawObjects.length ? rawObjects[i + 1].offset : bytes.length;

    const bbox = [
      view.getFloat64(p + 0x08, true),
      view.getFloat64(p + 0x10, true),
      view.getFloat64(p + 0x18, true),
      view.getFloat64(p + 0x20, true),
      view.getFloat64(p + 0x28, true),
      view.getFloat64(p + 0x30, true),
    ];

    const matOffset = view.getUint32(p + 0x3c, true);
    const geomType = view.getUint32(p + 0x68, true);
    const p70 = view.getUint32(p + 0x70, true);
    const uidOffset = view.getUint32(p + 0x8c, true);
    const uid = readCString(bytes, uidOffset, 256);
    const material = getMaterial(matOffset);

    const outPos = [];
    const outNorm = [];
    const outLines = [];
    const primStats = {};
    const base = p + 0x70;

    if (geomType === 230) {
      parse230Block(view, base, p70, objEnd, outPos, outNorm, outLines, primStats);
    } else if (geomType === 231) {
      if (p70 + 16 <= objEnd) {
        let blkRel = view.getUint32(p70, true);
        let guardB = 0;
        while (blkRel !== 0 && base + blkRel + 24 <= objEnd && guardB++ < 2000) {
          const blkPos = base + blkRel;
          parse230Block(view, base, blkPos, objEnd, outPos, outNorm, outLines, primStats);
          blkRel = view.getUint32(blkPos + 8, true);
        }
      }
    } else {
      primStats[geomType] = 1;
      tessellatePrimitive(view, base, p70, geomType, null, outPos, outNorm, outLines);
    }

    for (const [k, v] of Object.entries(primStats)) {
      primitiveTotals[k] = (primitiveTotals[k] || 0) + v;
    }

    const triCount = outPos.length / 9;
    const lineCount = outLines.length / 6;
    totalTriangles += triCount;
    totalLineSegments += lineCount;

    if (bbox.every(Number.isFinite)) {
      globalBBox[0] = Math.min(globalBBox[0], bbox[0]);
      globalBBox[1] = Math.min(globalBBox[1], bbox[1]);
      globalBBox[2] = Math.min(globalBBox[2], bbox[2]);
      globalBBox[3] = Math.max(globalBBox[3], bbox[3]);
      globalBBox[4] = Math.max(globalBBox[4], bbox[4]);
      globalBBox[5] = Math.max(globalBBox[5], bbox[5]);
    }

    objects.push({
      id: i,
      uid,
      discipline: discName,
      disciplineIndex: discIndex,
      geomType,
      bbox,
      material,
      positions: new Float32Array(outPos),
      normals: new Float32Array(outNorm),
      linePositions: new Float32Array(outLines),
      triangleCount: triCount,
      lineCount,
      primStats,
    });
  }

  return {
    header: {
      magic,
      sourceApp,
      version,
      fileSize,
    },
    disciplines,
    materials: Array.from(materialsMap.values()),
    objects,
    bbox: globalBBox,
    stats: {
      objectCount: objects.length,
      materialCount: materialsMap.size,
      totalTriangles,
      totalLineSegments,
      primitiveTotals,
    },
  };
}

function clamp01(v) {
  return Math.max(0, Math.min(1, v));
}


/**
 * Asynchronous chunked parser for large .vue files with real-time progress callbacks.
 * Keeps the browser UI responsive while parsing tens of thousands of objects.
 */
export async function parseVueFileAsync(buffer, onProgress = null) {
  const bytes = new Uint8Array(buffer);
  const view = new DataView(buffer);

  const magic = readCString(bytes, 0x0000, 64);
  if (!magic.startsWith('SmartPlant Review')) {
    throw new Error(`Unsupported file signature: "${magic}". Expected "SmartPlant Review".`);
  }

  const sourceApp = readCString(bytes, 0x0040, 64);
  const version = readCString(bytes, 0x0080, 64);
  const fileSize = view.getUint32(0x0510, true);

  const discNamesPtrTable = view.getUint32(0x0558, true);
  const discObjPtrTable = view.getUint32(0x0564, true);
  const discCountTable = view.getUint32(0x0570, true);
  const numDisciplines = view.getUint32(0x05bc, true);

  const disciplines = [];
  const rawObjects = [];

  for (let d = 0; d < numDisciplines; d++) {
    const namePtr = view.getUint32(discNamesPtrTable + d * 4, true);
    const firstObjPtr = view.getUint32(discObjPtrTable + d * 4, true);
    const expectedCount = view.getUint32(discCountTable + d * 4, true);
    const name = readCString(bytes, namePtr, 128) || `Discipline_${d}`;
    disciplines.push({ index: d, name, expectedCount, objectCount: 0 });

    let p = firstObjPtr;
    let guard = 0;
    while (p > 0 && p < bytes.length && guard++ < 500000) {
      rawObjects.push({ discIndex: d, discName: name, offset: p });
      disciplines[d].objectCount++;
      p = view.getUint32(p + 0x50, true);
    }
  }

  rawObjects.sort((a, b) => a.offset - b.offset);
  configureAdaptiveLod(rawObjects.length);

  const materialsMap = new Map();
  function getMaterial(matOffset) {
    if (materialsMap.has(matOffset)) return materialsMap.get(matOffset);
    let mat = {
      offset: matOffset,
      ambient: [0.3, 0.3, 0.35],
      diffuse: [0.65, 0.72, 0.8],
      specular: [0.3, 0.3, 0.3],
      opacity: 1.0,
    };
    if (matOffset > 0 && matOffset + 0x58 <= bytes.length) {
      const f = [];
      for (let i = 0; i < 10; i++) {
        f.push(view.getFloat32(matOffset + 0x30 + i * 4, true));
      }
      if (f.every((v) => Number.isFinite(v) && v >= -0.01 && v <= 1.01)) {
        mat = {
          offset: matOffset,
          ambient: [clamp01(f[0]), clamp01(f[1]), clamp01(f[2])],
          diffuse: [clamp01(f[3]), clamp01(f[4]), clamp01(f[5])],
          specular: [clamp01(f[6]), clamp01(f[7]), clamp01(f[8])],
          opacity: clamp01(f[9] > 0.02 ? f[9] : 1.0),
        };
      }
    }
    materialsMap.set(matOffset, mat);
    return mat;
  }

  const objects = [];
  const globalBBox = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
  const primitiveTotals = {};
  let totalTriangles = 0;
  let totalLineSegments = 0;
  const total = rawObjects.length;
  let lastYield = performance.now();

  for (let i = 0; i < total; i++) {
    const { discIndex, discName, offset: p } = rawObjects[i];
    const objEnd = i + 1 < total ? rawObjects[i + 1].offset : bytes.length;

    const bbox = [
      view.getFloat64(p + 0x08, true),
      view.getFloat64(p + 0x10, true),
      view.getFloat64(p + 0x18, true),
      view.getFloat64(p + 0x20, true),
      view.getFloat64(p + 0x28, true),
      view.getFloat64(p + 0x30, true),
    ];

    const matOffset = view.getUint32(p + 0x3c, true);
    const geomType = view.getUint32(p + 0x68, true);
    const p70 = view.getUint32(p + 0x70, true);
    const uidOffset = view.getUint32(p + 0x8c, true);
    const uid = readCString(bytes, uidOffset, 256);
    const material = getMaterial(matOffset);

    const outPos = [];
    const outNorm = [];
    const outLines = [];
    const primStats = {};
    const base = p + 0x70;

    if (geomType === 230) {
      parse230Block(view, base, p70, objEnd, outPos, outNorm, outLines, primStats);
    } else if (geomType === 231) {
      if (p70 + 16 <= objEnd) {
        let blkRel = view.getUint32(p70, true);
        let guardB = 0;
        while (blkRel !== 0 && base + blkRel + 24 <= objEnd && guardB++ < 2000) {
          const blkPos = base + blkRel;
          parse230Block(view, base, blkPos, objEnd, outPos, outNorm, outLines, primStats);
          blkRel = view.getUint32(blkPos + 8, true);
        }
      }
    } else {
      primStats[geomType] = 1;
      tessellatePrimitive(view, base, p70, geomType, null, outPos, outNorm, outLines);
    }

    for (const [k, v] of Object.entries(primStats)) {
      primitiveTotals[k] = (primitiveTotals[k] || 0) + v;
    }

    const triCount = outPos.length / 9;
    const lineCount = outLines.length / 6;
    totalTriangles += triCount;
    totalLineSegments += lineCount;

    if (bbox.every(Number.isFinite)) {
      globalBBox[0] = Math.min(globalBBox[0], bbox[0]);
      globalBBox[1] = Math.min(globalBBox[1], bbox[1]);
      globalBBox[2] = Math.min(globalBBox[2], bbox[2]);
      globalBBox[3] = Math.max(globalBBox[3], bbox[3]);
      globalBBox[4] = Math.max(globalBBox[4], bbox[4]);
      globalBBox[5] = Math.max(globalBBox[5], bbox[5]);
    }

    objects.push({
      id: i,
      uid,
      discipline: discName,
      disciplineIndex: discIndex,
      geomType,
      bbox,
      material,
      positions: new Float32Array(outPos),
      normals: new Float32Array(outNorm),
      linePositions: new Float32Array(outLines),
      triangleCount: triCount,
      lineCount,
      primStats,
    });

    if (i === total - 1 || (i % 32 === 0 && performance.now() - lastYield > 16)) {
      if (onProgress) {
        onProgress({
          current: i + 1,
          total,
          percent: total > 0 ? ((i + 1) / total) * 100 : 100,
          triangles: totalTriangles,
        });
      }
      await new Promise((r) => setTimeout(r, 0));
      lastYield = performance.now();
    }
  }

  return {
    header: { magic, sourceApp, version, fileSize },
    disciplines,
    materials: Array.from(materialsMap.values()),
    objects,
    bbox: globalBBox,
    stats: {
      objectCount: objects.length,
      materialCount: materialsMap.size,
      totalTriangles,
      totalLineSegments,
      primitiveTotals,
    },
  };
}
