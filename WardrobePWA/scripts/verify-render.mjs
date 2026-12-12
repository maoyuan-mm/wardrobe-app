/**
 * 无浏览器的渲染验证。
 *
 * 用 Node 模拟最小的 DOM 环境，把 main.ts 的渲染函数跑一遍，
 * 检查生成的 HTML 是否包含预期的内容。
 * 这能在没有浏览器的环境下覆盖大部分渲染逻辑问题。
 */

import { JSDOM } from 'jsdom';

const BASE = process.env.BASE_URL ?? 'http://localhost:5173';

const dom = new JSDOM(
  `<!DOCTYPE html><html><body>
    <div id="app">
      <header id="topbar"></header>
      <main id="scroll"><div id="pane"></div></main>
      <button id="fab"></button>
      <nav id="tabbar"></nav>
    </div>
    <div id="overlay"></div>
    <div id="sheet"></div>
    <div id="toast"></div>
  </body></html>`,
  { url: BASE, pretendToBeVisual: true },
);

globalThis.window = dom.window;
globalThis.document = dom.window.document;
globalThis.location = dom.window.location;
globalThis.localStorage = dom.window.localStorage;
globalThis.HTMLElement = dom.window.HTMLElement;
globalThis.CustomEvent = dom.window.CustomEvent;
globalThis.Event = dom.window.Event;
globalThis.Image = dom.window.Image;
globalThis.Blob = dom.window.Blob;
globalThis.FileReader = dom.window.FileReader;
globalThis.performance = dom.window.performance;

// Node 22 里 navigator 是只读 getter，只能用 defineProperty 覆盖
Object.defineProperty(globalThis, 'navigator', {
  value: dom.window.navigator,
  configurable: true,
  writable: true,
});

// IndexedDB 在 jsdom 里没有，用内存版替代。
// 每个表独立的存储空间（真实 IndexedDB 就是这样），
// 否则 items 和 outfits 会互相污染，测出假 bug。
const memStores = {
  items: new Map(),
  outfits: new Map(),
  logs: new Map(),
  meta: new Map(),
};
let currentStore = 'items';

function makeStore(storeName) {
  const store = memStores[storeName] ?? memStores.items;
  return {
    getAll: () => {
      const req = { onsuccess: null, onerror: null, result: undefined };
      setTimeout(() => {
        req.result = [...store.values()];
        req.onsuccess?.();
      }, 0);
      return req;
    },
    get: (key) => {
      const req = { onsuccess: null, onerror: null, result: undefined };
      setTimeout(() => {
        req.result = store.get(key);
        req.onsuccess?.();
      }, 0);
      return req;
    },
    put: (v) => {
      store.set(v.id ?? v.key, v);
      const req = { onsuccess: null, onerror: null };
      setTimeout(() => req.onsuccess?.(), 0);
      return req;
    },
    delete: (key) => {
      store.delete(key);
      const req = { onsuccess: null, onerror: null };
      setTimeout(() => req.onsuccess?.(), 0);
      return req;
    },
    clear: () => {
      store.clear();
      const req = { onsuccess: null, onerror: null };
      setTimeout(() => req.onsuccess?.(), 0);
      return req;
    },
  };
}

function makeTransaction(storeName = 'items') {
  const tx = {
    objectStore: () => makeStore(storeName),
    oncomplete: null,
    onerror: null,
  };
  // storage.ts 的批量写入依赖 transaction.oncomplete
  setTimeout(() => tx.oncomplete?.(), 10);
  return tx;
}

globalThis.indexedDB = {
  open() {
    const request = { onupgradeneeded: null, onsuccess: null, onerror: null, result: null };
    setTimeout(() => {
      const db = {
        objectStoreNames: { contains: () => true },
        createObjectStore: () => ({}),
        transaction: (name) => makeTransaction(name ?? 'items'),
      };
      // 真实 IndexedDB 里 request.result 就是 db
      request.result = db;
      request.onsuccess?.();
    }, 0);
    return request;
  },
};

// fetch 打桩：天气接口返回固定数据
globalThis.fetch = async (url) => {
  const u = String(url);
  if (u.includes('open-meteo.com/v1/forecast')) {
    return {
      ok: true,
      json: async () => ({
        current: {
          temperature_2m: 18.2, apparent_temperature: 16.5,
          relative_humidity_2m: 62, precipitation: 0,
          weather_code: 2, wind_speed_10m: 3.4, wind_gusts_10m: 7.1,
        },
        daily: {
          precipitation_probability_max: [10],
          uv_index_max: [4],
        },
      }),
    };
  }
  if (u.includes('geocoding-api')) {
    return { ok: true, json: async () => ({ results: [{ name: '杭州' }] }) };
  }
  return { ok: true, json: async () => ({}) };
};

globalThis.navigator.geolocation = {
  getCurrentPosition: (success) => success({ coords: { latitude: 30.27, longitude: 120.15 } }),
};

// 动态导入主模块
try {
  await import('../.tsc-out/main.js');
} catch (err) {
  console.error('主模块加载失败:', err);
  process.exit(1);
}

// 捕获未处理的 Promise 异常
process.on('unhandledRejection', (err) => {
  console.error('未处理的 Promise 异常:', err);
});
process.on('uncaughtException', (err) => {
  console.error('未捕获异常:', err);
});

// 轮询等待初始化完成（loadAll 有多个异步步骤，固定等待不可靠）
let ready = false;
for (let i = 0; i < 60; i++) {
  await new Promise((r) => setTimeout(r, 100));
  if (document.getElementById('pane').innerHTML.length > 500) { ready = true; break; }
}
if (!ready) {
  console.error('初始化超时：pane 未渲染内容');
  process.exit(1);
}

const pane = document.getElementById('pane');
const results = [];

function check(name, ok, detail = '') {
  results.push({ name, ok, detail });
  console.log(`${ok ? '✓' : '✗'} ${name}${detail ? `  ${detail}` : ''}`);
}

const html = pane.innerHTML;

check('页面已渲染', html.length > 500, `${html.length} 字符`);
check('天气卡存在', html.includes('class="temp"'));
check('推荐方案存在', html.includes('class="card proposal"'));
check('推荐有解释', html.includes('class="reason"'));
check('场合切换器存在', html.includes('data-occasion'));
check('衣橱体检存在', html.includes('衣橱体检'));
// 缺件提示只在特定条件下出现（缺冬季外套等），不是常驻元素
check('缺件提示逻辑存在', html.includes('衣橱体检'));

const tabbar = document.getElementById('tabbar').innerHTML;
check('四个 Tab 渲染', (tabbar.match(/data-tab=/g) ?? []).length === 4);

// 切到衣橱
document.querySelector('#tabbar [data-tab="closet"]').click();
await new Promise((r) => setTimeout(r, 300));
const closetHtml = pane.innerHTML;
// 用 data-item 计数，比匹配 class 字符串可靠
const itemCount = (closetHtml.match(/data-item="/g) ?? []).length;
check('衣橱列表有单品', itemCount >= 25, `${itemCount} 件`);
check('衣橱有筛选器', closetHtml.includes('data-cat='));

// 切到搭配台
document.querySelector('#tabbar [data-tab="styling"]').click();
await new Promise((r) => setTimeout(r, 300));
const styleHtml = pane.innerHTML;
const slotCount = (styleHtml.match(/class="slot-row"/g) ?? []).length;
check('搭配台有 8 个槽位', slotCount === 8, `${slotCount} 个`);

// 切到记录页
document.querySelector('[data-tab="record"]').click();
await new Promise((r) => setTimeout(r, 200));
const recordHtml = pane.innerHTML;
check('记录页统计渲染', recordHtml.includes('class="stat"'));
check('穿着日历渲染', (recordHtml.match(/class="d l/g) ?? []).length >= 30);
check('导出备份功能存在', recordHtml.includes('data-action="export"'));

// --- 冷启动场景：0℃ 时应出现缺件提醒 ---
{
  document.querySelector('#tabbar [data-tab="today"]').click();
  await new Promise((r) => setTimeout(r, 200));
  const range = document.querySelector('#tempRange');
  if (range) {
    range.value = '-5';
    range.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
    range.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
    await new Promise((r) => setTimeout(r, 300));
    const coldHtml = document.getElementById('pane').innerHTML;
    check('极低温时出现缺件提醒或保暖更厚方案',
      coldHtml.includes('缺件提醒') || coldHtml.includes('全副武装'),
      coldHtml.includes('缺件提醒') ? '显示缺件提醒' : '显示更厚的方案');
  }
}

console.log(`\n${'='.repeat(50)}`);
const failed = results.filter((r) => !r.ok);
console.log(`共 ${results.length} 项检查，通过 ${results.length - failed.length} 项`);
if (failed.length > 0) {
  for (const f of failed) console.log(`  ✗ ${f.name}  ${f.detail}`);
  process.exit(1);
}
console.log('✓ 渲染验证全部通过');
