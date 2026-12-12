/**
 * 规则引擎测试。
 *
 * 用 Node 内置的 test runner，无需任何测试框架依赖。
 * 运行：node --test src/core/*.test.js
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { OutfitEngine } from './engine.js';
import {
  type ClothingItem, type Occasion, type Season, type Category, type Pattern,
  COLOR_PALETTE, hexToRgb, nearestColorName, isNeutral,
  OCCASION_FORMALITY, defaultWeather,
} from './types.js';

// ---------------------------------------------------------------------------
// 测试数据
// ---------------------------------------------------------------------------

const paletteMap = new Map(COLOR_PALETTE.map((c) => [c.name, c.hex]));

function color(name: string) {
  const hex = paletteMap.get(name)!;
  const { r, g, b } = hexToRgb(hex)!;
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
    id: `i${seq}`,
    name,
    category,
    mainColor: color(colorName),
    secondaryColors: [],
    pattern,
    warmth,
    formality,
    seasons,
    styles: [],
    purchasePrice: price,
    wearCount: worn,
    lastWornDays: lastWorn,
    userEdited: false,
    isArchived: false,
    createdAt: new Date(2026, 0, 1).toISOString(),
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

function recommend(temp: number, occasion: Occasion = 'commute', closet = sampleCloset(), recent = new Set<string>()) {
  return engine.recommend({
    closet,
    weather: defaultWeather(temp),
    occasion,
    recentlyWornItemIDs: recent,
  });
}

// ---------------------------------------------------------------------------
// 温度区间全覆盖
// ---------------------------------------------------------------------------

test('全温度区间都能给出 3 套方案', () => {
  const closet = sampleCloset();
  for (const temp of [35, 30, 28, 26, 22, 20, 18, 15, 12, 10, 8, 5, 2, 0, -3, -8]) {
    const out = recommend(temp, 'commute', closet);
    assert.equal(out.kind, 'proposals', `${temp}℃ 返回了 ${out.kind}`);
    if (out.kind === 'proposals') {
      assert.ok(out.proposals.length >= 3, `${temp}℃ 只给出 ${out.proposals.length} 套`);
    }
  }
});

test('保暖度落在目标区间内', () => {
  const closet = sampleCloset();
  for (const temp of [35, 30, 26, 20, 18, 12, 8, 5, 2, -3]) {
    const [lo, hi] = engine.targetBand(temp);
    const out = recommend(temp, 'commute', closet);
    if (out.kind === 'proposals') {
      for (const p of out.proposals) {
        assert.ok(
          p.totalWarmth >= lo - 1 && p.totalWarmth <= hi + 1,
          `${temp}℃ 的方案保暖 ${p.totalWarmth} 超出区间 ${lo}-${hi}`,
        );
      }
    }
  }
});

test('低温时不会出现夏季单品', () => {
  const closet = sampleCloset();
  for (const temp of [8, 5, 2, 0, -3, -8]) {
    const out = recommend(temp, 'commute', closet);
    if (out.kind === 'proposals') {
      for (const p of out.proposals) {
        for (const item of p.items) {
          assert.ok(
            item.seasons.includes('winter') || item.seasons.includes('springAutumn'),
            `${temp}℃ 的方案里混入了 ${item.name}`,
          );
        }
      }
    }
  }
});

test('高温时不会出现冬季单品', () => {
  const closet = sampleCloset();
  for (const temp of [35, 30, 28, 26]) {
    const out = recommend(temp, 'commute', closet);
    if (out.kind === 'proposals') {
      for (const p of out.proposals) {
        for (const item of p.items) {
          assert.ok(
            item.seasons.includes('summer') || item.seasons.includes('springAutumn'),
            `${temp}℃ 的方案里混入了 ${item.name}`,
          );
        }
      }
    }
  }
});

// ---------------------------------------------------------------------------
// 冷启动
// ---------------------------------------------------------------------------

test('缺少冬季外套时诚实提示，不硬凑方案', () => {
  const stripped = sampleCloset().filter(
    (i) => !(i.category === 'outer' && i.warmth >= 4),
  );
  const out = recommend(2, 'commute', stripped);
  assert.equal(out.kind, 'missing');
  if (out.kind === 'missing') {
    assert.ok(out.hints.length > 0);
    assert.ok(out.hints.some((h) => h.slot === 'outer'));
  }
});

test('缺少内搭时提示缺件', () => {
  const stripped = sampleCloset().filter((i) => i.category !== 'inner');
  const out = recommend(18, 'commute', stripped);
  assert.equal(out.kind, 'missing');
  if (out.kind === 'missing') {
    assert.ok(out.hints.some((h) => h.slot === 'inner'));
  }
});

// ---------------------------------------------------------------------------
// 去重
// ---------------------------------------------------------------------------

test('最近穿过的组合评分下降', () => {
  const closet = sampleCloset();
  const first = recommend(18, 'commute', closet);
  assert.equal(first.kind, 'proposals');
  if (first.kind !== 'proposals') return;
  const top = first.proposals[0];
  const worn = new Set(top.items.map((i) => i.id));
  const second = recommend(18, 'commute', closet, worn);
  if (second.kind === 'proposals') {
    assert.ok(second.proposals[0].score <= top.score, '最近穿过的组合应降权');
  }
});

test('三套方案穿不同的外层', () => {
  const closet = sampleCloset();
  const out = recommend(8, 'commute', closet);
  if (out.kind === 'proposals') {
    const outers = out.proposals
      .map((p) => p.items.find((i) => i.category === 'outer')?.id)
      .filter(Boolean);
    assert.equal(new Set(outers).size, outers.length, '外层应互不相同');
  }
});

// ---------------------------------------------------------------------------
// 场合
// ---------------------------------------------------------------------------

test('不同场合给出不同正式度', () => {
  const closet = sampleCloset();
  const avg = (occ: Occasion) => {
    const out = recommend(18, occ, closet);
    if (out.kind !== 'proposals') return 0;
    const items = out.proposals[0].items;
    return items.reduce((s, i) => s + i.formality, 0) / items.length;
  };
  assert.ok(avg('formal') > avg('sport'), '正式场合的正式度应高于运动场合');
});

// ---------------------------------------------------------------------------
// 槽位与区间
// ---------------------------------------------------------------------------

test('槽位随温度变化', () => {
  assert.deepEqual(engine.slotsForTemp(30), ['inner', 'bottom']);
  assert.deepEqual(engine.slotsForTemp(18), ['inner', 'mid', 'bottom']);
  assert.deepEqual(engine.slotsForTemp(8), ['inner', 'mid', 'outer', 'bottom']);
  assert.deepEqual(engine.slotsForTemp(-5), ['inner', 'mid', 'outer', 'bottom']);
});

test('目标保暖是区间且随温度下降而升高', () => {
  const hot = engine.targetBand(30);
  const warm = engine.targetBand(18);
  const cold = engine.targetBand(2);
  assert.ok(hot[0] < warm[0]);
  assert.ok(warm[0] < cold[0]);
  assert.ok(hot[1] < cold[1]);
});

// ---------------------------------------------------------------------------
// 配色算法
// ---------------------------------------------------------------------------

test('中性色与任何颜色都和谐', () => {
  const white = mk('白T', 'top', '白', 2, 2, ['springAutumn'], 0, null);
  const red = mk('红裙', 'dress', '正红', 2, 2, ['springAutumn'], 0, null);
  const blue = mk('蓝裤', 'bottom', '深蓝', 2, 2, ['springAutumn'], 0, null);
  assert.equal(engine.colorScore(white, red), 1);
  assert.equal(engine.colorScore(white, blue), 1);
});

test('同色最和谐', () => {
  const a = mk('A', 'top', '深蓝', 2, 2, ['springAutumn'], 0, null);
  const b = mk('B', 'top', '深蓝', 2, 2, ['springAutumn'], 0, null);
  const c = mk('C', 'top', '正红', 2, 2, ['springAutumn'], 0, null);
  assert.ok(engine.colorScore(a, b) > engine.colorScore(a, c));
});

test('撞色扣分', () => {
  const a = mk('A', 'top', '深蓝', 2, 2, ['springAutumn'], 0, null);
  const clash = mk('B', 'top', '芥黄', 2, 2, ['springAutumn'], 0, null);
  const same = mk('C', 'top', '藏青', 2, 2, ['springAutumn'], 0, null);
  assert.ok(engine.colorScore(a, clash) < engine.colorScore(a, same));
});

test('条纹配格纹大幅扣分', () => {
  const stripe = mk('条纹', 'top', '深蓝', 2, 2, ['springAutumn'], 0, null, undefined, 'stripe');
  const check = mk('格纹', 'top', '正红', 2, 2, ['springAutumn'], 0, null, undefined, 'check');
  const plain = mk('纯色', 'top', '正红', 2, 2, ['springAutumn'], 0, null, undefined, 'solid');
  assert.ok(engine.colorScore(stripe, check) < engine.colorScore(stripe, plain));
});

// ---------------------------------------------------------------------------
// 模型
// ---------------------------------------------------------------------------

test('十六进制颜色能被识别', () => {
  const { r, g, b } = hexToRgb('#B8443C')!;
  assert.ok(Math.abs(r - 0xb8 / 255) < 0.001);
  assert.ok(Math.abs(g - 0x44 / 255) < 0.001);
  assert.ok(Math.abs(b - 0x3c / 255) < 0.001);
});

test('中性色识别正确', () => {
  assert.ok(isNeutral({ name: '白', red: 1, green: 1, blue: 1 }));
  assert.ok(isNeutral({ name: '黑', red: 0.11, green: 0.11, blue: 0.12 }));
  assert.ok(!isNeutral({ name: '红', red: 0.72, green: 0.27, blue: 0.24 }));
});

test('场合目标正式度符合预期', () => {
  assert.equal(OCCASION_FORMALITY.sport, 1);
  assert.equal(OCCASION_FORMALITY.casual, 2);
  assert.equal(OCCASION_FORMALITY.commute, 4);
  assert.equal(OCCASION_FORMALITY.formal, 5);
});

test('最近颜色名反查正确', () => {
  const { r, g, b } = hexToRgb('#B8443C')!;
  assert.equal(nearestColorName(r, g, b), '正红');
});
