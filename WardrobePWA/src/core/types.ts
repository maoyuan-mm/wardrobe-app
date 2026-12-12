/**
 * 衣橱 App —— 核心类型定义。
 *
 * 这一层与 UI 完全解耦，可独立测试。
 * 算法逻辑严格对应 iOS 版的 Wardrobe/Core/OutfitEngine.swift，
 * 两边的行为由 Wardrobe/Tools/verify_consistency.py 保证一致。
 */

// ---------------------------------------------------------------------------
// 枚举
// ---------------------------------------------------------------------------

/** 品类，同时决定在搭配中占据哪个槽位。 */
export type Category =
  | 'top' | 'inner' | 'mid' | 'outer' | 'bottom'
  | 'dress' | 'shoes' | 'bag' | 'accessory';

/** 搭配中的位置，一套搭配里每个槽位最多一件。 */
export type Slot =
  | 'inner' | 'mid' | 'outer' | 'bottom'
  | 'dress' | 'shoes' | 'bag' | 'accessory';

export type Season = 'springAutumn' | 'summer' | 'winter';

export type Occasion = 'commute' | 'casual' | 'date' | 'sport' | 'formal' | 'travel';

export type Pattern = 'solid' | 'stripe' | 'check' | 'graphic' | 'letter' | 'other';

export type Style =
  | 'minimal' | 'casual' | 'sporty'
  | 'sweet' | 'street' | 'commute' | 'retro';

export const CATEGORY_NAMES: Record<Category, string> = {
  top: '上装', inner: '内搭', mid: '中层', outer: '外层',
  bottom: '下装', dress: '连衣裙', shoes: '鞋履',
  bag: '包袋', accessory: '配饰',
};

export const SLOT_NAMES: Record<Slot, string> = {
  inner: '内搭', mid: '中层', outer: '外层', bottom: '下装',
  dress: '连衣裙', shoes: '鞋履', bag: '包袋', accessory: '配饰',
};

export const SEASON_NAMES: Record<Season, string> = {
  springAutumn: '春秋', summer: '夏', winter: '冬',
};

export const OCCASION_NAMES: Record<Occasion, string> = {
  commute: '通勤', casual: '休闲', date: '约会',
  sport: '运动', formal: '正式', travel: '旅行',
};

export const PATTERN_NAMES: Record<Pattern, string> = {
  solid: '纯色', stripe: '条纹', check: '格纹',
  graphic: '印花', letter: '字母', other: '其他',
};

export const STYLE_NAMES: Record<Style, string> = {
  minimal: '简约', casual: '休闲', sporty: '运动',
  sweet: '甜美', street: '街头', commute: '通勤', retro: '复古',
};

export const ALL_CATEGORIES: Category[] = [
  'top', 'inner', 'mid', 'outer', 'bottom', 'dress', 'shoes', 'bag', 'accessory',
];
export const ALL_SEASONS: Season[] = ['springAutumn', 'summer', 'winter'];
export const ALL_OCCASIONS: Occasion[] = [
  'commute', 'casual', 'date', 'sport', 'formal', 'travel',
];
export const ALL_PATTERNS: Pattern[] = [
  'solid', 'stripe', 'check', 'graphic', 'letter', 'other',
];
export const ALL_STYLES: Style[] = [
  'minimal', 'casual', 'sporty', 'sweet', 'street', 'commute', 'retro',
];

/** 场合的目标正式度 1–5。 */
export const OCCASION_FORMALITY: Record<Occasion, number> = {
  sport: 1, casual: 2, travel: 2, date: 3, commute: 4, formal: 5,
};

/** 图案的"张扬程度"，用于两件单品同穿时的冲突判定。 */
export const PATTERN_BOLDNESS: Record<Pattern, number> = {
  solid: 0, stripe: 1, check: 1, graphic: 2, letter: 2, other: 1,
};

// ---------------------------------------------------------------------------
// 颜色
// ---------------------------------------------------------------------------

export interface ColorTag {
  name: string;
  /** sRGB 分量 0–1 */
  red: number;
  green: number;
  blue: number;
}

export const COLOR_PALETTE: Array<{ name: string; hex: string }> = [
  { name: '白', hex: '#FFFFFF' }, { name: '米白', hex: '#F2EFE9' },
  { name: '浅灰', hex: '#D6D6D8' }, { name: '中灰', hex: '#8E8E93' },
  { name: '深灰', hex: '#4A4A4F' }, { name: '黑', hex: '#1C1C1E' },
  { name: '米', hex: '#E3D3B6' }, { name: '驼', hex: '#C19A6B' },
  { name: '卡其', hex: '#BDA47C' }, { name: '棕', hex: '#6F4E37' },
  { name: '藏青', hex: '#2E3A54' }, { name: '深蓝', hex: '#3C4D6B' },
  { name: '雾蓝', hex: '#7D9BC0' }, { name: '天蓝', hex: '#A9CBE3' },
  { name: '牛仔蓝', hex: '#6D8BAB' }, { name: '军绿', hex: '#6B7250' },
  { name: '橄榄绿', hex: '#8A8B5C' }, { name: '薄荷绿', hex: '#A8C8BA' },
  { name: '酒红', hex: '#7E2B35' }, { name: '正红', hex: '#B8443C' },
  { name: '橘', hex: '#D07B3F' }, { name: '芥黄', hex: '#C9A227' },
  { name: '米黄', hex: '#E8CE8E' }, { name: '粉', hex: '#E0A8A4' },
  { name: '裸粉', hex: '#E8C4B8' }, { name: '紫', hex: '#6B5B8E' },
  { name: '香芋紫', hex: '#B6A8C9' },
];

export function hexToRgb(hex: string): { r: number; g: number; b: number } | null {
  let s = hex.trim().replace(/^#/, '');
  if (s.length === 3) {
    s = s.split('').map((c) => c + c).join('');
  }
  if (s.length !== 6) return null;
  const v = parseInt(s, 16);
  if (Number.isNaN(v)) return null;
  return { r: ((v >> 16) & 0xff) / 255, g: ((v >> 8) & 0xff) / 255, b: (v & 0xff) / 255 };
}

export function rgbToHex(r: number, g: number, b: number): string {
  const to = (x: number) =>
    Math.max(0, Math.min(255, Math.round(x * 255))).toString(16).padStart(2, '0');
  return `#${to(r)}${to(g)}${to(b)}`.toUpperCase();
}

export function rgbToHsl(r: number, g: number, b: number) {
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const delta = max - min;
  const l = (max + min) / 2;
  if (delta === 0) return { h: 0, s: 0, l };
  const s = delta / (1 - Math.abs(2 * l - 1));
  let h: number;
  if (max === r) h = 60 * (((g - b) / delta) % 6);
  else if (max === g) h = 60 * ((b - r) / delta + 2);
  else h = 60 * ((r - g) / delta + 4);
  if (h < 0) h += 360;
  return { h, s, l };
}

/** 中性色判定。阈值与 iOS 版 ColorTag.isNeutral 保持一致。 */
export function isNeutral(tag: ColorTag): boolean {
  const { h, s, l } = rgbToHsl(tag.red, tag.green, tag.blue);
  if (s < 0.18) return true;
  if (l > 0.92) return true;
  if (l < 0.12) return true;
  if (s < 0.42 && l > 0.55 && l < 0.85 && (h < 60 || h > 330)) return true;
  return false;
}

/** 从 RGB 反查最接近的调色板颜色名。 */
export function nearestColorName(r: number, g: number, b: number): string {
  let best = { name: '未知', dist: Infinity };
  for (const entry of COLOR_PALETTE) {
    const c = hexToRgb(entry.hex)!;
    const d = Math.hypot(r - c.r, g - c.g, b - c.b);
    if (d < best.dist) best = { name: entry.name, dist: d };
  }
  return best.dist < 0.22 ? best.name : rgbToHex(r, g, b);
}

// ---------------------------------------------------------------------------
// 数据模型
// ---------------------------------------------------------------------------

export interface ClothingItem {
  id: string;
  name: string;
  category: Category;
  mainColor: ColorTag;
  secondaryColors: ColorTag[];
  pattern: Pattern;
  /** 保暖度 1–5 */
  warmth: number;
  /** 正式度 1–5 */
  formality: number;
  seasons: Season[];
  styles: Style[];
  material?: string;
  brand?: string;
  purchasePrice?: number;
  purchaseDate?: string;
  wearCount: number;
  /** 距上次穿着的天数，null = 从未穿过 */
  lastWornDays: number | null;
  /** 抠图后的透明 PNG（data URL），无照片时为 null */
  cutout?: string;
  /** 原始照片（data URL） */
  original?: string;
  /** AI 识别置信度 0–1 */
  aiConfidence?: number;
  /** 用户是否手工修改过 */
  userEdited: boolean;
  isArchived: boolean;
  createdAt: string;
}

export interface Outfit {
  id: string;
  name: string;
  itemIDs: string[];
  occasion: Occasion;
  rating?: number;
  createdAt: string;
  isFavorite: boolean;
}

export interface WearLog {
  id: string;
  date: string;
  itemIDs: string[];
  apparentTempC?: number;
  weatherCode?: number;
  note?: string;
}

export interface OutfitProposal {
  id: string;
  items: ClothingItem[];
  score: number;
  totalWarmth: number;
  reasons: string[];
}

export interface MissingHint {
  id: string;
  slot: Slot;
  requiredWarmth?: number;
  message: string;
}

export type RecommendationOutcome =
  | { kind: 'proposals'; proposals: OutfitProposal[] }
  | { kind: 'missing'; hints: MissingHint[] }
  | { kind: 'partial'; proposals: OutfitProposal[]; hints: MissingHint[] };

export interface WeatherContext {
  apparentTemp: number;
  airTemp: number;
  humidity: number;
  precipitation: number;
  precipitationProbability: number;
  weatherCode: number;
  windSpeed: number;
  windGusts: number;
  uvIndex: number;
  locationName: string;
  timestamp: number;
}

export function defaultWeather(temp: number): WeatherContext {
  return {
    apparentTemp: temp, airTemp: temp, humidity: 50,
    precipitation: 0, precipitationProbability: 0, weatherCode: 0,
    windSpeed: 0, windGusts: 0, uvIndex: 0,
    locationName: '', timestamp: Date.now(),
  };
}
