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
 *  -  30: Torus
 *  -   4: Standalone polygon / polyline
 *  -  15: Standalone circle / ellipse
 *  -   3: Standalone line segment (e.g. structural grids)
 *  -  40: Point marker
 */

let CURVE_SEGMENTS = 24;
let REV_SEGMENTS = 24;
let TORUS_MAJOR_SEGMENTS = 24;
let TORUS_MINOR_SEGMENTS = 14;

function configureAdaptiveLod(objectCount, fileBytes = 0) {
  const mb = fileBytes / (1024 * 1024);
  if (mb > 120 || objectCount > 40000) {
    CURVE_SEGMENTS = 8;
    REV_SEGMENTS = 8;
    TORUS_MAJOR_SEGMENTS = 8;
    TORUS_MINOR_SEGMENTS = 6;
  } else if (mb > 40 || objectCount > 15000) {
    CURVE_SEGMENTS = 10;
    REV_SEGMENTS = 10;
    TORUS_MAJOR_SEGMENTS = 10;
    TORUS_MINOR_SEGMENTS = 7;
  } else if (objectCount > 6000) {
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

class GrowableTypedBuffer {
  constructor(Ctor, chunkSize = 65536) {
    this.Ctor = Ctor;
    this.chunkSize = chunkSize;
    this.chunks = [];
    this.cur = null;
    this.curPos = 0;
    this.length = 0;
  }
  pushArray(arr) {
    const n = arr.length;
    if (n === 0) return;
    let srcOff = 0;
    while (srcOff < n) {
      if (!this.cur || this.curPos >= this.cur.length) {
        const cap = Math.max(this.chunkSize, n - srcOff);
        this.cur = new this.Ctor(cap);
        this.chunks.push(this.cur);
        this.curPos = 0;
      }
      const take = Math.min(this.cur.length - this.curPos, n - srcOff);
      for (let i = 0; i < take; i++) this.cur[this.curPos + i] = arr[srcOff + i];
      this.curPos += take;
      srcOff += take;
      this.length += take;
    }
  }
  pushQuantizedNormals(arr) {
    const n = arr.length;
    if (n === 0) return;
    let srcOff = 0;
    while (srcOff < n) {
      if (!this.cur || this.curPos >= this.cur.length) {
        const cap = Math.max(this.chunkSize, n - srcOff);
        this.cur = new this.Ctor(cap);
        this.chunks.push(this.cur);
        this.curPos = 0;
      }
      const take = Math.min(this.cur.length - this.curPos, n - srcOff);
      for (let i = 0; i < take; i++) {
        const v = arr[srcOff + i] * 127;
        this.cur[this.curPos + i] = v > 127 ? 127 : v < -127 ? -127 : (v + (v >= 0 ? 0.5 : -0.5)) | 0;
      }
      this.curPos += take;
      srcOff += take;
      this.length += take;
    }
  }
  pushFill(val, count) {
    if (count <= 0) return;
    let rem = count;
    while (rem > 0) {
      if (!this.cur || this.curPos >= this.cur.length) {
        const cap = Math.max(this.chunkSize, rem);
        this.cur = new this.Ctor(cap);
        this.chunks.push(this.cur);
        this.curPos = 0;
      }
      const take = Math.min(this.cur.length - this.curPos, rem);
      this.cur.fill(val, this.curPos, this.curPos + take);
      this.curPos += take;
      rem -= take;
      this.length += take;
    }
  }
  finish() {
    const out = new this.Ctor(this.length);
    let off = 0;
    for (let i = 0; i < this.chunks.length; i++) {
      const ch = this.chunks[i];
      const len = i === this.chunks.length - 1 ? this.curPos : ch.length;
      out.set(len === ch.length ? ch : ch.subarray(0, len), off);
      off += len;
    }
    this.chunks.length = 0;
    this.cur = null;
    return out;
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
 * Evaluate B-Spline basis functions N_{i,p}(t) at parameter t using Cox-de Boor.
 * Returns { span, basis } where basis has length (degree + 1) for control points [span - degree .. span].
 */
function evalBSplineBasis(knots, numPoles, degree, t) {
  const n = numPoles - 1;
  const p = degree;
  const tMin = knots[p];
  const tMax = knots[n + 1];
  const clamped = Math.max(tMin, Math.min(tMax, t));

  let span = p;
  if (clamped >= tMax - 1e-12) {
    span = n;
  } else {
    let low = p;
    let high = n + 1;
    let mid = (low + high) >> 1;
    while (clamped < knots[mid] || clamped >= knots[mid + 1]) {
      if (clamped < knots[mid]) high = mid;
      else low = mid;
      mid = (low + high) >> 1;
      if (high - low <= 1) { span = low; break; }
    }
    span = mid;
  }

  const N = new Float64Array(p + 1);
  const left = new Float64Array(p + 1);
  const right = new Float64Array(p + 1);
  N[0] = 1.0;

  for (let j = 1; j <= p; j++) {
    left[j] = clamped - knots[span + 1 - j];
    right[j] = knots[span + j] - clamped;
    let saved = 0.0;
    for (let r = 0; r < j; r++) {
      const denom = right[r + 1] + left[j - r];
      const temp = Math.abs(denom) > 1e-14 ? N[r] / denom : 0.0;
      N[r] = saved + right[r + 1] * temp;
      saved = left[j - r] * temp;
    }
    N[j] = saved;
  }

  return { span, basis: N };
}

function readHexSample(view, pos, maxBytes = 96) {
  if (pos < 0 || pos >= view.byteLength) return '';
  const len = Math.min(maxBytes, view.byteLength - pos);
  let out = '';
  for (let i = 0; i < len; i++) {
    out += view.getUint8(pos + i).toString(16).padStart(2, '0');
    if ((i + 1) % 4 === 0 && i + 1 < len) out += ' ';
  }
  return out;
}

function recordUnhandled(map, typeId, view, pos, ctx) {
  let entry = map[typeId];
  if (!entry) {
    entry = {
      count: 0,
      sampleUid: ctx?.uid || '',
      sampleDiscipline: ctx?.discipline || '',
      sampleHex: readHexSample(view, pos, 96),
    };
    map[typeId] = entry;
  }
  entry.count++;
}

/**
 * Sample any supported curve type into an array of 3D points.
 */
function sampleCurve(view, base, relOffset, curveType, segments = CURVE_SEGMENTS, diag = null) {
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
      const subPts = sampleCurve(view, base, subRel, subType, Math.max(8, Math.floor(segments / 2)), diag);
      for (let j = 0; j < subPts.length; j++) {
        if (allPts.length > 0 && j === 0 && ptDistSq(allPts[allPts.length - 1], subPts[j]) < 1e-10) {
          continue;
        }
        allPts.push(subPts[j]);
      }
    }
    return allPts;
  }

  if (curveType === 27) {
    // B-Spline / NURBS Curve:
    // +0x00 polesRel, +0x04 weightsRel, +0x08 knotsRel, +0x18 numPoles, +0x1c numKnots
    if (pos + 0x2c > view.byteLength) return [];
    const polesRel = view.getUint32(pos + 0x00, true);
    const weightsRel = view.getUint32(pos + 0x04, true);
    const knotsRel = view.getUint32(pos + 0x08, true);
    const numPoles = view.getUint32(pos + 0x18, true);
    const numKnots = view.getUint32(pos + 0x1c, true);
    if (numPoles < 2 || numPoles > 10000 || numKnots <= numPoles || numKnots > 20000) return [];

    const order = numKnots - numPoles;
    const degree = order - 1;
    if (degree < 1 || degree > 10) return [];

    // Offsets in curveType 27 are relative to base (fallback to pos if small)
    const refBase = polesRel < 0x100 && pos + polesRel + numPoles * 24 <= view.byteLength ? pos : base;
    const polesPos = refBase + polesRel;
    const knotsPos = refBase + knotsRel;
    if (polesPos + numPoles * 24 > view.byteLength || knotsPos + numKnots * 8 > view.byteLength) return [];

    const poles = new Array(numPoles);
    for (let i = 0; i < numPoles; i++) {
      poles[i] = readVec3(view, polesPos + i * 24);
    }
    const knots = new Float64Array(numKnots);
    for (let i = 0; i < numKnots; i++) {
      knots[i] = view.getFloat64(knotsPos + i * 8, true);
    }

    let weights = null;
    if (weightsRel !== 0) {
      const wPos = refBase + weightsRel;
      if (wPos + numPoles * 8 <= view.byteLength) {
        weights = new Float64Array(numPoles);
        for (let i = 0; i < numPoles; i++) weights[i] = view.getFloat64(wPos + i * 8, true);
      }
    }

    if (degree === 1 && !weights) {
      return poles;
    }

    const tMin = knots[degree];
    const tMax = knots[numPoles];
    if (!Number.isFinite(tMin) || !Number.isFinite(tMax) || tMax <= tMin) return poles;

    const steps = Math.max(segments, Math.min(96, (numPoles - 1) * 4));
    const pts = [];
    for (let s = 0; s <= steps; s++) {
      const t = tMin + ((tMax - tMin) * s) / steps;
      const { span, basis } = evalBSplineBasis(knots, numPoles, degree, t);
      let x = 0, y = 0, z = 0, wSum = 0;
      for (let j = 0; j <= degree; j++) {
        const idx = span - degree + j;
        const b = basis[j];
        const pt = poles[idx];
        const bw = weights ? b * weights[idx] : b;
        x += bw * pt[0];
        y += bw * pt[1];
        z += bw * pt[2];
        wSum += bw;
      }
      if (weights && Math.abs(wSum) > 1e-12) {
        pts.push([x / wSum, y / wSum, z / wSum]);
      } else {
        pts.push([x, y, z]);
      }
    }
    return pts;
  }

  if (diag) {
    recordUnhandled(diag.unhandledCurveTypes, curveType, view, pos, diag.currentObj);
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

function pushSmoothTri(a, b, c, na, nb, nc, outPos, outNorm) {
  const e1 = vecSub(b, a);
  const e2 = vecSub(c, a);
  if (vecLen(vecCross(e1, e2)) < 1e-12) return;
  outPos.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]);
  outNorm.push(na[0], na[1], na[2], nb[0], nb[1], nb[2], nc[0], nc[1], nc[2]);
}

function pushSmoothQuad(p00, p10, p11, p01, n00, n10, n11, n01, outPos, outNorm) {
  pushSmoothTri(p00, p10, p11, n00, n10, n11, outPos, outNorm);
  pushSmoothTri(p00, p11, p01, n00, n11, n01, outPos, outNorm);
}

/**
 * Merge inner hole loops into an outer planar 3D polygon using zero-width bridge edges
 * so the existing ear-clipping triangulator produces exact cutouts (e.g. holed plates/flanges).
 */
function mergeHolesIntoOuterLoop(outerPts, holeLoops) {
  if (!holeLoops || holeLoops.length === 0) return outerPts;

  const cleanLoop = (pts) => {
    const out = [];
    for (let i = 0; i < pts.length; i++) {
      if (out.length === 0 || ptDistSq(out[out.length - 1], pts[i]) > 1e-10) out.push(pts[i]);
    }
    if (out.length > 2 && ptDistSq(out[0], out[out.length - 1]) < 1e-10) out.pop();
    return out;
  };

  let outer = cleanLoop(outerPts);
  if (outer.length < 3) return outer;

  // Compute plane normal via Newell's method
  let nx = 0, ny = 0, nz = 0;
  for (let i = 0; i < outer.length; i++) {
    const a = outer[i], b = outer[(i + 1) % outer.length];
    nx += (a[1] - b[1]) * (a[2] + b[2]);
    ny += (a[2] - b[2]) * (a[0] + b[0]);
    nz += (a[0] - b[0]) * (a[1] + b[1]);
  }
  const ax = Math.abs(nx), ay = Math.abs(ny), az = Math.abs(nz);
  let ix = 0, iy = 1;
  if (ax >= ay && ax >= az) { ix = 1; iy = 2; }
  else if (ay >= ax && ay >= az) { ix = 2; iy = 0; }

  const signedArea2 = (loop) => {
    let s = 0;
    for (let i = 0; i < loop.length; i++) {
      const a = loop[i], b = loop[(i + 1) % loop.length];
      s += a[ix] * b[iy] - b[ix] * a[iy];
    }
    return s;
  };

  // Ensure outer is CCW (positive 2D area)
  if (signedArea2(outer) < 0) outer.reverse();

  // Prepare holes: ensure each is CW (opposite to outer) and find rightmost vertex
  const holes = [];
  for (const rawHole of holeLoops) {
    const h = cleanLoop(rawHole);
    if (h.length < 3) continue;
    if (signedArea2(h) > 0) h.reverse();
    let maxIdx = 0;
    for (let i = 1; i < h.length; i++) {
      if (h[i][ix] > h[maxIdx][ix]) maxIdx = i;
    }
    holes.push({ pts: h, maxIdx, maxX: h[maxIdx][ix] });
  }
  // Process holes from rightmost to leftmost
  holes.sort((a, b) => b.maxX - a.maxX);

  for (const hole of holes) {
    const hp = hole.pts[hole.maxIdx];
    // Find closest outer vertex with x >= hp.x (fallback to globally closest)
    let bestOuterIdx = -1;
    let bestDist = Infinity;
    for (let i = 0; i < outer.length; i++) {
      const op = outer[i];
      if (op[ix] >= hp[ix] - 1e-6) {
        const d = (op[ix] - hp[ix]) ** 2 + (op[iy] - hp[iy]) ** 2;
        if (d < bestDist) {
          bestDist = d;
          bestOuterIdx = i;
        }
      }
    }
    if (bestOuterIdx === -1) {
      for (let i = 0; i < outer.length; i++) {
        const op = outer[i];
        const d = (op[ix] - hp[ix]) ** 2 + (op[iy] - hp[iy]) ** 2;
        if (d < bestDist) {
          bestDist = d;
          bestOuterIdx = i;
        }
      }
    }
    if (bestOuterIdx === -1) continue;

    // Splice hole into outer loop via bridge: outer[..bestOuterIdx] -> hole[maxIdx..maxIdx] -> outer[bestOuterIdx..]
    const rotatedHole = [
      ...hole.pts.slice(hole.maxIdx),
      ...hole.pts.slice(0, hole.maxIdx),
      hole.pts[hole.maxIdx],
    ];
    outer = [
      ...outer.slice(0, bestOuterIdx + 1),
      ...rotatedHole,
      outer[bestOuterIdx],
      ...outer.slice(bestOuterIdx + 1),
    ];
  }

  return outer;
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

function tessellatePrimitive(view, base, dp, pType, mat, outPos, outNorm, outLines, diag = null) {
  if (dp < 0 || dp >= view.byteLength) return;

  if (pType === 14) {
    if (dp + 0x50 > view.byteLength) return;
    const blRel = view.getUint32(dp + 0x48, true);
    const numB = view.getUint32(dp + 0x4c, true);
    if (numB === 0 || numB > 100) return;

    const readBoundaryLoop = (bi) => {
      const bPos = base + blRel + bi * 12;
      if (bPos + 8 > view.byteLength) return [];
      const loopRel = view.getUint32(bPos, true);
      const numCurves = view.getUint32(bPos + 4, true);
      if (numCurves === 0 || numCurves > 2000) return [];
      const lPos = base + loopRel;
      if (lPos + numCurves * 8 > view.byteLength) return [];
      const segs = [];
      for (let ci = 0; ci < numCurves; ci++) {
        const cRel = view.getUint32(lPos + ci * 8, true);
        const cType = view.getUint32(lPos + ci * 8 + 4, true);
        const pts = sampleCurve(view, base, cRel, cType, CURVE_SEGMENTS, diag);
        if (pts.length >= 2) segs.push(pts);
      }
      return chainCurveSegments(segs);
    };

    const outerPts = readBoundaryLoop(0);
    if (outerPts.length < 3) return;

    let finalPoly = outerPts;
    if (numB > 1) {
      const holeLoops = [];
      for (let bi = 1; bi < Math.min(numB, 32); bi++) {
        const hPts = readBoundaryLoop(bi);
        if (hPts.length >= 3) holeLoops.push(hPts);
      }
      if (holeLoops.length > 0) {
        finalPoly = mergeHolesIntoOuterLoop(outerPts, holeLoops);
      }
    }
    triangulatePlanarPolygon(finalPoly, outPos, outNorm, mat);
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
    const pts = sampleCurve(view, base, cRel, cType, CURVE_SEGMENTS, diag);
    if (pts.length < 2) return;

    const extLen = vecLen(extVec);
    if (extLen > 1e-9) {
      const isCircular = cType === 15 || cType === 16;
      let circleCenter = null;
      if (isCircular && base + cRel + 24 <= view.byteLength) {
        circleCenter = readVec3(view, base + cRel);
      }
      for (let i = 0; i < pts.length - 1; i++) {
        const a0 = transformPoint(pts[i], mat);
        const b0 = transformPoint(pts[i + 1], mat);
        const a1 = transformPoint(vecAdd(pts[i], extVec), mat);
        const b1 = transformPoint(vecAdd(pts[i + 1], extVec), mat);
        if (circleCenter) {
          const na = vecNorm(transformDir(vecSub(pts[i], circleCenter), mat));
          const nb = vecNorm(transformDir(vecSub(pts[i + 1], circleCenter), mat));
          pushSmoothQuad(a0, b0, b1, a1, na, nb, nb, na, outPos, outNorm);
        } else {
          pushQuad(a0, b0, b1, a1, outPos, outNorm);
        }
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
    const profile = sampleCurve(view, base, cRel, cType, CURVE_SEGMENTS, diag);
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
    const c1 = sampleCurve(view, base, view.getUint32(p1, true), view.getUint32(p1 + 4, true), CURVE_SEGMENTS, diag);
    const c2 = sampleCurve(view, base, view.getUint32(p2, true), view.getUint32(p2 + 4, true), CURVE_SEGMENTS, diag);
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
        const cPts = sampleCurve(view, base, cRel, cType, 16, diag);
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
    const norms = [];
    const slope = cosH / sinH;
    for (let i = 0; i <= segs; i++) {
      const a = thetaStart + (thetaSweep * i) / segs;
      const ca = Math.cos(a), sa = Math.sin(a);
      const radial = [uDir[0] * ca + vDir[0] * sa, uDir[1] * ca + vDir[1] * sa, uDir[2] * ca + vDir[2] * sa];
      ring0.push(transformPoint(vecAdd(botCenter, vecScale(radial, rMin)), mat));
      ring1.push(transformPoint(vecAdd(topCenter, vecScale(radial, rMax)), mat));
      const localN = vecNorm(vecSub(radial, vecScale(axis, slope)));
      norms.push(vecNorm(transformDir(localN, mat)));
    }
    for (let i = 0; i < segs; i++) {
      if (rMax < 1e-7) {
        pushSmoothTri(ring0[i], ring0[i + 1], ring1[i], norms[i], norms[i + 1], norms[i], outPos, outNorm);
      } else if (rMin < 1e-7) {
        pushSmoothTri(ring0[i], ring1[i + 1], ring1[i], norms[i], norms[i + 1], norms[i], outPos, outNorm);
      } else {
        pushSmoothQuad(ring0[i], ring0[i + 1], ring1[i + 1], ring1[i], norms[i], norms[i + 1], norms[i + 1], norms[i], outPos, outNorm);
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
    const normRings = [];
    for (let i = 0; i <= majorSegs; i++) {
      const phi = phiStart + (phiSweep * i) / majorSegs;
      const cp = Math.cos(phi), sp = Math.sin(phi);
      const radial = [uDir[0] * cp + vDir[0] * sp, uDir[1] * cp + vDir[1] * sp, uDir[2] * cp + vDir[2] * sp];
      const ringCenter = vecAdd(center, vecScale(radial, majorR));
      const ring = [];
      const nRing = [];
      for (let j = 0; j <= TORUS_MINOR_SEGMENTS; j++) {
        const theta = (Math.PI * 2 * j) / TORUS_MINOR_SEGMENTS;
        const ct = Math.cos(theta), st = Math.sin(theta);
        const nLocal = [
          radial[0] * ct + normal[0] * st,
          radial[1] * ct + normal[1] * st,
          radial[2] * ct + normal[2] * st,
        ];
        const pt = [
          ringCenter[0] + nLocal[0] * minorR,
          ringCenter[1] + nLocal[1] * minorR,
          ringCenter[2] + nLocal[2] * minorR,
        ];
        ring.push(transformPoint(pt, mat));
        nRing.push(vecNorm(transformDir(nLocal, mat)));
      }
      rings.push(ring);
      normRings.push(nRing);
    }
    for (let i = 0; i < majorSegs; i++) {
      for (let j = 0; j < TORUS_MINOR_SEGMENTS; j++) {
        pushSmoothQuad(
          rings[i][j], rings[i + 1][j], rings[i + 1][j + 1], rings[i][j + 1],
          normRings[i][j], normRings[i + 1][j], normRings[i + 1][j + 1], normRings[i][j + 1],
          outPos, outNorm
        );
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
    const normRings = [];
    for (let i = 0; i <= latSegs; i++) {
      const phi = (Math.PI * i) / latSegs;
      const sp = Math.sin(phi), cp = Math.cos(phi);
      const ring = [];
      const nRing = [];
      for (let j = 0; j <= lonSegs; j++) {
        const theta = (Math.PI * 2 * j) / lonSegs;
        const nLocal = [sp * Math.cos(theta), sp * Math.sin(theta), cp];
        const pt = [
          center[0] + radius * nLocal[0],
          center[1] + radius * nLocal[1],
          center[2] + radius * nLocal[2],
        ];
        ring.push(transformPoint(pt, mat));
        nRing.push(vecNorm(transformDir(nLocal, mat)));
      }
      rings.push(ring);
      normRings.push(nRing);
    }
    for (let i = 0; i < latSegs; i++) {
      for (let j = 0; j < lonSegs; j++) {
        pushSmoothQuad(
          rings[i][j], rings[i + 1][j], rings[i + 1][j + 1], rings[i][j + 1],
          normRings[i][j], normRings[i + 1][j], normRings[i + 1][j + 1], normRings[i][j + 1],
          outPos, outNorm
        );
      }
    }
    return;
  }

  if (pType === 4) {
    const pts = sampleCurve(view, base, dp - base, 4, CURVE_SEGMENTS, diag);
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
    const pts = sampleCurve(view, base, dp - base, 15, CURVE_SEGMENTS, diag);
    if (pts.length >= 3) {
      triangulatePlanarPolygon(pts, outPos, outNorm, mat);
    }
    return;
  }

  if (pType === 16) {
    const pts = sampleCurve(view, base, dp - base, 16, CURVE_SEGMENTS, diag);
    for (let i = 0; i < pts.length - 1; i++) {
      const a = transformPoint(pts[i], mat);
      const b = transformPoint(pts[i + 1], mat);
      outLines.push(a[0], a[1], a[2], b[0], b[1], b[2]);
    }
    return;
  }

  if (pType === 24) {
    // B-Spline / NURBS Surface (used for curved/helical handrails, swept tubes, freeform surfaces):
    // +0x00 polesRel, +0x04 weightsRel, +0x08 uKnotsRel, +0x0c vKnotsRel
    // +0x18 numU, +0x1c numV, +0x20 numUKnots, +0x24 numVKnots
    if (dp + 0x48 > view.byteLength) return;
    const polesRel = view.getUint32(dp + 0x00, true);
    const weightsRel = view.getUint32(dp + 0x04, true);
    const uKnotsRel = view.getUint32(dp + 0x08, true);
    const vKnotsRel = view.getUint32(dp + 0x0c, true);
    const numU = view.getUint32(dp + 0x18, true);
    const numV = view.getUint32(dp + 0x1c, true);
    const numUKnots = view.getUint32(dp + 0x20, true);
    const numVKnots = view.getUint32(dp + 0x24, true);

    if (numU < 2 || numV < 2 || numU > 2000 || numV > 2000 || numU * numV > 100000) return;
    const degU = numUKnots - numU - 1;
    const degV = numVKnots - numV - 1;
    if (degU < 1 || degV < 1 || degU > 10 || degV > 10) return;

    const totalPoles = numU * numV;
    const refBase = polesRel < 0x100 && dp + polesRel + totalPoles * 24 <= view.byteLength ? dp : base;
    const polesPos = refBase + polesRel;
    const uKnotsPos = refBase + uKnotsRel;
    const vKnotsPos = refBase + vKnotsRel;
    if (
      polesPos + totalPoles * 24 > view.byteLength ||
      uKnotsPos + numUKnots * 8 > view.byteLength ||
      vKnotsPos + numVKnots * 8 > view.byteLength
    ) {
      return;
    }

    const poles = new Array(totalPoles);
    for (let i = 0; i < totalPoles; i++) {
      poles[i] = readVec3(view, polesPos + i * 24);
    }

    const uKnots = new Float64Array(numUKnots);
    for (let i = 0; i < numUKnots; i++) uKnots[i] = view.getFloat64(uKnotsPos + i * 8, true);
    const vKnots = new Float64Array(numVKnots);
    for (let i = 0; i < numVKnots; i++) vKnots[i] = view.getFloat64(vKnotsPos + i * 8, true);

    let weights = null;
    if (weightsRel !== 0) {
      const wPos = refBase + weightsRel;
      if (wPos + totalPoles * 8 <= view.byteLength) {
        weights = new Float64Array(totalPoles);
        for (let i = 0; i < totalPoles; i++) weights[i] = view.getFloat64(wPos + i * 8, true);
      }
    }

    // Fast path for bilinear control grid (degU === 1 && degV === 1 && non-rational)
    if (degU === 1 && degV === 1 && !weights) {
      const grid = [];
      for (let iv = 0; iv < numV; iv++) {
        const row = new Array(numU);
        for (let iu = 0; iu < numU; iu++) {
          row[iu] = transformPoint(poles[iv * numU + iu], mat);
        }
        grid.push(row);
      }
      for (let iv = 0; iv < numV - 1; iv++) {
        for (let iu = 0; iu < numU - 1; iu++) {
          pushQuad(grid[iv][iu], grid[iv][iu + 1], grid[iv + 1][iu + 1], grid[iv + 1][iu], outPos, outNorm);
        }
      }
      return;
    }

    const uMin = uKnots[degU], uMax = uKnots[numU];
    const vMin = vKnots[degV], vMax = vKnots[numV];
    if (!Number.isFinite(uMin) || !Number.isFinite(uMax) || uMax <= uMin) return;
    if (!Number.isFinite(vMin) || !Number.isFinite(vMax) || vMax <= vMin) return;

    const uSteps = degU === 1 ? Math.min(64, numU - 1) : Math.max(8, Math.min(48, Math.round(CURVE_SEGMENTS * 1.25)));
    const vSteps = degV === 1 ? Math.min(64, numV - 1) : Math.max(6, Math.min(32, Math.round(CURVE_SEGMENTS * 0.85)));

    const uBasisList = [];
    for (let iu = 0; iu <= uSteps; iu++) {
      const u = uMin + ((uMax - uMin) * iu) / uSteps;
      uBasisList.push(evalBSplineBasis(uKnots, numU, degU, u));
    }
    const vBasisList = [];
    for (let iv = 0; iv <= vSteps; iv++) {
      const v = vMin + ((vMax - vMin) * iv) / vSteps;
      vBasisList.push(evalBSplineBasis(vKnots, numV, degV, v));
    }

    const grid = [];
    for (let iv = 0; iv <= vSteps; iv++) {
      const vb = vBasisList[iv];
      const row = new Array(uSteps + 1);
      for (let iu = 0; iu <= uSteps; iu++) {
        const ub = uBasisList[iu];
        let x = 0, y = 0, z = 0, wSum = 0;
        for (let jv = 0; jv <= degV; jv++) {
          const pv = vb.span - degV + jv;
          const bv = vb.basis[jv];
          for (let ju = 0; ju <= degU; ju++) {
            const pu = ub.span - degU + ju;
            const idx = pv * numU + pu;
            const bw = weights ? bv * ub.basis[ju] * weights[idx] : bv * ub.basis[ju];
            const pt = poles[idx];
            x += bw * pt[0];
            y += bw * pt[1];
            z += bw * pt[2];
            if (weights) wSum += bw;
          }
        }
        const pt3 = weights && Math.abs(wSum) > 1e-12 ? [x / wSum, y / wSum, z / wSum] : [x, y, z];
        row[iu] = transformPoint(pt3, mat);
      }
      grid.push(row);
    }

    for (let iv = 0; iv < vSteps; iv++) {
      for (let iu = 0; iu < uSteps; iu++) {
        pushQuad(grid[iv][iu], grid[iv][iu + 1], grid[iv + 1][iu + 1], grid[iv + 1][iu], outPos, outNorm);
      }
    }
    return;
  }

  if (pType === 27) {
    const pts = sampleCurve(view, base, dp - base, 27, CURVE_SEGMENTS, diag);
    for (let i = 0; i < pts.length - 1; i++) {
      const a = transformPoint(pts[i], mat);
      const b = transformPoint(pts[i + 1], mat);
      outLines.push(a[0], a[1], a[2], b[0], b[1], b[2]);
    }
    return;
  }

  if (pType === 3) {
    const pts = sampleCurve(view, base, dp - base, 3, CURVE_SEGMENTS, diag);
    if (pts.length === 2) {
      const a = transformPoint(pts[0], mat);
      const b = transformPoint(pts[1], mat);
      outLines.push(a[0], a[1], a[2], b[0], b[1], b[2]);
    }
    return;
  }

  if (pType === 40) return; // Point marker (intentionally non-mesh)

  if (diag) {
    recordUnhandled(diag.unhandledPrimTypes, pType, view, dp, diag.currentObj);
  }
}

function parse230Block(view, base, blkPos, objEnd, outPos, outNorm, outLines, primStats, diag = null) {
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

      const beforeVerts = outPos.length + outLines.length;
      tessellatePrimitive(view, base, base + dataRel, pType, mat, outPos, outNorm, outLines, diag);
      if (diag && pType !== 40 && outPos.length + outLines.length === beforeVerts) {
        diag.silentDropPrims[pType] = (diag.silentDropPrims[pType] || 0) + 1;
      }
      pPos = nextPRel !== 0 ? base + nextPRel : 0;
    }

    gPos = nextGRel !== 0 ? base + nextGRel : 0;
  }
}

function createDiagnostics() {
  return {
    unhandledPrimTypes: {},
    unhandledCurveTypes: {},
    silentDropPrims: {},
    emptyObjects: [],
    bboxAnomalies: [],
    currentObj: null,
  };
}

function auditObjectGeometry(obj, diag) {
  if (obj.triangleCount === 0 && obj.lineCount === 0) {
    diag.emptyObjects.push({
      id: obj.id,
      uid: obj.uid,
      discipline: obj.discipline,
      geomType: obj.geomType,
      primStats: obj.primStats,
    });
    return;
  }
  if (!obj.bbox.every(Number.isFinite)) return;
  const pts = obj.positions.length > 0 ? obj.positions : obj.linePositions;
  if (pts.length === 0) return;

  let minX = Infinity, minY = Infinity, minZ = Infinity;
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  for (let i = 0; i < pts.length; i += 3) {
    const x = pts[i], y = pts[i + 1], z = pts[i + 2];
    if (x < minX) minX = x; if (x > maxX) maxX = x;
    if (y < minY) minY = y; if (y > maxY) maxY = y;
    if (z < minZ) minZ = z; if (z > maxZ) maxZ = z;
  }
  const b = obj.bbox;
  const err = Math.max(
    Math.abs(minX - b[0]), Math.abs(minY - b[1]), Math.abs(minZ - b[2]),
    Math.abs(maxX - b[3]), Math.abs(maxY - b[4]), Math.abs(maxZ - b[5])
  );
  if (err > 0.15) {
    diag.bboxAnomalies.push({
      id: obj.id,
      uid: obj.uid,
      discipline: obj.discipline,
      errM: Number(err.toFixed(3)),
      headerBBox: b.map((v) => Number(v.toFixed(2))),
      actualBBox: [minX, minY, minZ, maxX, maxY, maxZ].map((v) => Number(v.toFixed(2))),
      primStats: obj.primStats,
    });
  }
}

function finalizeDiagnostics(diag) {
  delete diag.currentObj;
  const unhandledPrimCount = Object.values(diag.unhandledPrimTypes).reduce((s, x) => s + x.count, 0);
  const unhandledCurveCount = Object.values(diag.unhandledCurveTypes).reduce((s, x) => s + x.count, 0);
  const silentDropCount = Object.values(diag.silentDropPrims).reduce((s, x) => s + x, 0);
  diag.summary = {
    unhandledPrimCount,
    unhandledCurveCount,
    silentDropCount,
    emptyObjectCount: diag.emptyObjects.length,
    bboxAnomalyCount: diag.bboxAnomalies.length,
    isClean:
      unhandledPrimCount === 0 &&
      unhandledCurveCount === 0 &&
      diag.emptyObjects.length === 0 &&
      diag.bboxAnomalies.length === 0,
  };
  return diag;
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
  configureAdaptiveLod(rawObjects.length, bytes.length);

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
  const diag = createDiagnostics();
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
    diag.currentObj = { id: i, uid, discipline: discName };

    if (geomType === 230) {
      parse230Block(view, base, p70, objEnd, outPos, outNorm, outLines, primStats, diag);
    } else if (geomType === 231) {
      if (p70 + 16 <= objEnd) {
        let blkRel = view.getUint32(p70, true);
        let guardB = 0;
        while (blkRel !== 0 && base + blkRel + 24 <= objEnd && guardB++ < 2000) {
          const blkPos = base + blkRel;
          parse230Block(view, base, blkPos, objEnd, outPos, outNorm, outLines, primStats, diag);
          blkRel = view.getUint32(blkPos + 8, true);
        }
      }
    } else {
      primStats[geomType] = 1;
      tessellatePrimitive(view, base, p70, geomType, null, outPos, outNorm, outLines, diag);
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

    const objRecord = {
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
    };
    auditObjectGeometry(objRecord, diag);
    objects.push(objRecord);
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
    diagnostics: finalizeDiagnostics(diag),
  };
}

function clamp01(v) {
  return Math.max(0, Math.min(1, v));
}


/**
 * Asynchronous chunked parser for large .vue files with real-time progress callbacks.
 * Keeps the browser UI responsive while parsing tens of thousands of objects.
 */
export async function parseVueFileAsync(buffer, onProgress = null, options = {}) {
  const packedBatches = options.packedBatches !== false;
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
  configureAdaptiveLod(rawObjects.length, bytes.length);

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
  const meshBatchBuilders = packedBatches ? new Map() : null;
  const lineBatchBuilders = packedBatches ? new Map() : null;
  const diag = createDiagnostics();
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
    diag.currentObj = { id: i, uid, discipline: discName };

    if (geomType === 230) {
      parse230Block(view, base, p70, objEnd, outPos, outNorm, outLines, primStats, diag);
    } else if (geomType === 231) {
      if (p70 + 16 <= objEnd) {
        let blkRel = view.getUint32(p70, true);
        let guardB = 0;
        while (blkRel !== 0 && base + blkRel + 24 <= objEnd && guardB++ < 2000) {
          const blkPos = base + blkRel;
          parse230Block(view, base, blkPos, objEnd, outPos, outNorm, outLines, primStats, diag);
          blkRel = view.getUint32(blkPos + 8, true);
        }
      }
    } else {
      primStats[geomType] = 1;
      tessellatePrimitive(view, base, p70, geomType, null, outPos, outNorm, outLines, diag);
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

    if (packedBatches) {
      let batchKey = null;
      let floatStart = 0;
      let floatLen = 0;

      if (outPos.length > 0) {
        batchKey = `${discIndex}_${material.offset}`;
        let b = meshBatchBuilders.get(batchKey);
        if (!b) {
          b = {
            key: batchKey,
            discipline: discName,
            materialInfo: material,
            pos: new GrowableTypedBuffer(Float32Array, 131072),
            norm: new GrowableTypedBuffer(Int8Array, 131072),
            faceIds: new GrowableTypedBuffer(Int32Array, 32768),
          };
          meshBatchBuilders.set(batchKey, b);
        }
        floatStart = b.pos.length;
        floatLen = outPos.length;
        b.pos.pushArray(outPos);
        b.norm.pushQuantizedNormals(outNorm);
        b.faceIds.pushFill(i, triCount);
      }

      if (outLines.length > 0) {
        let lb = lineBatchBuilders.get(discName);
        if (!lb) {
          lb = {
            discipline: discName,
            color: material.diffuse,
            pos: new GrowableTypedBuffer(Float32Array, 16384),
          };
          lineBatchBuilders.set(discName, lb);
        }
        lb.pos.pushArray(outLines);
      }

      const objRecord = {
        id: i,
        uid,
        discipline: discName,
        disciplineIndex: discIndex,
        geomType,
        bbox,
        material,
        batchKey,
        floatStart,
        floatLen,
        triangleCount: triCount,
        lineCount,
        primStats,
      };
      auditObjectGeometry({ ...objRecord, positions: outPos, linePositions: outLines }, diag);
      objects.push(objRecord);
    } else {
      const objRecord = {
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
      };
      auditObjectGeometry(objRecord, diag);
      objects.push(objRecord);
    }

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

  let packedMeshBatches = null;
  let packedLineBatches = null;
  if (packedBatches) {
    packedMeshBatches = [];
    for (const b of meshBatchBuilders.values()) {
      packedMeshBatches.push({
        key: b.key,
        discipline: b.discipline,
        materialInfo: b.materialInfo,
        positions: b.pos.finish(),
        normals: b.norm.finish(),
        faceObjectIds: b.faceIds.finish(),
      });
    }
    meshBatchBuilders.clear();

    packedLineBatches = [];
    for (const lb of lineBatchBuilders.values()) {
      packedLineBatches.push({
        discipline: lb.discipline,
        color: lb.color,
        positions: lb.pos.finish(),
      });
    }
    lineBatchBuilders.clear();
  }

  return {
    header: { magic, sourceApp, version, fileSize },
    disciplines,
    materials: Array.from(materialsMap.values()),
    objects,
    packedMeshBatches,
    packedLineBatches,
    bbox: globalBBox,
    stats: {
      objectCount: objects.length,
      materialCount: materialsMap.size,
      totalTriangles,
      totalLineSegments,
      primitiveTotals,
      lodSegments: CURVE_SEGMENTS,
    },
    diagnostics: finalizeDiagnostics(diag),
  };
}
