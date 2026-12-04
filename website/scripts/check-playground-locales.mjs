import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { chromium } from 'playwright';

const base = process.env.LYNQ_PREVIEW_URL ?? 'http://127.0.0.1:3173/';
const captures = process.env.LYNQ_LOCALE_CAPTURES;
const fixtures = process.env.LYNQ_DIAGNOSTIC_FIXTURES;
const locales = [
  ['en', 'en', 'Database rows', 'Browser cluster', 'Activate beta', 'Presets & data', 'Local case files', 'Fit to view'],
  ['ko', 'ko', '데이터베이스 행', '브라우저 클러스터', 'beta 활성화', '프리셋 및 데이터', '로컬 케이스 파일', '화면에 맞춤'],
  ['ja', 'ja', 'データベースの行', 'ブラウザークラスター', 'beta を有効にする', 'プリセットとデータ', 'ローカルケースファイル', '画面に合わせる'],
  ['zh', 'zh-Hans', '数据库记录', '浏览器集群', '启用 beta', '预设与数据', '本地案例文件', '适应视图'],
  ['es', 'es', 'Filas de la base de datos', 'Clúster del navegador', 'Activar beta', 'Preajustes y datos', 'Archivos de casos locales', 'Ajustar a la vista'],
  ['de', 'de', 'Datenbankzeilen', 'Browsercluster', 'beta aktivieren', 'Vorlagen und Daten', 'Lokale Falldateien', 'An Ansicht anpassen'],
  ['fr', 'fr', 'Lignes de la base de données', 'Cluster du navigateur', 'Activer beta', 'Préréglages et données', 'Fichiers de cas locaux', 'Ajuster à la vue'],
  ['pt', 'pt-BR', 'Linhas do banco de dados', 'Cluster do navegador', 'Ativar beta', 'Predefinições e dados', 'Arquivos de casos locais', 'Ajustar à vista'],
];

const browser = await chromium.launch();
if (captures) await mkdir(captures, { recursive: true });
const screenshot = async (page, file) => { if (captures) await page.screenshot({ path: join(captures, file + '.png') }); };
const path = (locale) => locale === 'en' ? 'playground' : locale + '/playground';
const noOverflow = (page) => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);
const errors = [];

async function open(locale, width, mobile = width < 600, query = '') {
  const context = await browser.newContext({ viewport: { width, height: mobile ? 844 : 940 }, isMobile: mobile, hasTouch: mobile,
    colorScheme: mobile ? 'dark' : 'light', reducedMotion: 'reduce' });
  const page = await context.newPage();
  page.on('pageerror', (error) => errors.push({ url: page.url(), error: error.stack ?? error.message }));
  const response = await page.goto(new URL(path(locale) + query, base).href);
  assert.equal(response.status(), 200);
  const html = await response.body();
  return { page, context, htmlBytes: html.length, gzipBytes: gzipSync(html).length };
}

try {
  for (const [locale, tag, grid, cluster, activate, presets, cases, fit] of locales) {
    const { page, context, htmlBytes, gzipBytes } = await open(locale, 390);
    const scoped = page.locator('#nd-page[lang="' + tag + '"]');
    await scoped.getByRole('region', { name: grid, exact: true }).waitFor();
    await scoped.getByRole('region', { name: cluster, exact: true }).waitFor();
    await scoped.getByRole('button', { name: activate, exact: true }).waitFor();
    await scoped.getByRole('button', { name: fit, exact: true }).waitFor();
    assert.equal(await noOverflow(page), true, locale + ' page at 390px');
    const canonical = await page.locator('link[rel="canonical"]').getAttribute('href');
    assert.equal(new URL(canonical).pathname, '/' + path(locale));
    await screenshot(page, locale + '-390');
    await scoped.getByRole('button', { name: presets, exact: true }).click();
    await scoped.getByRole('region', { name: cases, exact: true }).waitFor();
    assert.equal(await noOverflow(page), true, locale + ' presets and case tools at 390px');
    if (locale === 'de' || locale === 'fr') await screenshot(page, locale + '-390-tools');
    console.log(locale + ': grid, topology, sample, case tools and canonical at 390px (' + htmlBytes + ' HTML bytes; ' + gzipBytes + ' gzipped)');
    await context.close();
  }

  for (const width of [1440, 390]) {
    const { page, context } = await open('ko', width);
    const sample = page.getByRole('region', { name: 'beta 샘플', exact: true });
    const activation = sample.getByRole('button', { name: 'beta 활성화', exact: true });
    await activation.waitFor();
    if (width === 1440) {
      let focused = false;
      for (let i = 0; i < 35 && !focused; i++) {
        await page.keyboard.press('Tab');
        focused = await activation.evaluate((element) => document.activeElement === element);
      }
      assert.equal(focused, true);
      await page.keyboard.press('Enter');
    } else await activation.tap();
    const app = sample.getByRole('button', { name: 'beta 앱 열기', exact: true });
    await app.waitFor();
    if (width === 1440) {
      assert.equal(await app.evaluate((element) => document.activeElement === element), true);
      await page.keyboard.press('Enter');
    } else await app.tap();
    await sample.getByRole('status', { name: 'HTTP 응답' }).getByText('HTTP 200', { exact: true }).waitFor();
    await screenshot(page, 'ko-' + width + '-http');
    assert.equal(await noOverflow(page), true, 'Korean HTTP response stays in the viewport width');
    await sample.getByRole('button', { name: 'beta 비활성화' }).click();
    await activation.waitFor();
    assert.equal(await sample.getByRole('status', { name: 'HTTP 응답' }).count(), 0);
    await context.close();
  }

  if (fixtures) {
    const { page, context } = await open('ko', 390);
    await page.getByRole('button', { name: '프리셋 및 데이터', exact: true }).click();
    const cases = page.getByRole('region', { name: '로컬 케이스 파일' });
    await cases.getByLabel('케이스 파일 선택').setInputFiles(join(fixtures, 'beta-only-render-error.lynqcase.json'));
    await cases.getByRole('button', { name: '작업 공간 교체' }).click();
    await cases.getByText(/케이스를 열었습니다/).waitFor();
    await cases.getByRole('button', { name: '문제 보기' }).click();
    const diagnostics = page.getByRole('region', { name: '렌더링 진단' });
    await diagnostics.getByText('템플릿 값 .tier이(가) 없습니다', { exact: true }).waitFor();
    await diagnostics.getByText('렌더러 출력', { exact: true }).click();
    await diagnostics.getByText(/map has no entry for key "tier"/).waitFor();
    await screenshot(page, 'ko-case-diagnostics');
    await page.getByRole('button', { name: '가이드', exact: true }).click();
    const guide = page.getByRole('complementary', { name: '가이드', exact: true });
    await guide.getByText(/beta 행이 활성 상태입니다/).waitFor();
    assert.equal(await guide.getByText(/beta.*비활성/).count(), 0);
    assert.equal(await page.getByRole('region', { name: 'beta 샘플', exact: true }).count(), 0);
    await screenshot(page, 'ko-case-guide-active-beta');

    await page.getByRole('combobox', { name: '언어', exact: true }).selectOption('en');
    await page.waitForURL(url => url.pathname === '/playground');
    await page.getByRole('region', { name: 'Render diagnostics' }).getByText('Missing template value .tier', { exact: true }).waitFor();
    assert.equal(await page.getByRole('region', { name: 'Beta sample', exact: true }).count(), 0);
    await page.getByRole('combobox', { name: 'Language', exact: true }).selectOption('ko');
    await page.waitForURL(url => url.pathname === '/ko/playground');
    await diagnostics.getByText('템플릿 값 .tier이(가) 없습니다', { exact: true }).waitFor();
    const terminal = page.getByRole('textbox', { name: /^터미널 입력/ });
    await terminal.fill('kubectl apply -f lynqform.yaml');
    await terminal.press('Enter');
    await diagnostics.waitFor({ state: 'detached' });
    await page.getByRole('button', { name: 'beta 선택', exact: true }).click();
    await page.getByRole('button', { name: 'beta 앱 열기', exact: true }).tap();
    await page.getByRole('status', { name: 'HTTP 응답' }).getByText('HTTP 200', { exact: true }).waitFor();
    const row = page.getByRole('row').filter({ has: page.getByRole('button', { name: 'beta 선택', exact: true }) });
    await row.getByRole('button', { name: /^plan, .*편집: basic$/ }).click();
    await page.getByRole('textbox', { name: '셀 값', exact: true }).fill('localized');
    await page.getByRole('button', { name: '셀 저장', exact: true }).click();
    await row.getByRole('button', { name: /^plan, .*편집: localized$/ }).waitFor();
    await context.close();
  }

  const fallback = await open('es', 768, false, '?preset=database');
  await fallback.page.getByRole('region', { name: 'Topología renderizada' }).getByText('StatefulSet', { exact: true }).first().waitFor();
  assert.equal(await fallback.page.getByRole('button', { name: 'Abrir la aplicación beta', exact: true }).count(), 0);
  await fallback.context.close();
  const narrow = await open('fr', 320);
  await narrow.page.getByRole('button', { name: 'Activer beta', exact: true }).waitFor();
  await narrow.page.getByRole('button', { name: 'Préréglages et données', exact: true }).click();
  await narrow.page.getByRole('region', { name: 'Fichiers de cas locaux' }).waitFor();
  assert.equal(await noOverflow(narrow.page), true, 'French controls at 320px');
  await screenshot(narrow.page, 'fr-320-tools');
  await narrow.context.close();
  assert.deepEqual(errors, []);
  console.log('Korean keyboard, touch and actual HTTP passed; Korean case and Spanish rendered preset verified.');
} finally {
  await browser.close();
}
