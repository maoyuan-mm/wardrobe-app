/**
 * 一致性探针：把引擎在各个场景下的输出打印成 JSON，
 * 供 Python 侧的 verify_ts_consistency.py 逐项比对。
 *
 * 运行：node dist/scripts/probe.js
 */

import { OutfitEngine } from '../core/engine.js';
import {
  type ClothingItem, type Category, type Season, type Pattern,
  COLOR_PALETTE, hexToRgb, defaultWeather,
} from '../core/types.js';

const paletteMap = new Map(COLOR_PALETTE.map((c) => [c.name, c.hex]));

function color(name: string) {
  const { r, g, b } = hexToRgb(paletteMap.get(name)!)!;
  return { name, red: r, green: g, blue: b };
}

let seq = 0;
function mk(
  name: string, category: Category, colorName: string,
  warmth: number, formality: number, seasons: Season[],
  worn: number, lastWorn: number | null, price?: number, pattern: Pattern = 'solid',
): ClothingItem {
  seq += 1;
  return {
    id: `i${seq}`, name, category, mainColor: color(colorName),
    secondaryColors: [], pattern, warmth, formality, seasons, styles: [],
    purchasePrice: price, wearCount: worn, lastWornDays: lastWorn,
    userEdited: false, isArchived: false, createdAt: '2026-01-01T00:00:00.000Z',
  };
}

function sampleCloset(): ClothingItem[] {
  seq = 0;
  return [
    mk('白色棉质T恤', 'inner', '米白', 1, 1, ['springAutumn', 'summer'], 7, 2, 89),
    mk('黑色修身长袖', 'inner', '黑', 2, 2, ['springAutumn'], 11, 1, 159),
    mk('米白短袖T恤', 'inner', '米白', 1, 2, ['summer'], 5, 7, 99),
    mk('藏青短袖polo', 'inner', '藏青', 1, 4, ['summer'], 4, 13, 239),
    mk('白色衬衫', 'mid', '白', 2, 4, ['springAutumn'], 6, 3, 399),
    mk('蓝色牛津衬衫', 'mid', '雾蓝', 2, 4, ['springAutumn'], 4, 8, 359),
    mk('米色针织衫', 'mid', '米', 3, 3, ['springAutumn'], 9, 4, 289),
    mk('灰色卫衣', 'mid', '中灰', 3, 1, ['springAutumn', 'winter'], 16, 3, 299),
    mk('藏青西装外套', 'outer', '藏青', 3, 5, ['springAutumn'], 2, 21, 899),
    mk('卡其长风衣', 'outer', '卡其', 4, 3, ['springAutumn'], 5, 12, 1299),
    mk('黑色短款羽绒服', 'outer', '黑', 5, 2, ['winter'], 14, 6, 1599),
    mk('黑色轻薄羽绒服', 'outer', '黑', 4, 2, ['winter', 'springAutumn'], 9, 16, 1099),
    mk('米色羊毛大衣', 'outer', '驼', 4, 4, ['winter'], 6, 29, 1899),
    mk('牛仔外套', 'outer', '牛仔蓝', 3, 2, ['springAutumn'], 8, 17, 499),
    mk('浅蓝直筒牛仔裤', 'bottom', '天蓝', 2, 3, ['springAutumn', 'summer'], 12, 2, 399),
    mk('深蓝紧身牛仔裤', 'bottom', '深蓝', 2, 3, ['springAutumn'], 6, 9, 429),
    mk('黑色西装裤', 'bottom', '黑', 2, 5, ['springAutumn'], 4, 14, 499),
    mk('卡其工装裤', 'bottom', '卡其', 2, 2, ['springAutumn'], 10, 5, 359),
    mk('黑色百褶半裙', 'bottom', '黑', 2, 4, ['springAutumn'], 3, 26, 349),
    mk('米色A字半裙', 'bottom', '米', 2, 3, ['springAutumn', 'summer'], 7, 11, 329),
    mk('碎花连衣裙', 'dress', '粉', 2, 3, ['summer'], 5, 34, 599),
    mk('黑色小方包', 'bag', '黑', 1, 5, ['springAutumn'], 20, 1, 1299),
    mk('棕色托特包', 'bag', '棕', 1, 3, ['springAutumn'], 18, 2, 699),
    mk('白色小白鞋', 'shoes', '白', 2, 3, ['springAutumn', 'summer'], 30, 1, 549),
    mk('黑色切尔西靴', 'shoes', '黑', 4, 4, ['springAutumn', 'winter'], 13, 4, 899),
    mk('米色乐福鞋', 'shoes', '米', 2, 5, ['springAutumn'], 2, 63, 799),
    mk('灰色运动鞋', 'shoes', '中灰', 3, 1, ['springAutumn'], 22, 3, 459),
    mk('棕色雪地靴', 'shoes', '棕', 5, 3, ['winter'], 11, 10, 799),
    mk('灰色羊毛围巾', 'accessory', '中灰', 3, 3, ['winter', 'springAutumn'], 17, 5, 199),
  ];
}

const engine = new OutfitEngine();

function recommend(temp: number, occasion: any, closet = sampleCloset(), recent = new Set<string>()) {
  return engine.recommend({
    closet,
    weather: defaultWeather(temp),
    occasion,
    recentlyWornItemIDs: recent,
  });
}

function serialize(outcome: any) {
  if (outcome.kind === 'missing') {
    return { proposals: [], hints: outcome.hints.map((h: any) => h.slot) };
  }
  return {
    proposals: outcome.proposals.map((p: any) => ({
      names: p.items.map((i: any) => i.name),
      warmth: p.totalWarmth,
      score: p.score,
    })),
    hints: (outcome.hints ?? []).map((h: any) => h.slot),
  };
}

const out: any = {};

// 分档
out.slots = {};
out.bands = {};
for (const t of [35, 30, 28, 26, 22, 20, 18, 15, 12, 10, 8, 5, 2, 0, -3, -8]) {
  out.slots[String(t)] = engine.slotsForTemp(t);
  out.bands[String(t)] = engine.targetBand(t);
}

// 配色
function colorItem(name: string, hexStr: string, pattern: Pattern = 'solid') {
  const { r, g, b } = hexToRgb(hexStr)!;
  return {
    id: 'x', name: 'x', category: 'top' as Category,
    mainColor: { name, red: r, green: g, blue: b },
    secondaryColors: [], pattern, warmth: 2, formality: 2,
    seasons: ['springAutumn' as Season], styles: [],
    wearCount: 0, lastWornDays: null, userEdited: false,
    isArchived: false, createdAt: '2026-01-01T00:00:00.000Z',
  };
}
const hexMap = new Map(COLOR_PALETTE.map((c) => [c.name, c.hex]));
out.colorScores = {};
for (const [a, b] of [
  ['白', '正红'], ['白', '深蓝'], ['深蓝', '深蓝'], ['深蓝', '芥黄'],
  ['深蓝', '藏青'], ['黑', '浅灰'], ['米', '卡其'], ['正红', '薄荷绿'],
]) {
  out.colorScores[`${a}|${b}`] = engine.colorScore(
    colorItem(a, hexMap.get(a)!), colorItem(b, hexMap.get(b)!),
  );
}
out.patternScores = {
  'stripe+check': engine.colorScore(
    colorItem('深蓝', hexMap.get('深蓝')!, 'stripe'),
    colorItem('正红', hexMap.get('正红')!, 'check'),
  ),
};

// 推荐结果
out.recommendations = {};
for (const t of [30, 22, 18, 12, 8, 2, -3]) {
  for (const occ of ['commute', 'casual', 'date']) {
    out.recommendations[`${t}|${occ}`] = serialize(recommend(t, occ as any));
  }
}

// 冷启动
{
  const stripped = sampleCloset().filter(
    (i) => !(i.category === 'outer' && i.warmth >= 4),
  );
  out.coldStart = serialize(recommend(2, 'commute', stripped));
}

// 去重
{
  const first = recommend(18, 'commute');
  const recent = new Set<string>(
    ((first as any).proposals[0].items as any[]).map((i: any) => i.id as string),
  );
  out.afterRecentlyWorn = serialize(recommend(18, 'commute', sampleCloset(), recent));
}

process.stdout.write(JSON.stringify(out));
