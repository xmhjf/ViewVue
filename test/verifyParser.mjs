import fs from 'node:fs';
import path from 'node:path';
import { parseVueFile } from '../src/parser/vueParser.js';
import { parseSmartPlantXml } from '../src/parser/xmlParser.js';

const vuePath = process.argv[2] || path.resolve('../user_uploaded_files/ttl=63d/user_uploaded/U01.vue');
const xmlPath = process.argv[3] || path.resolve('../user_uploaded_files/ttl=63d/user_uploaded/U01.xml');

console.log(`Reading VUE: ${vuePath}`);
const vueBuf = fs.readFileSync(vuePath);
const ab = vueBuf.buffer.slice(vueBuf.byteOffset, vueBuf.byteOffset + vueBuf.byteLength);

const t0 = performance.now();
const vueData = parseVueFile(ab);
const t1 = performance.now();

console.log(`\n=== VUE Parse Result (${(t1 - t0).toFixed(1)} ms) ===`);
console.log('Header:', vueData.header);
console.log('Disciplines:', vueData.disciplines);
console.log('Global BBox:', vueData.bbox.map((v) => Number(v.toFixed(4))));
console.log('Stats:', vueData.stats);

let emptyGeom = 0;
let nanVerts = 0;
let outOfBBox = 0;

for (const obj of vueData.objects) {
  if (obj.triangleCount === 0 && obj.lineCount === 0) {
    emptyGeom++;
  }
  const bb = obj.bbox;
  const eps = 0.5;
  for (let i = 0; i < obj.positions.length; i += 3) {
    const x = obj.positions[i], y = obj.positions[i + 1], z = obj.positions[i + 2];
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) {
      nanVerts++;
    } else if (
      x < bb[0] - eps || x > bb[3] + eps ||
      y < bb[1] - eps || y > bb[4] + eps ||
      z < bb[2] - eps || z > bb[5] + eps
    ) {
      outOfBBox++;
    }
  }
}

console.log(`Validation -> emptyGeom=${emptyGeom}, nanVerts=${nanVerts}, outOfBBoxVerts=${outOfBBox}`);

if (fs.existsSync(xmlPath)) {
  console.log(`\nReading XML: ${xmlPath}`);
  const xmlText = fs.readFileSync(xmlPath, 'utf-8');
  const x0 = performance.now();
  const xmlData = parseSmartPlantXml(xmlText);
  const x1 = performance.now();
  console.log(`=== XML Parse Result (${(x1 - x0).toFixed(1)} ms) ===`);
  console.log('Meta:', xmlData.meta);
  console.log('Stats:', xmlData.stats);

  let matched = 0;
  for (const obj of vueData.objects) {
    if (xmlData.objectsByNormalizedUid.has(obj.uid) || xmlData.objectsByNormalizedUid.has(obj.uid.toLowerCase())) {
      matched++;
    }
  }
  console.log(`VUE <-> XML UID matched: ${matched}/${vueData.objects.length}`);
}

if (nanVerts > 0 || vueData.stats.totalTriangles === 0) {
  process.exit(1);
}
