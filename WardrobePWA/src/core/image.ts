/**
 * 浏览器端图像处理：抠图去背 + 颜色提取。
 *
 * 全部在本地完成，照片不上传任何服务器。
 *
 * 抠图分两级：
 * 1. **边缘 Flood Fill**（默认，无需下载模型，秒级完成）
 *    从图片四边向内扩散，把与背景色相连的像素设为透明。
 *    对"平铺在白纸/木桌上拍"的衣物照片效果很好。
 * 2. **纯色背景抠图**（兜底）
 *    采样四角颜色，按色差阈值整体抠除。
 *
 * 之所以不用深度学习抠图模型：那个要下载几 MB 的模型文件，
 * 首次打开会卡住，而手机拍照的衣物照片背景通常本来就比较干净。
 */

export interface CutoutResult {
  /** 带透明通道的 PNG data URL */
  dataUrl: string;
  /** 抠图耗时（毫秒） */
  elapsed: number;
  /** 实际被抠除的像素比例，用于判断抠图是否成功 */
  removedRatio: number;
}

/** 把 File 读成 ImageBitmap。 */
export async function loadImage(file: Blob): Promise<ImageBitmap> {
  if ('createImageBitmap' in window) {
    return await createImageBitmap(file);
  }
  // Safari 兜底
  return await new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img as unknown as ImageBitmap);
    };
    img.onerror = (e) => {
      URL.revokeObjectURL(url);
      reject(e);
    };
    img.src = url;
  });
}

/** ImageBitmap → ImageData。 */
export function toImageDataLocal(bitmap: ImageBitmap): ImageData {
  const canvas = document.createElement('canvas');
  canvas.width = bitmap.width;
  canvas.height = bitmap.height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(bitmap, 0, 0);
  return ctx.getImageData(0, 0, canvas.width, canvas.height);
}

function imageDataToDataUrl(data: ImageData): string {
  const canvas = document.createElement('canvas');
  canvas.width = data.width;
  canvas.height = data.height;
  const ctx = canvas.getContext('2d')!;
  ctx.putImageData(data, 0, 0);
  return canvas.toDataURL('image/png');
}

/**
 * 边缘 Flood Fill 抠图。
 *
 * 从四条边界向内扩散，标记所有与边界像素"颜色相近"的连通区域。
 * 只有与边界连通的背景才会被抠掉，衣服内部的同色区域会保留。
 */
export function floodFillCutout(imageData: ImageData, tolerance = 38): CutoutResult {
  const start = performance.now();
  const { width, height, data } = imageData;
  const total = width * height;

  // 采样边界像素的平均色作为背景基准
  const borderSamples: number[][] = [];
  const sampleStep = Math.max(1, Math.floor(Math.min(width, height) / 40));
  for (let x = 0; x < width; x += sampleStep) {
    borderSamples.push(pixelAt(data, x, 0, width));
    borderSamples.push(pixelAt(data, x, height - 1, width));
  }
  for (let y = 0; y < height; y += sampleStep) {
    borderSamples.push(pixelAt(data, 0, y, width));
    borderSamples.push(pixelAt(data, width - 1, y, width));
  }
  const bg = averageColor(borderSamples);

  // BFS 泛洪
  const visited = new Uint8Array(total);
  const queue = new Int32Array(total);
  let head = 0;
  let tail = 0;

  const push = (x: number, y: number) => {
    if (x < 0 || y < 0 || x >= width || y >= height) return;
    const idx = y * width + x;
    if (visited[idx]) return;
    visited[idx] = 1;
    queue[tail++] = idx;
  };

  // 从四条边入队
  for (let x = 0; x < width; x++) {
    push(x, 0);
    push(x, height - 1);
  }
  for (let y = 0; y < height; y++) {
    push(0, y);
    push(width - 1, y);
  }

  const toleranceSq = tolerance * tolerance * 3;
  let removed = 0;

  while (head < tail) {
    const idx = queue[head++];
    const x = idx % width;
    const y = (idx / width) | 0;
    const p = idx * 4;

    const dr = data[p] - bg[0];
    const dg = data[p + 1] - bg[1];
    const db = data[p + 2] - bg[2];
    const distSq = dr * dr + dg * dg + db * db;

    if (distSq > toleranceSq) continue;

    // 标记为透明
    data[p + 3] = 0;
    removed++;

    // 四邻域扩散
    push(x + 1, y);
    push(x - 1, y);
    push(x, y + 1);
    push(x, y - 1);
  }

  return {
    dataUrl: imageDataToDataUrl(imageData),
    elapsed: performance.now() - start,
    removedRatio: removed / total,
  };
}

/**
 * 纯色背景抠图（兜底方案）。
 * 采样四角中位色，把所有相近像素设为透明。
 */
export function solidColorCutout(imageData: ImageData, threshold = 42): CutoutResult {
  const start = performance.now();
  const { width, height, data } = imageData;
  const total = width * height;

  const samples: number[][] = [];
  const inset = Math.max(2, Math.floor(Math.min(width, height) * 0.02));
  const corners: Array<[number, number]> = [
    [inset, inset], [width - 1 - inset, inset],
    [inset, height - 1 - inset], [width - 1 - inset, height - 1 - inset],
    [width >> 1, inset], [width >> 1, height - 1 - inset],
    [inset, height >> 1], [width - 1 - inset, height >> 1],
  ];
  for (const [x, y] of corners) samples.push(pixelAt(data, x, y, width));
  const bg = medianColor(samples);

  const thresholdSq = threshold * threshold * 3;
  const softSq = (threshold + 24) * (threshold + 24) * 3;
  let removed = 0;

  for (let idx = 0; idx < total; idx++) {
    const p = idx * 4;
    const dr = data[p] - bg[0];
    const dg = data[p + 1] - bg[1];
    const db = data[p + 2] - bg[2];
    const distSq = dr * dr + dg * dg + db * db;
    if (distSq < thresholdSq) {
      data[p + 3] = 0;
      removed++;
    } else if (distSq < softSq) {
      const ratio = (distSq - thresholdSq) / (softSq - thresholdSq);
      data[p + 3] = Math.min(data[p + 3], Math.round(ratio * 255));
    }
  }

  return {
    dataUrl: imageDataToDataUrl(imageData),
    elapsed: performance.now() - start,
    removedRatio: removed / total,
  };
}

/**
 * 组合抠图：先试边缘泛洪，如果效果不好（去除比例过小或过大），
 * 再试纯色背景。两个都失败时返回原图。
 */
export function cutout(imageData: ImageData): CutoutResult {
  const flood = floodFillCutout(new ImageData(
    new Uint8ClampedArray(imageData.data), imageData.width, imageData.height,
  ));
  // 去除比例在 5%–85% 之间算合理
  if (flood.removedRatio > 0.05 && flood.removedRatio < 0.85) {
    return flood;
  }
  const solid = solidColorCutout(new ImageData(
    new Uint8ClampedArray(imageData.data), imageData.width, imageData.height,
  ));
  if (solid.removedRatio > 0.03 && solid.removedRatio < 0.9) {
    return solid;
  }
  return flood;
}

/**
 * 提取图片主色。
 *
 * 只统计"非背景"的像素（排除与四边背景色接近的部分），
 * 否则整张图会算成背景色。
 */
export function extractMainColor(imageData: ImageData): {
  name: string; red: number; green: number; blue: number;
} {
  const { width, height, data } = imageData;
  const total = width * height;

  const samples: number[][] = [];
  const inset = Math.max(2, Math.floor(Math.min(width, height) * 0.02));
  for (const [x, y] of [
    [inset, inset], [width - 1 - inset, inset],
    [inset, height - 1 - inset], [width - 1 - inset, height - 1 - inset],
  ] as Array<[number, number]>) {
    samples.push(pixelAt(data, x, y, width));
  }
  const bg = averageColor(samples);

  // 累加颜色直方图，用 4bit 量化降低噪声
  const bins = new Map<number, { count: number; r: number; g: number; b: number }>();
  for (let idx = 0; idx < total; idx += 4) {
    const p = idx * 4;
    if (data[p + 3] < 128) continue;
    const dr = data[p] - bg[0];
    const dg = data[p + 1] - bg[1];
    const db = data[p + 2] - bg[2];
    if (dr * dr + dg * dg + db * db < 60 * 60 * 3) continue; // 跳过背景色

    const key = ((data[p] >> 4) << 8) | ((data[p + 1] >> 4) << 4) | (data[p + 2] >> 4);
    const bin = bins.get(key) ?? { count: 0, r: 0, g: 0, b: 0 };
    bin.count++;
    bin.r += data[p];
    bin.g += data[p + 1];
    bin.b += data[p + 2];
    bins.set(key, bin);
  }

  if (bins.size === 0) {
    // 全是背景色，退回用整体平均
    return { name: '灰', red: 0.55, green: 0.55, blue: 0.56 };
  }

  let best = { count: 0, r: 0, g: 0, b: 0 };
  for (const bin of bins.values()) {
    if (bin.count > best.count) best = bin;
  }
  const red = best.r / best.count / 255;
  const green = best.g / best.count / 255;
  const blue = best.b / best.count / 255;
  return { name: '', red, green, blue };
}

/** 检测图片的图案特征（纯色 / 条纹 / 格纹 / 印花）。 */
export function detectPattern(imageData: ImageData): 'solid' | 'stripe' | 'check' | 'graphic' {
  const { width, height, data } = imageData;
  // 采样中心区域（避开背景）
  const x0 = Math.floor(width * 0.25);
  const x1 = Math.floor(width * 0.75);
  const y0 = Math.floor(height * 0.25);
  const y1 = Math.floor(height * 0.75);
  const regionW = x1 - x0;
  const regionH = y1 - y0;
  if (regionW < 8 || regionH < 8) return 'solid';

  // 计算亮度剖面的周期性
  const rowLums: number[] = [];
  for (let y = y0; y < y1; y++) {
    let sum = 0;
    for (let x = x0; x < x1; x++) {
      const p = (y * width + x) * 4;
      sum += 0.299 * data[p] + 0.587 * data[p + 1] + 0.114 * data[p + 2];
    }
    rowLums.push(sum / regionW);
  }
  const colLums: number[] = [];
  for (let x = x0; x < x1; x++) {
    let sum = 0;
    for (let y = y0; y < y1; y++) {
      const p = (y * width + x) * 4;
      sum += 0.299 * data[p] + 0.587 * data[p + 1] + 0.114 * data[p + 2];
    }
    colLums.push(sum / regionH);
  }

  const rowVar = variance(rowLums);
  const colVar = variance(colLums);

  // 水平和垂直方向都有明显周期 → 格纹
  if (rowVar > 120 && colVar > 120) return 'check';
  // 单一方向明显 → 条纹
  if (rowVar > 120 || colVar > 120) return 'stripe';
  // 整体方差大 → 印花
  const overall = variance([...rowLums, ...colLums]);
  if (overall > 900) return 'graphic';
  return 'solid';
}

/** 估算保暖度：依据覆盖面积、颜色深浅与图案复杂度。 */
export function estimateWarmth(imageData: ImageData, cutoutData?: ImageData): number {
  const src = cutoutData ?? imageData;
  const { width, height, data } = src;
  const total = width * height;

  let opaque = 0;
  let lumSum = 0;
  for (let idx = 0; idx < total; idx++) {
    const p = idx * 4;
    if (data[p + 3] < 128) continue;
    opaque++;
    lumSum += 0.299 * data[p] + 0.587 * data[p + 1] + 0.114 * data[p + 2];
  }
  if (opaque === 0) return 2;

  const coverage = opaque / total;
  const avgLum = lumSum / opaque;

  // 覆盖面积越大越厚（外套覆盖率高，T恤低）
  let warmth = 1;
  if (coverage > 0.55) warmth = 4;
  else if (coverage > 0.4) warmth = 3;
  else if (coverage > 0.25) warmth = 2;

  // 颜色深 → 厚（深色外套多）
  if (avgLum < 60) warmth += 1;
  else if (avgLum > 200) warmth -= 1;

  return Math.max(1, Math.min(5, warmth));
}

/** 估算正式度：依据图案复杂度与结构规整度。 */
export function estimateFormality(imageData: ImageData, pattern: string): number {
  let formality = 3;
  if (pattern === 'solid') formality = 3;
  else if (pattern === 'stripe') formality = 3;
  else if (pattern === 'check') formality = 3;
  else if (pattern === 'graphic') formality = 2;

  const { width, height, data } = imageData;
  // 越规整（低边缘密度）越正式
  let edges = 0;
  const step = Math.max(1, Math.floor(Math.min(width, height) / 60));
  for (let y = step; y < height - step; y += step) {
    for (let x = step; x < width - step; x += step) {
      const p = (y * width + x) * 4;
      const p2 = (y * width + x + 1) * 4;
      if (Math.abs(data[p] - data[p2]) > 42) edges++;
    }
  }
  const edgeDensity = edges / ((width / step) * (height / step));
  if (edgeDensity > 0.25) formality -= 1;
  if (edgeDensity < 0.08) formality += 1;

  return Math.max(1, Math.min(5, formality));
}

// ---------------------------------------------------------------------------
// 内部工具
// ---------------------------------------------------------------------------

function pixelAt(data: Uint8ClampedArray, x: number, y: number, width: number): number[] {
  const p = (y * width + x) * 4;
  return [data[p], data[p + 1], data[p + 2]];
}

function averageColor(samples: number[][]): number[] {
  const n = samples.length || 1;
  return [
    samples.reduce((s, c) => s + c[0], 0) / n,
    samples.reduce((s, c) => s + c[1], 0) / n,
    samples.reduce((s, c) => s + c[2], 0) / n,
  ];
}

function medianColor(samples: number[][]): number[] {
  const med = (idx: number) => {
    const vals = samples.map((c) => c[idx]).sort((a, b) => a - b);
    return vals[Math.floor(vals.length / 2)];
  };
  return [med(0), med(1), med(2)];
}

function variance(values: number[]): number {
  if (values.length < 2) return 0;
  const mean = values.reduce((s, v) => s + v, 0) / values.length;
  return values.reduce((s, v) => s + (v - mean) ** 2, 0) / values.length;
}
