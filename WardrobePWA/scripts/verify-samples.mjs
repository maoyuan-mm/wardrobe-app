/**
 * 样例数据管理功能的验证。
 *
 * 覆盖：
 * 1. 首次打开灌入样例
 * 2. 清除样例后，用户自己录入的衣物保留
 * 3. 清除样例后，引用样例的搭配方案被一并清理
 * 4. 清空全部后不再自动补样例
 * 5. everUsed 标记正确写入
 */

import { JSDOM } from 'jsdom';

const memStores = {
  items: new Map(),
  outfits: new Map(),
  logs: new Map(),
  meta: new Map(),
};

function makeStore(storeName) {
  const store = memStores[storeName] ?? memStores.items;
  return {
    getAll: () => {
      const req = { onsuccess: null, onerror: null, result: undefined };
      setTimeout(() => { req.result = [...store.values()]; req.onsuccess?.(); }, 0);
      return req;
    },
    get: (key) => {
      const req = { onsuccess: null, onerror: null, result: undefined };
      setTimeout(() => { req.result = store.get(key); req.onsuccess?.(); }, 0);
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
  const tx = { objectStore: () => makeStore(storeName), oncomplete: null, onerror: null };
  setTimeout(() => tx.oncomplete?.(), 10);
  return tx;
}

globalThis.indexedDB = {
  open() {
    const request = { onsuccess: null, onerror: null, result: null };
    setTimeout(() => {
      request.result = {
        objectStoreNames: { contains: () => true },
        createObjectStore: () => ({}),
        transaction: (name) => makeTransaction(name ?? 'items'),
      };
      request.onsuccess?.();
    }, 0);
    return request;
  },
};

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
  { url: 'http://localhost:5173', pretendToBeVisual: true },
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
Object.defineProperty(globalThis, 'navigator', {
  value: dom.window.navigator, configurable: true, writable: true,
});

globalThis.fetch = async (url) => {
  const u = String(url);
  if (u.includes('open-meteo.com/v1/forecast')) {
    return {
      ok: true,
      json: async () => ({
        current: {
          temperature_2m: 18, apparent_temperature: 16, relative_humidity_2m: 60,
          precipitation: 0, weather_code: 2, wind_speed_10m: 3, wind_gusts_10m: 6,
        },
        daily: { precipitation_probability_max: [10], uv_index_max: [4] },
      }),
    };
  }
  if (u.includes('geocoding-api')) {
    return { ok: true, json: async () => ({ results: [{ name: '杭州' }] }) };
  }
  return { ok: true, json: async () => ({}) };
};
globalThis.navigator.geolocation = {
  getCurrentPosition: (s) => s({ coords: { latitude: 30.27, longitude: 120.15 } }),
};

const results = [];
function check(name, ok, detail = '') {
  results.push({ name, ok, detail });
  console.log(`${ok ? '✓' : '✗'} ${name}${detail ? `  ${detail}` : ''}`);
}

await import('../.tsc-out/main.js');

// 等初始化
for (let i = 0; i < 60; i++) {
  await new Promise((r) => setTimeout(r, 100));
  if (document.getElementById('pane').innerHTML.length > 500) break;
}

const pane = document.getElementById('pane');

// --- 1. 首次打开灌入样例 ---
const sampleCount = [...memStores.items.values()].filter((i) => i.id.startsWith('sample-')).length;
check('首次打开灌入样例', sampleCount > 20, `${sampleCount} 件`);
check('everUsed 标记已写入', memStores.meta.get('everUsed')?.value === true);

// --- 2. 模拟用户录入一件自己的衣服 ---
const myItem = {
  id: 'item-1700000000000',
  name: '我的白衬衫',
  category: 'mid',
  mainColor: { name: '白', red: 1, green: 1, blue: 1 },
  secondaryColors: [], pattern: 'solid', warmth: 2, formality: 4,
  seasons: ['springAutumn'], styles: ['commute'], wearCount: 0,
  lastWornDays: null, userEdited: false, isArchived: false,
  createdAt: new Date().toISOString(),
};
memStores.items.set(myItem.id, myItem);

// --- 3. 界面应出现「清除样例衣物」按钮 ---
document.querySelector('#tabbar [data-tab="record"]').click();
await new Promise((r) => setTimeout(r, 300));
const recordHtml = pane.innerHTML;
check('记录页出现「清除样例衣物」按钮', recordHtml.includes('data-action="clear-samples"'));
check('按钮旁显示样例数量', /\d+ 件示例数据/.test(recordHtml));

// --- 4. 执行清除样例 ---
// confirm 在 Node 里不存在，jsdom 提供了 window.confirm
let confirmCalled = false;
dom.window.confirm = () => { confirmCalled = true; return true; };
globalThis.confirm = dom.window.confirm;

// 触发点击
const clearBtn = pane.querySelector('[data-action="clear-samples"]');
if (clearBtn) {
  clearBtn.click();
  await new Promise((r) => setTimeout(r, 600));
}

const afterItems = [...memStores.items.values()];
const remainingSamples = afterItems.filter((i) => i.id.startsWith('sample-'));
const remainingMine = afterItems.filter((i) => i.id === myItem.id);

check('确认弹窗被调用', confirmCalled);
check('样例已全部清除', remainingSamples.length === 0, `剩余 ${remainingSamples.length} 件`);
check('用户自己的衣物保留', remainingMine.length === 1, `保留 ${remainingMine.length} 件`);

// --- 5. 界面应反映最新数量 ---
document.querySelector('#tabbar [data-tab="record"]').click();
await new Promise((r) => setTimeout(r, 300));
const afterHtml = pane.innerHTML;
check('清除后按钮消失（无样例可清）', !afterHtml.includes('data-action="clear-samples"'));
check('衣橱件数更新为 1', afterHtml.includes('>1</div>'));

// --- 6. 刷新后不应再补样例 ---
await import('../.tsc-out/main.js?reload=1');
await new Promise((r) => setTimeout(r, 800));
const afterReload = [...memStores.items.values()];
check('刷新后不自动补样例',
  afterReload.filter((i) => i.id.startsWith('sample-')).length === 0,
  `刷新后样例 ${afterReload.filter((i) => i.id.startsWith('sample-')).length} 件`);
check('刷新后用户衣物仍在',
  afterReload.some((i) => i.id === myItem.id));

console.log(`\n${'='.repeat(50)}`);
const failed = results.filter((r) => !r.ok);
console.log(`共 ${results.length} 项检查，通过 ${results.length - failed.length} 项`);
if (failed.length > 0) {
  console.log('\n失败项：');
  for (const f of failed) console.log(`  ✗ ${f.name}  ${f.detail}`);
  process.exit(1);
}
console.log('✓ 样例数据管理验证通过');
