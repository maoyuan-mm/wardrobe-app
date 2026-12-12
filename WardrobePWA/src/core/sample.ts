/**
 * 样例数据。首次打开时填充，让用户立刻看到完整形态。
 */

import type { ClothingItem, Season, Style, Category } from './types.js';
import { COLOR_PALETTE, hexToRgb } from './types.js';

const paletteMap = new Map(COLOR_PALETTE.map((c) => [c.name, c.hex]));

function color(name: string) {
  const { r, g, b } = hexToRgb(paletteMap.get(name)!)!;
  return { name, red: r, green: g, blue: b };
}

let seq = 0;

export function sampleItems(): ClothingItem[] {
  seq = 0;
  const items: ClothingItem[] = [];

  const add = (
    name: string, category: Category, colorName: string,
    warmth: number, formality: number, seasons: Season[], styles: Style[],
    worn: number, lastWorn: number | null, price: number,
  ) => {
    seq += 1;
    items.push({
      id: `sample-${seq}`,
      name,
      category,
      mainColor: color(colorName),
      secondaryColors: [],
      pattern: 'solid',
      warmth,
      formality,
      seasons,
      styles,
      purchasePrice: price,
      wearCount: worn,
      lastWornDays: lastWorn,
      userEdited: false,
      isArchived: false,
      createdAt: new Date().toISOString(),
    });
  };

  add('白色棉质T恤', 'inner', '米白', 1, 1, ['springAutumn', 'summer'], ['minimal'], 7, 2, 89);
  add('黑色修身长袖', 'inner', '黑', 2, 2, ['springAutumn'], ['minimal'], 11, 1, 159);
  add('米白短袖T恤', 'inner', '米白', 1, 2, ['summer'], ['minimal', 'casual'], 5, 7, 99);
  add('藏青短袖polo', 'inner', '藏青', 1, 4, ['summer'], ['commute', 'minimal'], 4, 13, 239);
  add('白色衬衫', 'mid', '白', 2, 4, ['springAutumn'], ['commute', 'minimal'], 6, 3, 399);
  add('蓝色牛津衬衫', 'mid', '雾蓝', 2, 4, ['springAutumn'], ['commute'], 4, 8, 359);
  add('米色针织衫', 'mid', '米', 3, 3, ['springAutumn'], ['minimal'], 9, 4, 289);
  add('灰色卫衣', 'mid', '中灰', 3, 1, ['springAutumn', 'winter'], ['casual', 'sporty'], 16, 3, 299);
  add('藏青西装外套', 'outer', '藏青', 3, 5, ['springAutumn'], ['commute'], 2, 21, 899);
  add('卡其长风衣', 'outer', '卡其', 4, 3, ['springAutumn'], ['minimal', 'retro'], 5, 12, 1299);
  add('黑色短款羽绒服', 'outer', '黑', 5, 2, ['winter'], ['casual'], 14, 6, 1599);
  add('黑色轻薄羽绒服', 'outer', '黑', 4, 2, ['winter', 'springAutumn'], ['casual', 'sporty'], 9, 16, 1099);
  add('米色羊毛大衣', 'outer', '驼', 4, 4, ['winter'], ['commute', 'retro'], 6, 29, 1899);
  add('牛仔外套', 'outer', '牛仔蓝', 3, 2, ['springAutumn'], ['casual', 'street'], 8, 17, 499);
  add('浅蓝直筒牛仔裤', 'bottom', '天蓝', 2, 3, ['springAutumn', 'summer'], ['minimal', 'casual'], 12, 2, 399);
  add('深蓝紧身牛仔裤', 'bottom', '深蓝', 2, 3, ['springAutumn'], ['street'], 6, 9, 429);
  add('黑色西装裤', 'bottom', '黑', 2, 5, ['springAutumn'], ['commute'], 4, 14, 499);
  add('卡其工装裤', 'bottom', '卡其', 2, 2, ['springAutumn'], ['casual', 'street'], 10, 5, 359);
  add('黑色百褶半裙', 'bottom', '黑', 2, 4, ['springAutumn'], ['commute', 'sweet'], 3, 26, 349);
  add('米色A字半裙', 'bottom', '米', 2, 3, ['springAutumn', 'summer'], ['minimal', 'retro'], 7, 11, 329);
  add('碎花连衣裙', 'dress', '粉', 2, 3, ['summer'], ['sweet'], 5, 34, 599);
  add('黑色小方包', 'bag', '黑', 1, 5, ['springAutumn'], ['commute'], 20, 1, 1299);
  add('棕色托特包', 'bag', '棕', 1, 3, ['springAutumn'], ['minimal'], 18, 2, 699);
  add('白色小白鞋', 'shoes', '白', 2, 3, ['springAutumn', 'summer'], ['minimal', 'casual'], 30, 1, 549);
  add('黑色切尔西靴', 'shoes', '黑', 4, 4, ['springAutumn', 'winter'], ['commute', 'street'], 13, 4, 899);
  add('米色乐福鞋', 'shoes', '米', 2, 5, ['springAutumn'], ['commute', 'retro'], 2, 63, 799);
  add('灰色运动鞋', 'shoes', '中灰', 3, 1, ['springAutumn'], ['sporty'], 22, 3, 459);
  add('棕色雪地靴', 'shoes', '棕', 5, 3, ['winter'], ['casual'], 11, 10, 799);
  add('灰色羊毛围巾', 'accessory', '中灰', 3, 3, ['winter', 'springAutumn'], ['minimal'], 17, 5, 199);

  return items;
}
