/**
 * Background Web Worker for SmartPlant .vue Binary Parsing.
 * Parses huge .vue files completely off the main thread and transfers
 * Float32Array geometry buffers back via Transferables (zero-copy).
 */
import { parseVueFileAsync } from '../parser/vueParser.js';

self.onmessage = async (e) => {
  const { id, buffer } = e.data;
  try {
    const vueData = await parseVueFileAsync(buffer, (prog) => {
      self.postMessage({ id, type: 'progress', progress: prog });
    });

    const transferables = [];
    for (const obj of vueData.objects) {
      if (obj.positions?.buffer) transferables.push(obj.positions.buffer);
      if (obj.normals?.buffer) transferables.push(obj.normals.buffer);
      if (obj.linePositions?.buffer) transferables.push(obj.linePositions.buffer);
    }

    self.postMessage({ id, type: 'done', vueData }, transferables);
  } catch (err) {
    self.postMessage({ id, type: 'error', message: err?.message || String(err) });
  }
};
