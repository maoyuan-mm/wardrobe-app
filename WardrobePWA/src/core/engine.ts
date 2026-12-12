/**
 * 天气驱动的搭配推荐引擎。
 *
 * **纯函数**：输入全是值类型，无 IO、无副作用，可穷举测试。
 *
 * 算法与 iOS 版 `Wardrobe/Core/OutfitEngine.swift` 逐条对应，
 * 由 `Wardrobe/Tools/verify_consistency.py` 校验两端行为一致。
 */

import {
  type ClothingItem, type Occasion, type Slot,
  type WeatherContext, type OutfitProposal, type MissingHint,
  type RecommendationOutcome,
  OCCASION_FORMALITY, PATTERN_BOLDNESS,
  isNeutral, rgbToHsl,
} from './types.js';

export interface EngineContext {
  closet: ClothingItem[];
  weather: WeatherContext;
  occasion: Occasion;
  /** 近 7 天穿过的单品 id，用于去重 */
  recentlyWornItemIDs: Set<string>;
  recentWindowDays?: number;
}

/**
 * 四舍五入，远离零。
 *
 * Python 内置 round() 用的是银行家舍入（round-half-to-even），
 * JS 的 Math.round() 是远离零舍入。在 .5 边界上两者结果不同，
 * 会让跨语言一致性校验出现随机的 1 分差异。
 * 这里统一为远离零，Python 侧用同样的规则实现。
 */
export function roundHalfAwayFromZero(value: number): number {
  return value < 0 ? -Math.round(-value) : Math.round(value);
}

export class OutfitEngine {
  // -------------------------------------------------------------------------
  // 第一步：温度 → 槽位组合
  // -------------------------------------------------------------------------

  slotsForTemp(temp: number): Slot[] {
    if (temp >= 28) return ['inner', 'bottom'];
    if (temp >= 20) return ['inner', 'bottom'];
    if (temp >= 12) return ['inner', 'mid', 'bottom'];
    if (temp >= 5) return ['inner', 'mid', 'outer', 'bottom'];
    return ['inner', 'mid', 'outer', 'bottom'];
  }

  // -------------------------------------------------------------------------
  // 第二步：目标保暖区间（带宽，不是绝对值）
  //
  // 保暖是多件叠加的结果，目标必须随槽位数增长而给区间。
  // 用固定值会导致三件叠穿必然超标、推荐结果全部失真。
  // -------------------------------------------------------------------------

  targetBand(temp: number): [number, number] {
    if (temp >= 28) return [2, 4];
    if (temp >= 20) return [3, 6];
    if (temp >= 12) return [4, 8];
    if (temp >= 5) return [7, 12];
    return [10, 15];
  }

  // -------------------------------------------------------------------------
  // 第三步：候选过滤
  // -------------------------------------------------------------------------

  /** 单品与当前温度的季节契合度 0–1。 */
  seasonFit(item: ClothingItem, temp: number): number {
    const cold = temp <= 8;
    const hot = temp >= 24;
    if (cold) {
      if (item.seasons.includes('winter')) return 1;
      if (item.seasons.includes('springAutumn')) return 0.9;
      return 0.55;
    }
    if (hot) {
      if (item.seasons.includes('summer')) return 1;
      if (item.seasons.includes('springAutumn')) return 0.9;
      return 0.55;
    }
    if (item.seasons.includes('springAutumn')) return 1;
    if (item.seasons.includes('summer') || item.seasons.includes('winter')) return 0.8;
    return 0.55;
  }

  /**
   * 严格候选查询：只做硬过滤，**不回退**。
   *
   * 缺件检测与组合枚举都必须用这个。
   * 早期版本用带回退的查询，过滤过头时回退到全部单品，
   * 导致缺件检测永远查不到"空"——明明没有冬季外套却还硬凑两套方案。
   */
  strictCandidates(slot: Slot, temp: number, closet: ClothingItem[]): ClothingItem[] {
    let pool = closet.filter((i) => i.category === slot && !i.isArchived);

    // 厚度过滤
    if (slot === 'outer' && temp < 5) {
      pool = pool.filter((i) => i.warmth >= 4);
    } else if (slot === 'outer' && temp >= 12 && temp < 20) {
      pool = pool.filter((i) => i.warmth <= 3);
    } else if (slot === 'inner' && temp >= 28) {
      pool = pool.filter((i) => i.warmth <= 2 && i.seasons.includes('summer'));
    } else if (slot === 'shoes' && temp < 5) {
      pool = pool.filter((i) => i.warmth >= 3);
    }

    // 季节过滤（硬过滤）
    const cold = temp <= 8;
    const hot = temp >= 24;
    if (cold) {
      pool = pool.filter(
        (i) => i.seasons.includes('winter') || i.seasons.includes('springAutumn'),
      );
    } else if (hot) {
      pool = pool.filter(
        (i) => i.seasons.includes('summer') || i.seasons.includes('springAutumn'),
      );
    }

    return pool;
  }

  /** 某槽位的候选，已按场景分排序。 */
  candidates(
    slot: Slot, temp: number, occasion: Occasion, closet: ClothingItem[],
  ): ClothingItem[] {
    const pool = this.strictCandidates(slot, temp, closet);
    if (pool.length === 0) return [];
    return pool
      .map((item) => ({
        item,
        score:
          this.occasionScore(item, occasion) * 25 +
          this.recencyScore(item) * 15 +
          this.seasonFit(item, temp) * 18 +
          item.warmth * 2,
      }))
      .sort((a, b) => b.score - a.score)
      .slice(0, 8)
      .map((x) => x.item);
  }

  // -------------------------------------------------------------------------
  // 打分
  // -------------------------------------------------------------------------

  /** 正式度匹配度 0–1。 */
  occasionScore(item: ClothingItem, occasion: Occasion): number {
    return Math.max(0, 1 - Math.abs(item.formality - OCCASION_FORMALITY[occasion]) / 3);
  }

  /** 新鲜度 0–1。距上次穿着越久越接近 1，从未穿过为 1。 */
  recencyScore(item: ClothingItem): number {
    if (item.lastWornDays === null || item.lastWornDays === undefined) return 1;
    return Math.max(0, 1 - item.lastWornDays / 14);
  }

  /** 两件单品的配色和谐度 0–1。 */
  colorScore(a: ClothingItem, b: ClothingItem): number {
    if (isNeutral(a.mainColor) || isNeutral(b.mainColor)) return 1;

    const ha = rgbToHsl(a.mainColor.red, a.mainColor.green, a.mainColor.blue).h;
    const hb = rgbToHsl(b.mainColor.red, b.mainColor.green, b.mainColor.blue).h;
    let diff = Math.abs(ha - hb);
    if (diff > 180) diff = 360 - diff;

    let base: number;
    if (diff <= 30) base = 1.0;        // 同色 / 邻近色
    else if (diff >= 150) base = 0.78;  // 互补
    else if (diff >= 95) base = 0.5;   // 撞色
    else base = 0.88;

    const aBold = PATTERN_BOLDNESS[a.pattern];
    const bBold = PATTERN_BOLDNESS[b.pattern];
    const bothPatterned = aBold > 0 && bBold > 0;
    const conflicting =
      (a.pattern === 'stripe' && b.pattern === 'check') ||
      (a.pattern === 'check' && b.pattern === 'stripe');
    if (conflicting) base *= 0.45;
    else if (bothPatterned && aBold + bBold >= 3) base *= 0.7;

    return base;
  }

  /** 一整套搭配的配色和谐度，取两两组合中的最低值。 */
  setColorScore(items: ClothingItem[]): number {
    if (items.length <= 1) return 1;
    let min = 1;
    for (let i = 0; i < items.length; i++) {
      for (let j = i + 1; j < items.length; j++) {
        min = Math.min(min, this.colorScore(items[i], items[j]));
      }
    }
    return min;
  }

  /** 一套搭配的综合评分 0–100。 */
  score(
    set: ClothingItem[], temp: number, occasion: Occasion, recentlyWorn: Set<string>,
  ): number {
    const [lo, hi] = this.targetBand(temp);
    const warm = set.reduce((s, i) => s + i.warmth, 0);

    // 保暖匹配 40 分
    let s = 40;
    if (warm < lo) s -= (lo - warm) * 4;
    else if (warm > hi) s -= (warm - hi) * 4;
    else {
      const mid = (lo + hi) / 2;
      s -= Math.abs(warm - mid) * 1.5;
    }
    s = Math.max(0, s);

    // 场合匹配 25 分
    const avgFormality =
      set.reduce((a, i) => a + i.formality, 0) / Math.max(1, set.length);
    s += Math.max(0, 25 - Math.abs(avgFormality - OCCASION_FORMALITY[occasion]) * 7);

    // 配色和谐 20 分
    s += 20 * this.setColorScore(set);

    // 新鲜度 15 分
    const freshest = Math.min(...set.map((i) => this.recencyScore(i)));
    s += 15 * freshest;

    // 惩罚近期穿过的单品
    const recentCount = set.filter((i) => recentlyWorn.has(i.id)).length;
    s -= recentCount * 6;

    // 统一用「四舍五入远离零」。
    // JavaScript 的 Math.round(92.5) = 93，而 Python 的 round(92.5) = 92
    // （银行家舍入，round-half-to-even）。不统一的话，恰好 .5 的组合
    // 两端会差 1 分，跨语言一致性校验会随机失败。
    return Math.max(0, Math.min(100, roundHalfAwayFromZero(s)));
  }

  // -------------------------------------------------------------------------
  // 第四步：枚举与剪枝（分支限界）
  // -------------------------------------------------------------------------

  private enumerateCombinations(
    slots: Slot[], temp: number, occasion: Occasion, closet: ClothingItem[],
    limit = 600,
  ): ClothingItem[][] {
    const [lo, hi] = this.targetBand(temp);
    const lists = slots.map((s) => this.candidates(s, temp, occasion, closet));
    const results: ClothingItem[][] = [];

    const restExtremes = (index: number): [number, number] => {
      let loSum = 0;
      let hiSum = 0;
      for (let k = index; k < lists.length; k++) {
        const ws = lists[k].map((i) => i.warmth);
        if (ws.length) {
          loSum += Math.min(...ws);
          hiSum += Math.max(...ws);
        }
      }
      return [loSum, hiSum];
    };

    const recurse = (index: number, current: ClothingItem[], warmth: number): void => {
      if (results.length >= limit) return;
      if (index === slots.length) {
        results.push([...current]);
        return;
      }
      const [restMin, restMax] = restExtremes(index + 1);
      for (const item of lists[index]) {
        const newWarmth = warmth + item.warmth;
        if (newWarmth + restMin > hi + 1) continue;  // 必过热
        if (newWarmth + restMax < lo - 1) continue;  // 必过冷
        current.push(item);
        recurse(index + 1, current, newWarmth);
        current.pop();
      }
    };

    recurse(0, [], 0);
    return results;
  }

  // -------------------------------------------------------------------------
  // 主入口
  // -------------------------------------------------------------------------

  recommend(ctx: EngineContext): RecommendationOutcome {
    const temp = ctx.weather.apparentTemp;
    const slots = this.slotsForTemp(temp);
    const closet = ctx.closet.filter((i) => !i.isArchived);

    // 缺件检测：用严格候选（不回退）
    const hints: MissingHint[] = [];
    for (const slot of slots) {
      if (slot === 'dress') continue;
      if (this.strictCandidates(slot, temp, closet).length === 0) {
        const requiredWarmth = slot === 'outer' && temp < 5 ? 4 : undefined;
        hints.push({
          id: `hint-${slot}`,
          slot,
          requiredWarmth,
          message: this.buildMissingMessage(slot, temp, requiredWarmth),
        });
      }
    }

    // 缺的是必选槽位时，不硬凑方案
    const blocking: Slot[] = ['inner', 'bottom', 'shoes'];
    if (hints.some((h) => blocking.includes(h.slot))) {
      return { kind: 'missing', hints };
    }

    // 主路线
    let combos = this.enumerateCombinations(slots, temp, ctx.occasion, closet);

    // 连衣裙独立路线（与 内搭+下装 互斥）
    const dressPool = closet.filter(
      (i) => i.category === 'dress' && this.seasonFit(i, temp) >= 0.8,
    );
    const shoeCandidates = this.candidates('shoes', temp, ctx.occasion, closet);
    const [dlo, dhi] = this.targetBand(temp);
    for (const dress of dressPool) {
      for (const shoe of shoeCandidates.slice(0, 3)) {
        const set = [dress, shoe];
        const warm = set.reduce((s, i) => s + i.warmth, 0);
        if (warm >= dlo - 1 && warm <= dhi + 1) combos.push(set);
      }
    }

    // 评分排序。
    // 用「分数降序 + 组合签名升序」做确定性排序：
    // 分数相同时按单品 id 排序，保证与 Python 侧的排序结果完全一致。
    // 否则同分组合的顺序会因语言内置 sort 的稳定性差异而不同。
    const scored = combos
      .map((set) => ({
        set,
        signature: set.map((i) => i.id).sort().join('|'),
        score: this.score(set, temp, ctx.occasion, ctx.recentlyWornItemIDs),
      }))
      .sort((a, b) => (b.score - a.score) || (a.signature < b.signature ? -1 : a.signature > b.signature ? 1 : 0));

    // 去重：整套签名 + 外层多样性
    const proposals: OutfitProposal[] = [];
    const seenSignatures = new Set<string>();
    const usedOuterKeys = new Set<string>();

    for (const entry of scored) {
      const signature = entry.set.map((i) => i.id).sort().join('|');
      if (seenSignatures.has(signature)) continue;
      seenSignatures.add(signature);

      const outer = entry.set.find((i) => i.category === 'outer');
      const outerKey = outer
        ? `o:${outer.id}`
        : `g:${entry.set.map((i) => `${i.category}:${i.mainColor.name}`).sort().join(',')}`;
      if (usedOuterKeys.has(outerKey)) continue;
      usedOuterKeys.add(outerKey);

      proposals.push({
        id: `p-${proposals.length}-${entry.set[0].id}`,
        items: entry.set,
        score: entry.score,
        totalWarmth: entry.set.reduce((s, i) => s + i.warmth, 0),
        reasons: this.buildReasons(entry.set, temp, ctx.occasion, ctx.weather),
      });
      if (proposals.length >= 3) break;
    }

    if (proposals.length === 0 && hints.length > 0) {
      return { kind: 'missing', hints };
    }
    if (hints.length > 0) {
      return { kind: 'partial', proposals, hints };
    }
    return { kind: 'proposals', proposals };
  }

  // -------------------------------------------------------------------------
  // 解释文案
  // -------------------------------------------------------------------------

  private buildMissingMessage(slot: Slot, temp: number, requiredWarmth?: number): string {
    const need = requiredWarmth ? `（保暖度 ≥ ${requiredWarmth}）` : '';
    const slotName = {
      inner: '内搭', mid: '中层', outer: '外层', bottom: '下装',
      dress: '连衣裙', shoes: '鞋履', bag: '包袋', accessory: '配饰',
    }[slot];
    return `今天 ${Math.round(temp)}℃，需要一件${slotName}${need}，你衣柜里暂时没有符合条件的单品。`;
  }

  private buildReasons(
    set: ClothingItem[], temp: number, occasion: Occasion, weather: WeatherContext,
  ): string[] {
    const [lo, hi] = this.targetBand(temp);
    const warm = set.reduce((s, i) => s + i.warmth, 0);
    const reasons: string[] = [];

    reasons.push(
      `体感 ${Math.round(weather.apparentTemp)}°，这套总保暖 ${warm}，目标区间 ${lo}–${hi}`,
    );
    reasons.push(this.describeColor(set));

    const avgFormal = Math.round(
      set.reduce((a, i) => a + i.formality, 0) / Math.max(1, set.length),
    );
    const occasionName = {
      commute: '通勤', casual: '休闲', date: '约会',
      sport: '运动', formal: '正式', travel: '旅行',
    }[occasion];
    reasons.push(`适合${occasionName}场合，正式度 ${avgFormal}/5`);

    if (weather.precipitation > 0.1 || weather.precipitationProbability >= 50) {
      reasons.push('有降水，已优先防水材质；避免浅色帆布鞋');
    }
    if (weather.windSpeed >= 5.5 || weather.windGusts >= 5.5) {
      reasons.push('风力较大，已避开大摆裙和宽大衣');
    }
    if (weather.uvIndex >= 6) {
      reasons.push('紫外线强，建议加帽子或防晒外套');
    }
    if (Math.abs(weather.apparentTemp - weather.airTemp) >= 8) {
      reasons.push('昼夜温差大，建议带一件可脱卸的外层');
    }
    return reasons;
  }

  private describeColor(set: ClothingItem[]): string {
    const neutralCount = set.filter((i) => isNeutral(i.mainColor)).length;
    const colored = set.filter((i) => !isNeutral(i.mainColor));
    if (colored.length === 0) return '整体以中性色为主，怎么搭都不会出错';
    if (neutralCount >= 2 && colored.length > 0) {
      return `${colored[0].mainColor.name}配中性色底，色轮上不会打架`;
    }
    const names = set.map((i) => i.mainColor.name).slice(0, 3).join('、');
    return `${names}属于邻近色系，视觉连贯`;
  }
}
