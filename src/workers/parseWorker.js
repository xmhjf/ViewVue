/**
 * Background Web Worker for SmartPlant .vue Binary Parsing.
 *
 * Accepts a lightweight File handle (preferred for 200MB-600MB models so the
 * main thread never allocates the raw file ArrayBuffer) or an ArrayBuffer.
 * Builds compressed pre-batched geometry (Float32 positions + Int8 normalized normals)
 * directly in the Worker, releases the raw file buffer before returning, and
 * transfers only the contiguous batch buffers via Transferables (zero-copy).
 */
import { parseVueFileAsync } from '../parser/vueParser.js';

self.onmessage = async (e) => {
  const { id, file, buffer: incomingBuffer } = e.data;
  try {
    let buffer = incomingBuffer;
    if (!buffer && file) {
      self.postMessage({
        id,
        type: 'stage',
        stage: 'reading',
        detail: `后台线程读取文件 (${(file.size / (1024 * 1024)).toFixed(1)} MB)...`,
      });
      buffer = await file.arrayBuffer();
    }

    const vueData = await parseVueFileAsync(
      buffer,
      (prog) => {
        self.postMessage({ id, type: 'progress', progress: prog });
      },
      { packedBatches: true }
    );

    // Explicitly release raw file buffer reference so GC can reclaim 200-500MB immediately
    buffer = null;

    const transferables = [];
    if (vueData.packedMeshBatches) {
      for (const b of vueData.packedMeshBatches) {
        if (b.positions?.buffer) transferables.push(b.positions.buffer);
        if (b.normals?.buffer) transferables.push(b.normals.buffer);
        if (b.faceObjectIds?.buffer) transferables.push(b.faceObjectIds.buffer);
      }
    }
    if (vueData.packedLineBatches) {
      for (const lb of vueData.packedLineBatches) {
        if (lb.positions?.buffer) transferables.push(lb.positions.buffer);
      }
    }
    // Backwards-compatible fallback if non-packed objects exist
    if (!vueData.packedMeshBatches && vueData.objects) {
      for (const obj of vueData.objects) {
        if (obj.positions?.buffer) transferables.push(obj.positions.buffer);
        if (obj.normals?.buffer) transferables.push(obj.normals.buffer);
        if (obj.linePositions?.buffer) transferables.push(obj.linePositions.buffer);
      }
    }

    self.postMessage({ id, type: 'done', vueData }, transferables);
  } catch (err) {
    self.postMessage({ id, type: 'error', message: err?.message || String(err) });
  }
};
