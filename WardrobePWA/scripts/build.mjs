/**
 * 构建脚本：TypeScript 编译产物 → esbuild 打包 → dist/。
 *
 * 产物是纯静态文件，可以直接扔到任何静态托管上。
 */

import { writeFile, mkdir, cp, rm, readdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, '..');
const PUBLIC_DIR = join(ROOT, 'public');
const TSC_OUT = join(ROOT, '.tsc-out');
const DIST = join(ROOT, 'dist');

async function bundle() {
  const entry = join(TSC_OUT, 'main.js');
  if (!existsSync(entry)) {
    throw new Error('找不到编译产物，请先运行 npx tsc -p tsconfig.json');
  }
  const { build } = await import('esbuild');
  await build({
    entryPoints: [entry],
    bundle: true,
    format: 'esm',
    target: 'es2020',
    minify: true,
    outfile: join(DIST, 'main.js'),
    sourcemap: false,
    logLevel: 'warning',
  });
  console.log('✓ main.js 已打包');
}

async function copyStatic() {
  for (const file of ['index.html', 'styles.css', 'sw.js', 'manifest.webmanifest']) {
    await cp(join(PUBLIC_DIR, file), join(DIST, file));
  }
  const iconsSrc = join(PUBLIC_DIR, 'icons');
  if (existsSync(iconsSrc)) {
    await cp(iconsSrc, join(DIST, 'icons'), { recursive: true });
  }
  // GitHub Pages 需要 .nojekyll 才不会用 Jekyll 处理（会忽略下划线开头的目录）
  await writeFile(join(DIST, '.nojekyll'), '');
  console.log('✓ 静态资源已复制');
}

// PNG 需要的 CRC32
const crcTable = (() => {
  const table = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    }
    table[n] = c;
  }
  return table;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

async function generatePngIcons() {
  const { deflateSync } = await import('node:zlib');

  const makePng = (size) => {
    const raw = Buffer.alloc(size * (size * 4 + 1));
    const bg = [0x17, 0x16, 0x1a];
    const fg = [0xc2, 0x70, 0x3d];
    for (let y = 0; y < size; y++) {
      const rowStart = y * (size * 4 + 1);
      raw[rowStart] = 0;
      for (let x = 0; x < size; x++) {
        const p = rowStart + 1 + x * 4;
        const cx = x - size / 2;
        const cy = y - size / 2;
        const inBody = Math.abs(cx) < size * 0.24 && cy > -size * 0.26 && cy < size * 0.3;
        const inShoulder = Math.abs(cx) < size * 0.33 && cy > -size * 0.32
          && cy < -size * 0.16;
        const inHook = Math.abs(cx) < size * 0.055 && cy < -size * 0.28 && cy > -size * 0.4;
        const color = (inBody || inShoulder || inHook) ? fg : bg;
        raw[p] = color[0];
        raw[p + 1] = color[1];
        raw[p + 2] = color[2];
        raw[p + 3] = 255;
      }
    }

    const chunk = (type, data) => {
      const len = Buffer.alloc(4);
      len.writeUInt32BE(data.length);
      const typeBuf = Buffer.from(type, 'ascii');
      const crcBuf = Buffer.alloc(4);
      crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])) >>> 0);
      return Buffer.concat([len, typeBuf, data, crcBuf]);
    };

    const ihdr = Buffer.alloc(13);
    ihdr.writeUInt32BE(size, 0);
    ihdr.writeUInt32BE(size, 4);
    ihdr[8] = 8;
    ihdr[9] = 6;

    return Buffer.concat([
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      chunk('IHDR', ihdr),
      chunk('IDAT', deflateSync(raw)),
      chunk('IEND', Buffer.alloc(0)),
    ]);
  };

  for (const size of [180, 192, 512]) {
    await writeFile(join(DIST, 'icons', `icon-${size}.png`), makePng(size));
  }
  console.log('✓ PNG 图标已生成');
}

async function main() {
  if (existsSync(DIST)) {
    await rm(DIST, { recursive: true, force: true });
  }
  await mkdir(join(DIST, 'icons'), { recursive: true });

  await bundle();
  await copyStatic();
  await generatePngIcons();

  const files = await readdir(DIST, { recursive: true });
  console.log(`\n✓ 构建完成，dist/ 共 ${files.length} 个文件`);
}

await main();
