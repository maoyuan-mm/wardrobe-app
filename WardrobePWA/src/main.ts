/**
 * 主应用。四个 Tab：今天 / 衣橱 / 搭配 / 记录。
 *
 * 全部数据在本地 IndexedDB，天气来自 Open-Meteo 公共接口。
 * 照片不上传任何服务器。
 */

import {
  type ClothingItem, type Occasion, type Category, type Season, type Style,
  type Pattern, type Slot, type Outfit, type WearLog,
  type OutfitProposal, type MissingHint,
  CATEGORY_NAMES, SLOT_NAMES, OCCASION_NAMES, SEASON_NAMES, PATTERN_NAMES,
  ALL_CATEGORIES, ALL_SEASONS, ALL_OCCASIONS, ALL_PATTERNS,
  COLOR_PALETTE, hexToRgb, nearestColorName, defaultWeather,
} from './core/types.js';
import { OutfitEngine } from './core/engine.js';
import { sampleItems } from './core/sample.js';
import * as store from './core/storage.js';
import { fetchWeather, getCurrentPosition, weatherDescription } from './core/weather.js';
import {
  loadImage, toImageDataLocal, cutout, extractMainColor,
  detectPattern, estimateWarmth, estimateFormality,
} from './core/image.js';

// ---------------------------------------------------------------------------
// 状态
// ---------------------------------------------------------------------------

interface AppState {
  items: ClothingItem[];
  outfits: Outfit[];
  logs: WearLog[];
  proposals: OutfitProposal[];
  hints: MissingHint[];
  occasion: Occasion;
  temp: number;
  weatherInfo: {
    location: string;
    description: string;
    humidity: number;
    windSpeed: number;
    uvIndex: number;
    precipitation: number;
    precipitationProbability: number;
    apparentTemp: number;
    airTemp: number;
  };
  tab: 'today' | 'closet' | 'styling' | 'record';
  manualTemp: number | null;
  loading: boolean;
  weatherError: string | null;
  toast: string | null;
}

const state: AppState = {
  items: [],
  outfits: [],
  logs: [],
  proposals: [],
  hints: [],
  occasion: 'commute',
  temp: 18,
  weatherInfo: {
    location: '', description: '', humidity: 50, windSpeed: 0, uvIndex: 0,
    precipitation: 0, precipitationProbability: 0, apparentTemp: 18, airTemp: 18,
  },
  tab: 'today',
  manualTemp: null,
  loading: true,
  weatherError: null,
  toast: null,
};

const engine = new OutfitEngine();

// ---------------------------------------------------------------------------
// 工具
// ---------------------------------------------------------------------------

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[c]!));
}

function colorStyle(tag: { red: number; green: number; blue: number }): string {
  const to = (x: number) => Math.round(x * 255);
  return `rgb(${to(tag.red)},${to(tag.green)},${to(tag.blue)})`;
}

let toastTimer: number | undefined;
function showToast(message: string): void {
  state.toast = message;
  render();
  clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => {
    state.toast = null;
    render();
  }, 2200);
}

/**
 * 把日期规范成 YYYY-MM-DD。
 *
 * 从 IndexedDB 读出的记录里，date 可能是 ISO 字符串，也可能是 Date 对象
 * （取决于当初写入时的格式），直接调 .slice() 会崩。
 */
function normalizeDateKey(date: string | Date | undefined): string | null {
  if (!date) return null;
  if (date instanceof Date) {
    if (Number.isNaN(date.getTime())) return null;
    return date.toISOString().slice(0, 10);
  }
  const text = String(date);
  if (text.length >= 10 && /^\d{4}-\d{2}-\d{2}/.test(text)) return text.slice(0, 10);
  const parsed = new Date(text);
  if (Number.isNaN(parsed.getTime())) return null;
  return parsed.toISOString().slice(0, 10);
}

// ---------------------------------------------------------------------------
// 数据加载与推荐
// ---------------------------------------------------------------------------

async function loadAll(): Promise<void> {
  let items = await store.getAllItems();

  // 样例数据的投放策略：
  // - 从未使用过（首次打开）→ 灌入，让用户立刻看到完整形态
  // - 衣橱为空但用户之前用过 → 不再自动补，用户是主动清空的
  //
  // 用 everUsed 标记区分这两种情况。否则用户清空后每次打开
  // 都会冒出 29 件示例衣服，会以为自己的数据没保存成功。
  const everUsed = await store.getMeta<boolean>('everUsed');
  if (!everUsed) {
    await store.setMeta('everUsed', true);
    if (items.length === 0) {
      const samples = sampleItems();
      await store.putItems(samples);
      items = samples;
    }
  }

  state.items = items;
  state.outfits = await store.getAllOutfits();
  state.logs = await store.getAllLogs();
  state.loading = false;
  recompute();
}

function recentItemIDs(days: number): Set<string> {
  const cutoff = Date.now() - days * 86_400_000;
  return new Set(
    state.logs.filter((l) => new Date(l.date).getTime() >= cutoff).flatMap((l) => l.itemIDs),
  );
}

function recompute(): void {
  const outcome = engine.recommend({
    closet: state.items,
    weather: buildWeather(),
    occasion: state.occasion,
    recentlyWornItemIDs: recentItemIDs(7),
  });
  if (outcome.kind === 'proposals') {
    state.proposals = outcome.proposals;
    state.hints = [];
  } else if (outcome.kind === 'missing') {
    state.proposals = [];
    state.hints = outcome.hints;
  } else {
    state.proposals = outcome.proposals;
    state.hints = outcome.hints;
  }
}

function buildWeather() {
  const temp = state.manualTemp ?? state.weatherInfo.apparentTemp;
  return {
    ...defaultWeather(temp),
    apparentTemp: temp,
    airTemp: temp,
    humidity: state.weatherInfo.humidity,
    precipitation: state.weatherInfo.precipitation,
    precipitationProbability: state.weatherInfo.precipitationProbability,
    weatherCode: 0,
    windSpeed: state.weatherInfo.windSpeed,
    windGusts: state.weatherInfo.windSpeed,
    uvIndex: state.weatherInfo.uvIndex,
    locationName: state.weatherInfo.location,
  };
}

async function refreshWeather(): Promise<void> {
  try {
    const position = await getCurrentPosition();
    const weather = await fetchWeather(
      position.latitude, position.longitude, position.name,
    );
    state.weatherInfo = {
      location: position.name,
      description: weatherDescription(weather.weatherCode),
      humidity: weather.humidity,
      windSpeed: weather.windSpeed,
      uvIndex: weather.uvIndex,
      precipitation: weather.precipitation,
      precipitationProbability: weather.precipitationProbability,
      apparentTemp: weather.apparentTemp,
      airTemp: weather.airTemp,
    };
    state.weatherError = null;
  } catch (err) {
    state.weatherError = err instanceof Error ? err.message : '天气获取失败';
  }
  recompute();
}

// ---------------------------------------------------------------------------
// 渲染
// ---------------------------------------------------------------------------

function render(): void {
  renderTabBar();
  const pane = document.getElementById('pane')!;
  switch (state.tab) {
    case 'today': pane.innerHTML = renderToday(); break;
    case 'closet': pane.innerHTML = renderCloset(); break;
    case 'styling': pane.innerHTML = renderStyling(); break;
    case 'record': pane.innerHTML = renderRecord(); break;
  }
  const toastEl = document.getElementById('toast')!;
  toastEl.textContent = state.toast ?? '';
  toastEl.className = state.toast ? 'toast show' : 'toast';
}

function renderTabBar(): void {
  const tabs: Array<[typeof state.tab, string, string]> = [
    ['today', '今天', '☀'],
    ['closet', '衣橱', '▦'],
    ['styling', '搭配', '⊞'],
    ['record', '记录', '▤'],
  ];
  const bar = document.getElementById('tabbar')!;
  bar.innerHTML = tabs.map(([id, label, icon]) => `
    <button class="tab ${state.tab === id ? 'on' : ''}" data-tab="${id}">
      <span class="ic">${icon}</span>
      <span>${label}</span>
    </button>
  `).join('');
}

// ---------------------------------------------------------------------------
// 今天
// ---------------------------------------------------------------------------

function renderToday(): string {
  const w = state.weatherInfo;
  const temp = state.manualTemp ?? w.apparentTemp;
  const isManual = state.manualTemp !== null;

  const weatherCard = `
    <div class="card weather">
      <div class="weather-top">
        <div>
          <div class="temp">${Math.round(temp)}<span class="deg">°</span></div>
          <div class="wdesc">${escapeHtml(w.description || (state.weatherError ? '天气不可用' : '加载中…'))} · 体感 ${Math.round(temp - 2)}°${w.windSpeed >= 5.5 ? ' · 有风' : ''}${w.precipitation > 0.1 || w.precipitationProbability >= 50 ? ' · 有降水' : ''}</div>
        </div>
        <div class="wmeta">
          <div>${escapeHtml(w.location || '定位中')}</div>
          <div>湿度 ${w.humidity}%</div>
          <div>风速 ${w.windSpeed.toFixed(1)} m/s</div>
          <div>紫外线 ${Math.round(w.uvIndex)}</div>
        </div>
      </div>
      <div class="slider-wrap">
        <div class="slider-label">
          <span>拖动模拟温度${isManual ? '（手动）' : ''}</span>
          <span>目标保暖 ${engine.targetBand(temp).join('–')}</span>
        </div>
        <input type="range" id="tempRange" min="-15" max="40" step="1" value="${temp}">
      </div>
    </div>`;

  const occasions = `
    <div class="section-title">今天什么场合 <span>决定正式度</span></div>
    <div class="chips">
      ${ALL_OCCASIONS.map((o) => `
        <button class="chip ${state.occasion === o ? 'on' : ''}" data-occasion="${o}">${OCCASION_NAMES[o]}</button>
      `).join('')}
    </div>`;

  let proposalsHtml = '';
  if (state.hints.length > 0) {
    proposalsHtml += state.hints.map((hint) => `
      <div class="card missing">
        <div class="missing-title">缺件提醒</div>
        <div class="missing-text">${escapeHtml(hint.message)}</div>
        <div class="missing-sub">建议补一件${SLOT_NAMES[hint.slot]}，先看看别的搭配。</div>
      </div>
    `).join('');
  }

  if (state.proposals.length === 0 && state.hints.length === 0) {
    proposalsHtml = `
      <div class="empty">
        <div class="empty-icon">▦</div>
        <div class="empty-title">衣橱还是空的</div>
        <div class="empty-text">先拍几件衣服录进来，<br>就能根据今天的天气帮你搭配了。</div>
        <button class="btn primary" data-action="capture">添加第一件</button>
      </div>`;
  } else {
    proposalsHtml += state.proposals.map((p, i) => `
      <div class="card proposal">
        <div class="prop-head">
          <div class="prop-left">
            <span class="prop-idx">方案 ${i + 1}</span>
            <span class="prop-title">${proposalTitle(temp)}</span>
          </div>
          <span class="pill ${p.score >= 70 ? 'ok' : 'info'}">${p.score} 分</span>
        </div>
        <div class="lay-row">
          ${p.items.map((it) => `
            <div class="lay">
              <div class="lay-slot">${SLOT_NAMES[it.category as Slot]}</div>
              <div class="lay-thumb">${garmentSvg(it)}</div>
              <div class="lay-name">${escapeHtml(it.name)}</div>
            </div>
          `).join('')}
        </div>
        <div class="reasons">
          ${p.reasons.map((r) => `<div class="reason"><i></i><span>${escapeHtml(r)}</span></div>`).join('')}
        </div>
        <div class="prop-actions">
          <button class="btn" data-action="shuffle">换一套</button>
          <button class="btn accent" data-action="wear" data-ids="${p.items.map((x) => x.id).join(',')}">就这套</button>
        </div>
      </div>
    `).join('');
  }

  const cold = state.items.filter((i) => i.category === 'outer' && i.warmth >= 4);
  const idle = state.items.filter((i) => (i.lastWornDays ?? 0) >= 90);

  const health = `
    <div class="section-title">衣橱体检</div>
    <div class="card health-row">
      <div class="health-left">
        <div class="health-title">冬季保暖件</div>
        <div class="health-detail">${cold.length >= 2
          ? '保暖层够用，0℃ 以下也能应付。'
          : `只有 ${cold.length} 件厚外套，0℃ 以下会不够用，建议补一件羽绒服。`}</div>
      </div>
      <span class="pill ${cold.length >= 2 ? 'ok' : 'warn'}">${cold.length} 件</span>
    </div>
    <div class="card health-row">
      <div class="health-left">
        <div class="health-title">90 天以上没穿</div>
        <div class="health-detail">${idle.length === 0
          ? '没有闲置单品，很棒。'
          : '这些单品占着衣柜位置，可以考虑改造搭配或出掉。'}</div>
      </div>
      <span class="pill ${idle.length === 0 ? 'ok' : 'warn'}">${idle.length} 件</span>
    </div>`;

  return weatherCard + occasions +
    `<div class="section-title">为你推荐</div>` + proposalsHtml + health;
}

function proposalTitle(temp: number): string {
  if (temp >= 28) return '清爽夏装';
  if (temp >= 20) return '轻薄单层';
  if (temp >= 12) return '薄外套组合';
  if (temp >= 5) return '三层保暖';
  return '全副武装';
}

/** 生成衣物的 SVG 占位图（没有照片时用）。 */
function garmentSvg(item: ClothingItem): string {
  const color = colorStyle(item.mainColor);
  const paths: Record<Category, string> = {
    top: 'M30 10 L12 22 L22 36 L28 32 L28 90 L72 90 L72 32 L78 36 L88 22 L70 10 C66 22 34 22 30 10 Z',
    inner: 'M30 10 L12 22 L22 36 L28 32 L28 90 L72 90 L72 32 L78 36 L88 22 L70 10 C66 22 34 22 30 10 Z',
    mid: 'M28 8 L10 20 L19 33 L26 30 L26 92 L46 92 L46 8 Z M54 8 L54 92 L74 92 L74 30 L81 33 L90 20 L72 8 Z',
    outer: 'M26 6 L6 18 L16 32 L23 29 L23 94 L47 94 L47 6 Z M54 6 L54 94 L77 94 L77 29 L84 32 L94 18 L74 6 Z',
    bottom: 'M26 8 L74 8 L78 44 L72 94 L54 94 L50 46 L46 94 L28 94 L22 44 Z',
    dress: 'M34 6 L66 6 L68 40 L84 94 L16 94 L32 40 Z',
    shoes: 'M10 68 C10 52 20 44 30 44 L38 60 L90 62 C96 62 98 78 90 82 L14 82 C10 82 8 74 10 68 Z',
    bag: 'M16 38 L84 38 L78 92 L22 92 Z M32 38 L32 18 C32 8 68 8 68 18 L68 38',
    accessory: 'M22 14 L50 22 L78 14 L74 86 L58 86 L56 46 L44 46 L42 86 L26 86 Z',
  };
  const path = paths[item.category] ?? paths.top;
  return `<svg viewBox="0 0 100 100" fill="${color}" stroke="rgba(0,0,0,.2)" stroke-width="1.6" stroke-linejoin="round"><path d="${path}"/></svg>`;
}

// ---------------------------------------------------------------------------
// 衣橱
// ---------------------------------------------------------------------------

let closetCategory: string = 'all';
let closetSeason: string = 'all';
let closetOrigin: 'all' | 'mine' | 'sample' = 'all';
let showArchived = false;

function renderCloset(): string {
  const cats = [{ key: 'all', label: '全部' },
    ...ALL_CATEGORIES.map((c) => ({ key: c, label: CATEGORY_NAMES[c] }))];
  const seasons = [{ key: 'all', label: '全部季节' },
    ...ALL_SEASONS.map((s) => ({ key: s, label: SEASON_NAMES[s] }))];

  let list = state.items;
  if (closetCategory !== 'all') list = list.filter((i) => i.category === closetCategory);
  if (closetSeason !== 'all') list = list.filter((i) => i.seasons.includes(closetSeason as Season));
  if (closetOrigin === 'mine') list = list.filter((i) => !i.id.startsWith('sample-'));
  if (closetOrigin === 'sample') list = list.filter((i) => i.id.startsWith('sample-'));
  if (!showArchived) list = list.filter((i) => !i.isArchived);

  const sampleTotal = state.items.filter((i) => i.id.startsWith('sample-')).length;
  const mineTotal = state.items.length - sampleTotal;

  const filters = `
    <div class="chips sticky-chips">
      ${cats.map((c) => `
        <button class="chip ${closetCategory === c.key ? 'on' : ''}" data-cat="${c.key}">${c.label}</button>
      `).join('')}
    </div>
    <div class="filter-row">
      <div class="chips">
        ${seasons.map((s) => `
          <button class="chip small ${closetSeason === s.key ? 'on' : ''}" data-season="${s.key}">${s.label}</button>
        `).join('')}
      </div>
      <button class="chip small" data-action="toggle-archived">${showArchived ? '含已收纳' : '仅在用'}</button>
    </div>
    <div class="origin-row">
      <button class="chip small ${closetOrigin === 'all' ? 'on' : ''}" data-origin="all">全部 ${state.items.length}</button>
      <button class="chip small ${closetOrigin === 'mine' ? 'on' : ''}" data-origin="mine">我的 ${mineTotal}</button>
      ${sampleTotal > 0 ? `
      <button class="chip small ${closetOrigin === 'sample' ? 'on' : ''}" data-origin="sample">示例 ${sampleTotal}</button>
      ` : ''}
    </div>`;

  if (list.length === 0) {
    return filters + `
      <div class="empty">
        <div class="empty-icon">▦</div>
        <div class="empty-title">这里还没有衣服</div>
        <div class="empty-text">拍照录入，或从相册选择。<br>系统会自动识别品类、颜色和保暖度。</div>
        <button class="btn primary" data-action="capture">拍照添加</button>
      </div>`;
  }

  const grid = `<div class="grid">${list.map((item) => `
    <div class="item ${item.id.startsWith('sample-') ? 'is-sample' : ''}" data-item="${item.id}">
      <div class="item-thumb">
        ${item.cutout
          ? `<img src="${item.cutout}" alt="">`
          : garmentSvg(item)}
        <span class="item-cat">${CATEGORY_NAMES[item.category]}</span>
        ${item.id.startsWith('sample-') ? '<span class="sample-badge">示例</span>' : ''}
      </div>
      <div class="item-name">${escapeHtml(item.name)}</div>
      <div class="item-meta">
        <span class="dot" style="background:${colorStyle(item.mainColor)}"></span>
        <span>${escapeHtml(item.mainColor.name)}</span>
        <span class="warm">${warmthDots(item.warmth)}</span>
      </div>
    </div>
  `).join('')}</div>`;

  return filters + grid;
}

function warmthDots(value: number): string {
  let out = '';
  for (let i = 1; i <= 5; i++) {
    out += `<i class="${i <= value ? 'f' : ''}"></i>`;
  }
  return out;
}

// ---------------------------------------------------------------------------
// 搭配台
// ---------------------------------------------------------------------------

const slotSelection: Partial<Record<Slot, string>> = {};

function renderStyling(): string {
  const order: Slot[] = ['inner', 'mid', 'outer', 'bottom', 'dress', 'shoes', 'bag', 'accessory'];
  const picks = order
    .map((s) => slotSelection[s])
    .filter(Boolean)
    .map((id) => state.items.find((i) => i.id === id))
    .filter(Boolean) as ClothingItem[];

  const preview = picks.length === 0
    ? `<div class="empty"><div class="empty-icon">⊞</div>
        <div class="empty-title">还没选衣服</div>
        <div class="empty-text">从下面的槽位里挑单品，<br>选满 2 件就能生成平铺预览。</div></div>`
    : `<div class="canvas-wrap">${layoutCanvas(picks)}</div>
       <div class="row-2">
         <button class="btn" data-action="preview">生成预览</button>
         <button class="btn primary" data-action="save-outfit">保存搭配</button>
       </div>`;

  const slots = `<div class="section-title">槽位</div>
    <div class="card slots">
      ${order.map((s) => {
        const item = slotSelection[s]
          ? state.items.find((i) => i.id === slotSelection[s]) : undefined;
        return `
        <div class="slot-row" data-slot="${s}">
          <span class="slot-name">${SLOT_NAMES[s]}</span>
          <div class="slot-thumb ${item ? 'filled' : ''}">
            ${item ? (item.cutout ? `<img src="${item.cutout}" alt="">` : garmentSvg(item)) : '选'}
          </div>
          <div class="slot-meta">
            <div class="slot-item-name">${item ? escapeHtml(item.name) : '未选择'}</div>
            <div class="slot-sub">${item
              ? `${escapeHtml(item.mainColor.name)} · 保暖 ${item.warmth} · 正式 ${item.formality}`
              : SLOT_NAMES[s] + '槽位'}</div>
          </div>
          <span class="chev">›</span>
        </div>`;
      }).join('')}
    </div>`;

  const saved = state.outfits.length === 0
    ? `<div class="muted-note">还没有保存的搭配。</div>`
    : `<div class="grid two">${state.outfits.map((o) => {
        const ids = Array.isArray(o.itemIDs) ? o.itemIDs : [];
        const items = ids
          .map((id) => state.items.find((i) => i.id === id)).filter(Boolean) as ClothingItem[];
        return `
        <div class="card saved" data-outfit="${escapeHtml(o.id)}">
          <div class="saved-thumb">${layoutCanvas(items, true)}</div>
          <div class="saved-name">${escapeHtml(o.name ?? '搭配')}</div>
          <div class="saved-sub">${OCCASION_NAMES[o.occasion] ?? '休闲'} · ${items.length} 件</div>
        </div>`;
      }).join('')}</div>`;

  return preview + slots + `<div class="section-title">我的搭配方案</div>` + saved;
}

/** 平铺合成布局。 */
function layoutCanvas(items: ClothingItem[], compact = false): string {
  const layout: Record<Slot, { x: number; y: number; w: number }> = {
    inner: { x: 20, y: 6, w: 40 }, mid: { x: 20, y: 28, w: 40 },
    outer: { x: 9, y: 48, w: 36 }, bottom: { x: 56, y: 50, w: 36 },
    dress: { x: 52, y: 8, w: 40 }, shoes: { x: 72, y: 74, w: 28 },
    bag: { x: 3, y: 70, w: 24 }, accessory: { x: 80, y: 6, w: 20 },
  };
  const cells = items.map((item) => {
    const pos = layout[item.category as Slot] ?? { x: 50, y: 50, w: 30 };
    return `
      <div class="cell" style="left:${pos.x}%; top:${pos.y}%; width:${pos.w}%">
        ${item.cutout ? `<img src="${item.cutout}" alt="">` : garmentSvg(item)}
      </div>`;
  }).join('');
  return `<div class="canvas ${compact ? 'compact' : ''}">${cells}</div>`;
}

// ---------------------------------------------------------------------------
// 记录
// ---------------------------------------------------------------------------

function renderRecord(): string {
  const now = new Date();
  const sampleCount = state.items.filter((i) => i.id.startsWith('sample-')).length;
  const monthLogs = state.logs.filter((l) => {
    const d = new Date(l.date);
    return d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth();
  }).length;

  const idle = state.items
    .filter((i) => (i.lastWornDays ?? 0) >= 90)
    .sort((a, b) => (b.lastWornDays ?? 0) - (a.lastWornDays ?? 0));

  const costly = state.items
    .filter((i) => i.purchasePrice && i.wearCount > 0)
    .sort((a, b) => (b.purchasePrice! / b.wearCount) - (a.purchasePrice! / a.wearCount))
    .slice(0, 5);

  // 穿着日历热力图
  const days: Array<{ day: number; level: number }> = [];
  const counts = new Map<string, number>();
  for (const l of state.logs) {
    // date 可能是 ISO 字符串，也可能是从存储读出的 Date 对象，统一成 YYYY-MM-DD
    const key = normalizeDateKey(l.date);
    if (!key) continue;
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  for (let i = 34; i >= 0; i--) {
    const d = new Date(now.getTime() - i * 86_400_000);
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    const c = counts.get(key) ?? 0;
    days.push({ day: d.getDate(), level: c === 0 ? 0 : Math.min(3, c) });
  }

  return `
    <div class="stats">
      <div class="stat"><div class="v">${state.items.length}</div><div class="l">件单品</div></div>
      <div class="stat"><div class="v">${monthLogs}</div><div class="l">本月穿搭</div></div>
      <div class="stat"><div class="v">${idle.length}</div><div class="l">闲置件</div></div>
    </div>

    <div class="section-title">穿着日历 <span>颜色越深穿得越多</span></div>
    <div class="card"><div class="cal">
      ${days.map((d) => `<div class="d l${d.level} ${d.day === now.getDate() ? 'today' : ''}">${d.day}</div>`).join('')}
    </div></div>

    <div class="section-title">闲置提醒 <span>90 天以上没穿</span></div>
    <div class="card">
      ${idle.length === 0
        ? '<div class="muted-note">没有闲置单品，很棒。</div>'
        : idle.map((i) => `
          <div class="list-row">
            <div class="list-thumb">${i.cutout ? `<img src="${i.cutout}" alt="">` : garmentSvg(i)}</div>
            <div class="list-meta">
              <div class="list-name">${escapeHtml(i.name)}</div>
              <div class="list-sub">已购 ${Math.round(i.purchasePrice ?? 0)} 元 · ${i.lastWornDays} 天没穿</div>
            </div>
            <span class="pill warn">想要</span>
          </div>`).join('')}
    </div>

    <div class="section-title">单品成本 <span>每次穿着花了多少</span></div>
    <div class="card">
      ${costly.length === 0
        ? '<div class="muted-note">录入购买价格后，这里会显示单次穿着成本。</div>'
        : costly.map((i) => `
          <div class="list-row">
            <div class="list-thumb">${i.cutout ? `<img src="${i.cutout}" alt="">` : garmentSvg(i)}</div>
            <div class="list-meta">
              <div class="list-name">${escapeHtml(i.name)}</div>
              <div class="list-sub">¥${Math.round(i.purchasePrice!)} ÷ 穿 ${i.wearCount} 次</div>
            </div>
            <span class="pill warn">¥${Math.round(i.purchasePrice! / i.wearCount)}/次</span>
          </div>`).join('')}
    </div>

    <div class="section-title">数据</div>
    <div class="card">
      <div class="list-row">
        <div class="list-meta">
          <div class="list-name">导出备份</div>
          <div class="list-sub">所有数据存在本机，导出一份 JSON 备份</div>
        </div>
        <button class="btn small" data-action="export">导出</button>
      </div>
      <div class="list-row">
        <div class="list-meta">
          <div class="list-name">导入备份</div>
          <div class="list-sub">从 JSON 文件恢复</div>
        </div>
        <button class="btn small" data-action="import">导入</button>
      </div>
      ${sampleCount > 0 ? `
      <div class="list-row">
        <div class="list-meta">
          <div class="list-name">清除样例衣物</div>
          <div class="list-sub">${sampleCount} 件示例数据，${state.items.length - sampleCount} 件是你自己的</div>
        </div>
        <button class="btn small" data-action="clear-samples">清除</button>
      </div>` : ''}
      <div class="list-row">
        <div class="list-meta">
          <div class="list-name">清空全部数据</div>
          <div class="list-sub">包括你录入的衣服和穿着记录，不可撤销</div>
        </div>
        <button class="btn small danger" data-action="clear-all">清空</button>
      </div>
    </div>`;
}

// ---------------------------------------------------------------------------
// 事件
// ---------------------------------------------------------------------------

function bindEvents(): void {
  // Tab 切换
  document.getElementById('tabbar')!.addEventListener('click', (e) => {
    const btn = (e.target as HTMLElement).closest('[data-tab]') as HTMLElement | null;
    if (!btn) return;
    state.tab = btn.dataset.tab as typeof state.tab;
    render();
    document.getElementById('scroll')!.scrollTop = 0;
  });

  // 面板内的交互
  document.getElementById('pane')!.addEventListener('click', async (e) => {
    const target = e.target as HTMLElement;

    const occasionBtn = target.closest('[data-occasion]') as HTMLElement | null;
    if (occasionBtn) {
      state.occasion = occasionBtn.dataset.occasion as Occasion;
      recompute(); render(); return;
    }

    const catBtn = target.closest('[data-cat]') as HTMLElement | null;
    if (catBtn) {
      closetCategory = catBtn.dataset.cat!; render(); return;
    }

    const seasonBtn = target.closest('[data-season]') as HTMLElement | null;
    if (seasonBtn) {
      closetSeason = seasonBtn.dataset.season!; render(); return;
    }

    const originBtn = target.closest('[data-origin]') as HTMLElement | null;
    if (originBtn) {
      closetOrigin = originBtn.dataset.origin as typeof closetOrigin; render(); return;
    }

    const itemEl = target.closest('[data-item]') as HTMLElement | null;
    if (itemEl) { openItemSheet(itemEl.dataset.item!); return; }

    const slotEl = target.closest('[data-slot]') as HTMLElement | null;
    if (slotEl) { openSlotSheet(slotEl.dataset.slot as Slot); return; }

    const outfitEl = target.closest('[data-outfit]') as HTMLElement | null;
    if (outfitEl) { loadOutfit(outfitEl.dataset.outfit!); return; }

    const actionEl = target.closest('[data-action]') as HTMLElement | null;
    if (!actionEl) return;
    const action = actionEl.dataset.action!;

    switch (action) {
      case 'capture': openCapture(); break;
      case 'shuffle': shuffleProposals(); break;
      case 'wear': await logWear(actionEl.dataset.ids!.split(',')); break;
      case 'toggle-archived': showArchived = !showArchived; render(); break;
      case 'preview': openPreview(); break;
      case 'save-outfit': await saveOutfit(); break;
      case 'export': await exportData(); break;
      case 'import': triggerImport(); break;
      case 'clear-samples': await clearSamples(); break;
      case 'clear-all': await clearAll(); break;
    }
  });

  // 温度滑块
  document.getElementById('pane')!.addEventListener('input', (e) => {
    const input = e.target as HTMLInputElement;
    if (input.id === 'tempRange') {
      state.manualTemp = Number(input.value);
      recompute();
      // 只更新温度数字，不重绘整个面板（避免打断拖动）
      const label = document.querySelector('.slider-label span:last-child');
      if (label) label.textContent = `目标保暖 ${engine.targetBand(state.manualTemp).join('–')}`;
    }
  });
  document.getElementById('pane')!.addEventListener('change', (e) => {
    const input = e.target as HTMLInputElement;
    if (input.id === 'tempRange') render();
  });

  // 悬浮添加按钮
  document.getElementById('fab')!.addEventListener('click', openCapture);
}

/** 换一套：给最近穿过的单品降权后重新推荐。 */
function shuffleProposals(): void {
  for (let attempt = 0; attempt < 8; attempt++) {
    recompute();
    if (state.proposals.length > 1) break;
    // 若结果不变，临时把当前首套标记为"刚穿过"
    const ids = state.proposals[0]?.items.map((i) => i.id) ?? [];
    state.logs.push({
      id: `tmp-${Date.now()}`,
      date: new Date().toISOString(),
      itemIDs: ids,
    });
  }
  recompute();
  render();
  showToast('已换一套');
}

async function logWear(ids: string[]): Promise<void> {
  const items = state.items.filter((i) => ids.includes(i.id));
  if (items.length === 0) return;

  const log: WearLog = {
    id: `log-${Date.now()}`,
    date: new Date().toISOString(),
    itemIDs: ids,
    apparentTempC: state.manualTemp ?? state.weatherInfo.apparentTemp,
  };
  await store.putLog(log);
  state.logs.push(log);

  for (const item of items) {
    const updated: ClothingItem = {
      ...item,
      wearCount: item.wearCount + 1,
      lastWornDays: 0,
    };
    await store.putItem(updated);
    const idx = state.items.findIndex((i) => i.id === item.id);
    if (idx >= 0) state.items[idx] = updated;
  }
  recompute();
  render();
  showToast('已记录今天穿这套');
}

async function saveOutfit(): Promise<void> {
  const ids = Object.values(slotSelection).filter(Boolean) as string[];
  if (ids.length === 0) { showToast('先选几件单品'); return; }
  const outfit: Outfit = {
    id: `outfit-${Date.now()}`,
    name: `搭配 ${state.outfits.length + 1}`,
    itemIDs: ids,
    occasion: state.occasion,
    createdAt: new Date().toISOString(),
    isFavorite: false,
  };
  await store.putOutfit(outfit);
  state.outfits.push(outfit);
  render();
  showToast('已保存这套搭配');
}

function loadOutfit(id: string): void {
  const outfit = state.outfits.find((o) => o.id === id);
  if (!outfit) return;
  for (const key of Object.keys(slotSelection)) delete slotSelection[key as Slot];
  for (const itemId of outfit.itemIDs) {
    const item = state.items.find((i) => i.id === itemId);
    if (item) slotSelection[item.category as Slot] = item.id;
  }
  render();
  showToast('已载入搭配');
}

async function exportData(): Promise<void> {
  const json = await store.exportAll();
  const blob = new Blob([json], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `衣橱备份-${new Date().toISOString().slice(0, 10)}.json`;
  a.click();
  URL.revokeObjectURL(url);
  showToast('已导出备份');
}

function triggerImport(): void {
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = 'application/json,.json';
  input.onchange = async () => {
    const file = input.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const result = await store.importAll(text);
      await loadAll();
      render();
      showToast(`已导入 ${result.items} 件单品`);
    } catch (err) {
      showToast('导入失败：文件格式不正确');
    }
  };
  input.click();
}

async function clearAll(): Promise<void> {
  if (!confirm('确定清空全部数据？\n\n包括你录入的衣服、搭配方案和穿着记录，此操作不可撤销。')) return;
  await store.clearItems();
  const db = await store.getAllOutfits();
  for (const o of db) await store.deleteOutfit(o.id);
  state.items = [];
  state.outfits = [];
  state.logs = [];
  recompute();
  render();
  showToast('已清空');
}

/**
 * 只清除样例数据，保留用户自己录入的衣物。
 *
 * 样例数据的 id 以 "sample-" 开头，用户录入的是 "item-" 开头，
 * 所以能精确区分。首次启动时如果衣橱为空会自动灌入样例，
 * 用户录入第一件真实衣物后就不应该再有样例混进来了。
 */
async function clearSamples(): Promise<void> {
  const samples = state.items.filter((i) => i.id.startsWith('sample-'));
  if (samples.length === 0) {
    showToast('没有样例数据');
    return;
  }
  if (!confirm(`确定清除 ${samples.length} 件样例衣物？\n\n你自己录入的衣服会保留。`)) return;

  for (const item of samples) {
    await store.deleteItem(item.id);
  }
  // 引用了样例的搭配方案也要一并清掉，否则会指向不存在的单品
  const outfits = await store.getAllOutfits();
  for (const outfit of outfits) {
    if (outfit.itemIDs.some((id) => id.startsWith('sample-'))) {
      await store.deleteOutfit(outfit.id);
    }
  }

  state.items = state.items.filter((i) => !i.id.startsWith('sample-'));
  state.outfits = state.outfits.filter(
    (o) => !o.itemIDs.some((id) => id.startsWith('sample-')),
  );
  recompute();
  render();
  showToast(`已清除 ${samples.length} 件样例衣物`);
}

// ---------------------------------------------------------------------------
// 弹层
// ---------------------------------------------------------------------------

function openSheet(title: string, bodyHtml: string): void {
  const sheet = document.getElementById('sheet')!;
  sheet.innerHTML = `
    <div class="sheet-grab"></div>
    <div class="sheet-head">
      <h3>${escapeHtml(title)}</h3>
      <button class="btn small" data-sheet-close>关闭</button>
    </div>
    <div class="sheet-body">${bodyHtml}</div>`;
  sheet.classList.add('open');
  document.getElementById('overlay')!.classList.add('show');
}

function closeSheet(): void {
  document.getElementById('sheet')!.classList.remove('open');
  document.getElementById('overlay')!.classList.remove('show');
}

function openItemSheet(id: string): void {
  const item = state.items.find((i) => i.id === id);
  if (!item) return;

  const pairable = state.items
    .filter((i) => i.id !== id && !i.isArchived)
    .filter((i) => engine.colorScore(item, i) > 0.85)
    .slice(0, 6);

  openSheet(item.name, `
    <div class="detail-top">
      <div class="detail-thumb">
        ${item.cutout ? `<img src="${item.cutout}" alt="">` : garmentSvg(item)}
      </div>
      <div class="detail-meta">
        <div class="detail-name">${escapeHtml(item.name)}</div>
        <div class="detail-sub">${CATEGORY_NAMES[item.category]} · ${item.seasons.map((s) => SEASON_NAMES[s]).join('/')}</div>
        <div class="pills">
          <span class="pill">保暖 ${item.warmth}/5</span>
          <span class="pill">正式 ${item.formality}/5</span>
          <span class="pill info">${escapeHtml(item.mainColor.name)}</span>
        </div>
      </div>
    </div>

    <div class="section-title" style="margin-top:16px">调整</div>
    <div class="card adjust">
      ${adjustRow('品类', CATEGORY_NAMES[item.category], 'category', item.id)}
      ${adjustRow('保暖度', `${item.warmth} / 5`, 'warmth', item.id)}
      ${adjustRow('正式度', `${item.formality} / 5`, 'formality', item.id)}
    </div>

    <div class="section-title">穿着统计</div>
    <div class="stats">
      <div class="stat"><div class="v">${item.wearCount}</div><div class="l">次穿着</div></div>
      <div class="stat"><div class="v">${item.lastWornDays ?? '—'}</div><div class="l">距今天数</div></div>
      <div class="stat"><div class="v">${item.purchasePrice && item.wearCount > 0 ? '¥' + Math.round(item.purchasePrice / item.wearCount) : '—'}</div><div class="l">单次成本</div></div>
    </div>

    ${pairable.length > 0 ? `
      <div class="section-title">和这件搭</div>
      <div class="lay-row">${pairable.map((p) => `
        <div class="lay">
          <div class="lay-thumb">${p.cutout ? `<img src="${p.cutout}" alt="">` : garmentSvg(p)}</div>
          <div class="lay-name">${escapeHtml(p.name)}</div>
        </div>`).join('')}</div>` : ''}

    <div class="row-2" style="margin-top:16px">
      <button class="btn" data-item-archive="${item.id}">${item.isArchived ? '取消收纳' : '收纳'}</button>
      <button class="btn danger" data-item-delete="${item.id}">删除</button>
    </div>
  `);
}

function adjustRow(label: string, value: string, kind: string, id: string): string {
  return `
    <div class="adjust-row" data-adjust="${kind}" data-item-id="${id}">
      <span class="adjust-label">${label}</span>
      <span class="adjust-value">${escapeHtml(value)} ›</span>
    </div>`;
}

function openSlotSheet(slot: Slot): void {
  const candidates = state.items.filter((i) => i.category === slot && !i.isArchived);
  const body = candidates.length === 0
    ? `<div class="muted-note">这个槽位还没有单品，去「＋」拍一件吧。</div>`
    : candidates.map((item) => `
      <div class="picker-row" data-pick="${item.id}" data-slot="${slot}">
        <div class="picker-thumb">${item.cutout ? `<img src="${item.cutout}" alt="">` : garmentSvg(item)}</div>
        <div class="picker-meta">
          <div class="picker-name">${escapeHtml(item.name)}</div>
          <div class="picker-sub">
            <span class="dot" style="background:${colorStyle(item.mainColor)}"></span>
            ${escapeHtml(item.mainColor.name)} ${warmthDots(item.warmth)}
            <span class="pill">正式 ${item.formality}</span>
          </div>
        </div>
      </div>`).join('');
  openSheet(`选择${SLOT_NAMES[slot]}`, body);
}

function openPreview(): void {
  const picks = Object.values(slotSelection)
    .filter(Boolean)
    .map((id) => state.items.find((i) => i.id === id))
    .filter(Boolean) as ClothingItem[];
  if (picks.length < 2) { showToast('至少选 2 件单品'); return; }
  openSheet('搭配预览', `
    <div class="preview-canvas">${layoutCanvas(picks)}</div>
    <div class="muted-note" style="text-align:center">平铺合成 · 纯本地渲染</div>`);
}

// ---------------------------------------------------------------------------
// 拍照录入
// ---------------------------------------------------------------------------

interface CaptureState {
  stage: 'pick' | 'processing' | 'confirm';
  originalDataUrl: string;
  cutoutDataUrl: string | null;
  recognition: {
    name: string; category: Category; colorName: string;
    pattern: Pattern; warmth: number; formality: number;
    seasons: Season[]; styles: Style[];
  };
}

const capture: CaptureState = {
  stage: 'pick',
  originalDataUrl: '',
  cutoutDataUrl: null,
  recognition: {
    name: '', category: 'top', colorName: '灰', pattern: 'solid',
    warmth: 2, formality: 2, seasons: ['springAutumn'], styles: [],
  },
};

function openCapture(): void {
  capture.stage = 'pick';
  capture.originalDataUrl = '';
  capture.cutoutDataUrl = null;
  renderCaptureSheet();
}

function renderCaptureSheet(): void {
  if (capture.stage === 'pick') {
    openSheet('拍照录入', `
      <div class="capture-intro">
        <div class="capture-icon">◎</div>
        <div class="capture-title">把衣服放平，光线均匀</div>
        <div class="capture-text">尽量用纯色背景，抠图效果会更好。<br>拍完自动识别品类、颜色和保暖度。</div>
      </div>
      <div class="capture-actions">
        <label class="btn primary big">
          拍照 / 选择照片
          <input type="file" id="photoInput" accept="image/*" capture="environment" hidden>
        </label>
        <div class="muted-note">照片只在本机处理，不会上传</div>
      </div>`);
    const input = document.getElementById('photoInput') as HTMLInputElement;
    input.onchange = () => {
      const file = input.files?.[0];
      if (file) void handlePhoto(file);
    };
  } else if (capture.stage === 'processing') {
    openSheet('识别中', `
      <div class="processing">
        <div class="process-thumb">
          <img src="${capture.originalDataUrl}" alt="">
          <div class="scanline"></div>
        </div>
        <div class="process-title">正在识别…</div>
        <div class="process-sub">全部在本机完成，照片不会上传</div>
      </div>`);
  } else {
    const r = capture.recognition;
    openSheet('确认识别结果', `
      <div class="detail-top">
        <div class="detail-thumb">
          ${capture.cutoutDataUrl
            ? `<img src="${capture.cutoutDataUrl}" alt="">`
            : `<img src="${capture.originalDataUrl}" alt="">`}
        </div>
        <div class="detail-meta">
          <div class="detail-name">${escapeHtml(r.name || '新单品')}</div>
          <div class="detail-sub">抠图完成 · 已识别为${CATEGORY_NAMES[r.category]}</div>
          <span class="pill ok">本地识别</span>
        </div>
      </div>

      <div class="section-title" style="margin-top:16px">确认或修改</div>
      <div class="card adjust">
        ${adjustRow('名称', r.name || '新单品', 'name', '')}
        ${adjustRow('品类', CATEGORY_NAMES[r.category], 'category', '')}
        ${adjustRow('主色', r.colorName, 'color', '')}
        ${adjustRow('图案', PATTERN_NAMES[r.pattern], 'pattern', '')}
        ${adjustRow('保暖度', `${r.warmth} / 5`, 'warmth', '')}
        ${adjustRow('正式度', `${r.formality} / 5`, 'formality', '')}
        ${adjustRow('季节', r.seasons.map((s) => SEASON_NAMES[s]).join('/'), 'season', '')}
      </div>

      <div class="muted-note" style="margin-top:12px">
        保暖度与正式度由本地算法预填，改过的字段会永久保留，不会被下次识别覆盖。
      </div>

      <div class="row-2" style="margin-top:16px">
        <button class="btn" data-capture="retake">重拍</button>
        <button class="btn primary" data-capture="save">确认入库</button>
      </div>`);
  }
}

async function handlePhoto(file: File): Promise<void> {
  capture.stage = 'processing';
  capture.originalDataUrl = await readAsDataURL(file);
  renderCaptureSheet();

  try {
    const bitmap = await loadImage(file);
    const imageData = toImageDataLocal(bitmap);
    const result = cutout(imageData);

    // 用抠图结果提取颜色与属性
    const colorInfo = extractMainColor(imageData);
    const colorName = nearestColorName(colorInfo.red, colorInfo.green, colorInfo.blue);
    const pattern = detectPattern(imageData);
    const warmth = estimateWarmth(imageData);
    const formality = estimateFormality(imageData, pattern);

    capture.cutoutDataUrl = result.dataUrl;
    capture.recognition = {
      name: `${colorName}${categoryGuess(warmth)}`,
      category: categoryGuessCategory(warmth, formality),
      colorName,
      pattern,
      warmth,
      formality,
      seasons: guessSeasons(warmth),
      styles: guessStyles(formality),
    };
  } catch {
    // 识别失败也不阻塞，让用户手动填
    capture.cutoutDataUrl = null;
    capture.recognition = {
      name: '新单品', category: 'top', colorName: '灰', pattern: 'solid',
      warmth: 2, formality: 2, seasons: ['springAutumn'], styles: [],
    };
  }

  capture.stage = 'confirm';
  renderCaptureSheet();
}

/** 根据保暖度推测品类名。 */
function categoryGuess(warmth: number): string {
  if (warmth >= 4) return '厚外套';
  if (warmth === 3) return '针织衫';
  return '上衣';
}

function categoryGuessCategory(warmth: number, formality: number): Category {
  if (warmth >= 4) return 'outer';
  if (warmth === 3) return 'mid';
  if (formality >= 4) return 'mid';
  return 'inner';
}

function guessSeasons(warmth: number): Season[] {
  if (warmth >= 4) return ['winter'];
  if (warmth === 3) return ['springAutumn', 'winter'];
  return ['springAutumn', 'summer'];
}

function guessStyles(formality: number): Style[] {
  if (formality >= 4) return ['commute', 'minimal'];
  if (formality === 3) return ['minimal'];
  return ['casual'];
}

function readAsDataURL(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

/** 单品详情的调整面板：点一行切换到下一个候选值。 */
async function cycleAdjust(kind: string, itemId: string): Promise<void> {
  const item = state.items.find((i) => i.id === itemId);
  if (!item) return;

  let updated: ClothingItem = { ...item };

  switch (kind) {
    case 'category': {
      const idx = ALL_CATEGORIES.indexOf(item.category);
      updated.category = ALL_CATEGORIES[(idx + 1) % ALL_CATEGORIES.length];
      break;
    }
    case 'warmth':
      updated.warmth = (item.warmth % 5) + 1;
      break;
    case 'formality':
      updated.formality = (item.formality % 5) + 1;
      break;
    default:
      return;
  }

  updated.userEdited = true;
  await store.putItem(updated);
  const idx = state.items.findIndex((i) => i.id === itemId);
  if (idx >= 0) state.items[idx] = updated;
  recompute();
  openItemSheet(itemId);
}

/** 确认弹窗里的调整：循环切换候选值。 */
function cycleCaptureAdjust(kind: string): void {
  const r = capture.recognition;
  switch (kind) {
    case 'category': {
      const idx = ALL_CATEGORIES.indexOf(r.category);
      r.category = ALL_CATEGORIES[(idx + 1) % ALL_CATEGORIES.length];
      break;
    }
    case 'color': {
      const idx = COLOR_PALETTE.findIndex((c) => c.name === r.colorName);
      r.colorName = COLOR_PALETTE[(idx + 1) % COLOR_PALETTE.length].name;
      break;
    }
    case 'pattern': {
      const idx = ALL_PATTERNS.indexOf(r.pattern);
      r.pattern = ALL_PATTERNS[(idx + 1) % ALL_PATTERNS.length];
      break;
    }
    case 'warmth':
      r.warmth = (r.warmth % 5) + 1;
      break;
    case 'formality':
      r.formality = (r.formality % 5) + 1;
      break;
    case 'season': {
      const idx = ALL_SEASONS.indexOf(r.seasons[0]);
      r.seasons = [ALL_SEASONS[(idx + 1) % ALL_SEASONS.length]];
      break;
    }
    default:
      return;
  }
  renderCaptureSheet();
}

async function saveCaptured(): Promise<void> {
  const r = capture.recognition;
  const { r: red, g: green, b: blue } = hexToRgb(
    COLOR_PALETTE.find((c) => c.name === r.colorName)?.hex ?? '#8E8E93',
  )!;

  const item: ClothingItem = {
    id: `item-${Date.now()}`,
    name: r.name || '新单品',
    category: r.category,
    mainColor: { name: r.colorName, red, green, blue },
    secondaryColors: [],
    pattern: r.pattern,
    warmth: r.warmth,
    formality: r.formality,
    seasons: r.seasons,
    styles: r.styles,
    wearCount: 0,
    lastWornDays: null,
    cutout: capture.cutoutDataUrl ?? undefined,
    original: capture.originalDataUrl,
    aiConfidence: 0.75,
    userEdited: false,
    isArchived: false,
    createdAt: new Date().toISOString(),
  };

  await store.putItem(item);
  state.items.push(item);
  recompute();
  closeSheet();
  state.tab = 'closet';
  render();
  showToast('已入库，衣橱 +1');
}

// ---------------------------------------------------------------------------
// 启动
// ---------------------------------------------------------------------------

function bindSheetEvents(): void {
  document.getElementById('overlay')!.addEventListener('click', closeSheet);

  document.getElementById('sheet')!.addEventListener('click', async (e) => {
    const target = e.target as HTMLElement;

    if (target.closest('[data-sheet-close]')) { closeSheet(); return; }

    const pick = target.closest('[data-pick]') as HTMLElement | null;
    if (pick) {
      const slot = pick.dataset.slot as Slot;
      const id = pick.dataset.pick!;
      slotSelection[slot] = slotSelection[slot] === id ? undefined : id;
      if (slotSelection[slot] === undefined) delete slotSelection[slot];
      closeSheet();
      render();
      return;
    }

    const adjust = target.closest('[data-adjust]') as HTMLElement | null;
    if (adjust) {
      const kind = adjust.dataset.adjust!;
      const itemId = adjust.dataset.itemId!;
      if (itemId) await cycleAdjust(kind, itemId);
      else cycleCaptureAdjust(kind);
      return;
    }

    const archive = target.closest('[data-item-archive]') as HTMLElement | null;
    if (archive) {
      const item = state.items.find((i) => i.id === archive.dataset.itemArchive);
      if (item) {
        const updated = { ...item, isArchived: !item.isArchived, userEdited: true };
        await store.putItem(updated);
        const idx = state.items.findIndex((i) => i.id === item.id);
        if (idx >= 0) state.items[idx] = updated;
        recompute();
        closeSheet();
        render();
        showToast(updated.isArchived ? '已收纳' : '已取消收纳');
      }
      return;
    }

    const del = target.closest('[data-item-delete]') as HTMLElement | null;
    if (del) {
      const id = del.dataset.itemDelete!;
      await store.deleteItem(id);
      state.items = state.items.filter((i) => i.id !== id);
      recompute();
      closeSheet();
      render();
      showToast('已删除');
      return;
    }

    const captureAction = target.closest('[data-capture]') as HTMLElement | null;
    if (captureAction) {
      const action = captureAction.dataset.capture!;
      if (action === 'retake') { openCapture(); }
      else if (action === 'save') { await saveCaptured(); }
      return;
    }
  });
}

async function main(): Promise<void> {
  await loadAll();
  render();
  bindEvents();
  bindSheetEvents();
  await refreshWeather();
  render();

  // 注册 Service Worker，实现离线可用
  if ('serviceWorker' in navigator) {
    try {
      await navigator.serviceWorker.register('./sw.js');
    } catch { /* 忽略 */ }
  }

  // iOS 上「添加到主屏幕」的提示
  const isStandalone = window.matchMedia('(display-mode: standalone)').matches;
  const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent);
  if (!isStandalone && isIOS && !localStorage.getItem('installHintShown')) {
    setTimeout(() => {
      localStorage.setItem('installHintShown', '1');
      showToast('点底部「分享」→「添加到主屏幕」，可像 App 一样全屏使用');
    }, 2500);
  }
}

void main();
