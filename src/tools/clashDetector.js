export function runClashDetection(vueData, options) {
  const {
    disciplineA,
    disciplineB,
    mode = 'hard',
    toleranceMm = 10,
    maxResults = 300,
    getDisplayName = (o) => o.uid || `Object #${o.id}`,
  } = options;

  if (!vueData || !vueData.objects) return [];

  const objsA = vueData.objects.filter(
    (o) => (disciplineA === '__ALL__' || o.discipline === disciplineA) && o.triangleCount > 0
  );
  const objsB = vueData.objects.filter(
    (o) => (disciplineB === '__ALL__' || o.discipline === disciplineB) && o.triangleCount > 0
  );

  const tolM = toleranceMm / 1000;
  const sameSet = disciplineA === disciplineB;
  const clashes = [];
  let clashId = 1;

  for (let i = 0; i < objsA.length; i++) {
    const a = objsA[i];
    const ba = a.bbox;
    if (!ba.every(Number.isFinite)) continue;

    const jStart = sameSet ? i + 1 : 0;
    for (let j = jStart; j < objsB.length; j++) {
      const b = objsB[j];
      if (a.id === b.id) continue;
      const bb = b.bbox;
      if (!bb.every(Number.isFinite)) continue;

      if (mode === 'hard') {
        const ox = Math.min(ba[3], bb[3]) - Math.max(ba[0], bb[0]);
        if (ox <= tolM) continue;
        const oy = Math.min(ba[4], bb[4]) - Math.max(ba[1], bb[1]);
        if (oy <= tolM) continue;
        const oz = Math.min(ba[5], bb[5]) - Math.max(ba[2], bb[2]);
        if (oz <= tolM) continue;

        const overlap = Math.min(ox, oy, oz);
        const cx = (Math.max(ba[0], bb[0]) + Math.min(ba[3], bb[3])) * 0.5;
        const cy = (Math.max(ba[1], bb[1]) + Math.min(ba[4], bb[4])) * 0.5;
        const cz = (Math.max(ba[2], bb[2]) + Math.min(ba[5], bb[5])) * 0.5;

        clashes.push({
          id: clashId++,
          objAId: a.id,
          objBId: b.id,
          nameA: getDisplayName(a),
          nameB: getDisplayName(b),
          discA: a.discipline,
          discB: b.discipline,
          type: '硬碰撞',
          valueMm: Number((overlap * 1000).toFixed(1)),
          center: [cx, cy, cz],
          status: '新建',
        });
      } else {
        const gx = Math.max(0, Math.max(ba[0] - bb[3], bb[0] - ba[3]));
        const gy = Math.max(0, Math.max(ba[1] - bb[4], bb[1] - ba[4]));
        const gz = Math.max(0, Math.max(ba[2] - bb[5], bb[2] - ba[5]));
        const gap = Math.hypot(gx, gy, gz);
        if (gap > tolM) continue;

        const cx = ((ba[0] + ba[3]) + (bb[0] + bb[3])) * 0.25;
        const cy = ((ba[1] + ba[4]) + (bb[1] + bb[4])) * 0.25;
        const cz = ((ba[2] + ba[5]) + (bb[2] + bb[5])) * 0.25;

        clashes.push({
          id: clashId++,
          objAId: a.id,
          objBId: b.id,
          nameA: getDisplayName(a),
          nameB: getDisplayName(b),
          discA: a.discipline,
          discB: b.discipline,
          type: gap === 0 ? '硬碰撞' : '净距不足',
          valueMm: Number((gap * 1000).toFixed(1)),
          center: [cx, cy, cz],
          status: '新建',
        });
      }

      if (clashes.length >= maxResults) return clashes;
    }
  }

  if (mode === 'hard') clashes.sort((x, y) => y.valueMm - x.valueMm);
  else clashes.sort((x, y) => x.valueMm - y.valueMm);
  return clashes;
}

export function exportClashesToCsv(clashes) {
  const header = ['ClashID', 'Type', 'Status', 'Value_mm', 'ItemA', 'DisciplineA', 'ItemB', 'DisciplineB', 'X_m', 'Y_m', 'Z_m'];
  const rows = clashes.map((c) => [
    `Clash-${c.id}`,
    c.type,
    c.status,
    c.valueMm,
    `"${String(c.nameA).replace(/"/g, '""')}"`,
    c.discA,
    `"${String(c.nameB).replace(/"/g, '""')}"`,
    c.discB,
    c.center[0].toFixed(3),
    c.center[1].toFixed(3),
    c.center[2].toFixed(3),
  ]);
  return '\uFEFF' + [header.join(','), ...rows.map((r) => r.join(','))].join('\n');
}
