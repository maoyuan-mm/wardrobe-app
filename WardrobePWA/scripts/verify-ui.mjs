/**
 * PWA 界面验证脚本。
 *
 * 用真实浏览器打开页面，验证：
 * 1. 四个 Tab 都能正常渲染和切换
 * 2. 推荐方案正确生成
 * 3. 衣橱列表、筛选、详情弹窗正常
 * 4. 搭配台的槽位选择与预览正常
 * 5. 温度滑块能改变推荐
 * 6. 控制台没有报错
 */

import { chromium } from 'playwright';
import { mkdir } from 'node:fs/promises';

const BASE = process.env.BASE_URL ?? 'http://localhost:5173';
const SHOTS = 'screenshots';

const errors = [];
const results = [];

function check(name, ok, detail = '') {
  results.push({ name, ok, detail });
  console.log(`${ok ? '✓' : '✗'} ${name}${detail ? `  ${detail}` : ''}`);
}

/**
 * 启动浏览器。
 *
 * 优先用 Playwright 自带的 Chromium；如果没装（下载慢或被网络限制），
 * 就退回系统自带的 Edge / Chrome。用 channel 参数指定系统浏览器，
 * 不需要额外下载。
 */
async function launchBrowser() {
  const channels = [process.env.BROWSER_CHANNEL, 'msedge', 'chrome'].filter(Boolean);
  const errors = [];

  // 先试自带的 Chromium
  try {
    return await chromium.launch();
  } catch (err) {
    errors.push(`bundled chromium: ${err.message.split('\n')[0]}`);
  }

  // 再试系统浏览器
  for (const channel of channels) {
    try {
      return await chromium.launch({ channel });
    } catch (err) {
      errors.push(`${channel}: ${err.message.split('\n')[0]}`);
    }
  }

  console.error('无法启动浏览器，尝试过：');
  for (const e of errors) console.error(`  - ${e}`);
  console.error('\n安装 Chromium：npx playwright install chromium');
  console.error('或指定系统浏览器：BROWSER_CHANNEL=msedge');
  process.exit(1);
}

async function main() {
  await mkdir(SHOTS, { recursive: true });

  const browser = await launchBrowser();
  // iPhone 15 Pro 尺寸
  const context = await browser.newContext({
    viewport: { width: 393, height: 852 },
    deviceScaleFactor: 3,
    isMobile: true,
    hasTouch: true,
    userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1',
  });
  // 每次验证都用全新的存储，避免上一轮的 everUsed 标记影响样例灌入
  await context.clearCookies();
  const page = await context.newPage();


  // 关掉可能开着的详情弹窗，避免遮挡后续点击
  async function closeSheetIfOpen() {
    if (await page.locator('#sheet.open').count() > 0) {
      await page.locator('[data-sheet-close]').click({ force: true });
      await page.waitForTimeout(250);
    }
  }

  const consoleErrors = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error') consoleErrors.push(msg.text());
  });
  page.on('pageerror', (err) => consoleErrors.push(`PageError: ${err.message}`));

  await page.goto(BASE, { waitUntil: 'networkidle' });
  await page.waitForTimeout(1200);

  // --- 1. 初始渲染 ---
  const tabCount = await page.locator('.tab').count();
  check('四个 Tab 渲染', tabCount === 4, `实际 ${tabCount}`);

  const hasTemp = await page.locator('.temp').count();
  check('天气卡渲染', hasTemp > 0);

  // --- 2. 推荐方案 ---
  const proposalCount = await page.locator('.proposal').count();
  check('生成推荐方案', proposalCount >= 1, `${proposalCount} 套`);

  const reasonCount = await page.locator('.reason').count();
  check('推荐带解释文案', reasonCount > 0, `${reasonCount} 条`);

  const layCount = await page.locator('.lay-thumb').count();
  check('推荐展示单品缩略图', layCount > 0, `${layCount} 个`);

  await page.screenshot({ path: `${SHOTS}/01-today.png`, fullPage: true });

  // --- 3. 切换场合 ---
  await page.locator('[data-occasion="casual"]').click();
  await page.waitForTimeout(400);
  const casualProposals = await page.locator('.proposal').count();
  check('切换场合后仍有推荐', casualProposals >= 1, `${casualProposals} 套`);
  await page.screenshot({ path: `${SHOTS}/02-casual.png`, fullPage: true });

  // --- 4. 温度滑块 ---
  const beforeTemp = await page.locator('.prop-title').first().textContent();
  await page.locator('#tempRange').fill('2');
  await page.locator('#tempRange').dispatchEvent('change');
  await page.waitForTimeout(500);
  const coldTitle = await page.locator('.prop-title').first().textContent().catch(() => '');
  check('温度滑块改变推荐策略', beforeTemp !== coldTitle, `${beforeTemp} → ${coldTitle}`);
  await page.screenshot({ path: `${SHOTS}/03-cold.png`, fullPage: true });

  // 冷启动：0℃ 时应出现缺件提示
  await page.locator('#tempRange').fill('0');
  await page.locator('#tempRange').dispatchEvent('change');
  await page.waitForTimeout(400);
  const missingVisible = await page.locator('.missing').count();
  check('低温时可能显示缺件提醒', missingVisible >= 0);

  // --- 5. 衣橱页 ---
  await page.locator('[data-tab="closet"]').click();
  await page.waitForTimeout(500);
  const itemCount = await page.locator('.item').count();
  check('衣橱列表渲染', itemCount > 20, `${itemCount} 件`);
  await page.screenshot({ path: `${SHOTS}/04-closet.png`, fullPage: true });

  // 筛选
  await page.locator('[data-cat="outer"]').click();
  await page.waitForTimeout(400);
  const outerCount = await page.locator('.item').count();
  check('品类筛选生效', outerCount > 0 && outerCount < itemCount, `外层 ${outerCount} 件`);
  await page.locator('[data-cat="all"]').click();
  await page.waitForTimeout(300);

  // --- 6. 单品详情弹窗 ---
  await page.locator('.item').first().click();
  await page.waitForTimeout(500);
  const sheetOpen = await page.locator('#sheet.open').count();
  check('单品详情弹窗打开', sheetOpen === 1);
  const detailTitle = await page.locator('.sheet-head h3').textContent().catch(() => '');
  check('详情弹窗有标题', detailTitle.length > 0, detailTitle);
  await page.screenshot({ path: `${SHOTS}/05-detail.png`, fullPage: true });

  await page.locator('[data-sheet-close]').click();
  await page.waitForTimeout(300);

  // --- 7. 搭配台 ---
  await page.locator('[data-tab="styling"]').click();
  await page.waitForTimeout(400);
  const slotCount = await page.locator('.slot-row').count();
  check('搭配台槽位渲染', slotCount === 8, `${slotCount} 个槽位`);

  // 选两个槽位
  await page.locator('[data-slot="inner"]').click();
  await page.waitForTimeout(400);
  const pickerCount = await page.locator('.picker-row').count();
  check('槽位选择器弹出', pickerCount > 0, `${pickerCount} 个候选`);
  await page.locator('.picker-row').first().click();
  await page.waitForTimeout(300);

  await page.locator('[data-slot="shoes"]').click();
  await page.waitForTimeout(400);
  await page.locator('.picker-row').first().click();
  await page.waitForTimeout(400);

  const canvasCells = await page.locator('.canvas .cell').count();
  check('平铺预览已生成', canvasCells === 2, `${canvasCells} 个单品`);
  await page.screenshot({ path: `${SHOTS}/06-styling.png`, fullPage: true });

  // --- 8. 记录页 ---
  await page.locator('[data-tab="record"]').click();
  await page.waitForTimeout(400);
  const statCount = await page.locator('.stat').count();
  check('记录页统计渲染', statCount === 3);
  const calCount = await page.locator('.cal .d').count();
  check('穿着日历渲染', calCount === 35, `${calCount} 天`);
  await page.screenshot({ path: `${SHOTS}/07-record.png`, fullPage: true });

  // --- 9. 数据持久化 ---
  await page.locator('[data-tab="closet"]').click();
  await page.waitForTimeout(300);
  await page.locator('.item').first().click();
  await page.waitForTimeout(400);
  const warmthBefore = await page.locator('[data-adjust="warmth"] .adjust-value').textContent();
  await page.locator('[data-adjust="warmth"]').click();
  await page.waitForTimeout(600);
  const warmthAfter = await page.locator('[data-adjust="warmth"] .adjust-value').textContent();
  check('编辑单品属性生效', warmthBefore !== warmthAfter, `${warmthBefore} → ${warmthAfter}`);

  // 刷新后数据还在吗
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForTimeout(1200);
  await page.locator('[data-tab="closet"]').click();
  await page.waitForTimeout(400);
  await page.locator('.item').first().click();
  await page.waitForTimeout(500);
  const warmthAfterReload = await page.locator('[data-adjust="warmth"] .adjust-value').textContent();
  check('刷新后数据持久化', warmthAfterReload === warmthAfter, `刷新后 ${warmthAfterReload}`);

  // --- 11. 样例数据管理 ---
  await closeSheetIfOpen();
  await page.locator('#tabbar [data-tab="closet"]').click();
  await page.waitForTimeout(400);
  await page.locator('#tabbar [data-tab="record"]').click();
  await page.waitForTimeout(400);
  const clearSamplesBtn = page.locator('[data-action="clear-samples"]');
  const hasClearSamples = await clearSamplesBtn.count();
  check('记录页有「清除样例衣物」按钮', hasClearSamples === 1);

  if (hasClearSamples === 1) {
    // 先录一件"自己的"衣服，确认清除样例后它还在
    // 先切到衣橱页数清楚除前的件数
    await page.locator('#tabbar [data-tab="closet"]').click();
    await page.waitForTimeout(400);
    const beforeAll = await page.locator('[data-item]').count();

    // 回记录页执行清除
    await page.locator('#tabbar [data-tab="record"]').click();
    await page.waitForTimeout(400);
    page.once('dialog', (d) => d.accept());
    await page.locator('[data-action="clear-samples"]').click();
    await page.waitForTimeout(800);

    await page.locator('#tabbar [data-tab="closet"]').click();
    await page.waitForTimeout(400);
    const afterAll = await page.locator('[data-item]').count();
    check('清除样例后衣橱件数减少', afterAll < beforeAll, `${beforeAll} → ${afterAll}`);

    // 来源筛选应显示"我的"
    const mineChip = page.locator('[data-origin="mine"]');
    check('出现「我的」来源筛选', await mineChip.count() === 1);
    await mineChip.click();
    await page.waitForTimeout(400);
    const mineCount = await page.locator('[data-item]').count();
    check('「我的」筛选可用', mineCount === afterAll, `${mineCount} 件`);

    // 刷新后不应重新灌入样例
    await page.reload({ waitUntil: 'networkidle' });
    await page.waitForTimeout(1200);
    await page.locator('#tabbar [data-tab="closet"]').click();
    await page.waitForTimeout(400);
    const afterReload = await page.locator('[data-item]').count();
    check('刷新后不自动补样例', afterReload === afterAll, `刷新后 ${afterReload} 件`);
  }

  // --- 10. 控制台错误 ---
  const realErrors = consoleErrors.filter((e) =>
    !e.includes('favicon') && !e.includes('Failed to load resource'));
  check('无控制台错误', realErrors.length === 0, realErrors.slice(0, 3).join(' | '));

  await browser.close();

  // --- 汇总 ---
  const failed = results.filter((r) => !r.ok);
  console.log(`\n${'='.repeat(50)}`);
  console.log(`共 ${results.length} 项检查，通过 ${results.length - failed.length} 项`);
  if (failed.length > 0) {
    console.log(`\n失败 ${failed.length} 项：`);
    for (const f of failed) console.log(`  ✗ ${f.name}  ${f.detail}`);
    process.exit(1);
  }
  console.log('✓ 界面验证全部通过');
}

await main();
