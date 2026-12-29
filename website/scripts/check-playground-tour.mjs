// node scripts/check-playground-tour.mjs. The tour starts at its first step again, however it was closed.
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { chromium } from 'playwright';

const contents = `
  import { useState } from 'react';
  import { createRoot } from 'react-dom/client';
  import { Tour } from './components/repl/tour';
  const steps = ['One', 'Two', 'Three'].map((title) => ({ title, body: title }));
  const labels = { next: 'Next', back: 'Back', done: 'Done', skip: 'Skip', of: 'of' };
  function App() {
    const [open, setOpen] = useState(false);
    return <><button onClick={() => setOpen(true)}>Tour</button><Tour steps={steps} open={open} onClose={() => setOpen(false)} labels={labels} /></>;
  }
  createRoot(document.getElementById('root')!).render(<App />);`;
const { outputFiles } = await build({
  stdin: { contents, loader: 'tsx', resolveDir: process.cwd() },
  bundle: true, write: false, jsx: 'automatic', define: { 'process.env.NODE_ENV': '"production"' },
});

const browser = await chromium.launch();
try {
  const page = await browser.newPage();
  page.setDefaultTimeout(5000);
  await page.setContent('<div id="root"></div>');
  await page.addScriptTag({ content: outputFiles[0].text });
  // The page has no stylesheet, so Skip is off screen: send the click to it.
  for (const close of [() => page.keyboard.press('Escape'), () => page.getByRole('button', { name: 'Skip' }).dispatchEvent('click')]) {
    await page.getByRole('button', { name: 'Tour' }).click();
    assert.equal(await page.getByRole('heading').innerText(), 'One');
    await page.keyboard.press('ArrowRight');
    await page.getByRole('heading', { name: 'Two' }).waitFor();
    await close();
    await page.getByRole('dialog').waitFor({ state: 'detached' });
  }
  await page.getByRole('button', { name: 'Tour' }).click();
  assert.equal(await page.getByRole('heading').innerText(), 'One');
} finally {
  await browser.close();
}
console.log('Playground tour passed.');
