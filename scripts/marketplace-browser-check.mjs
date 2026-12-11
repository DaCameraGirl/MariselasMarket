import assert from 'node:assert/strict';
import { once } from 'node:events';
import { spawn } from 'node:child_process';
import { chromium, devices } from 'playwright';
import { mkdir } from 'node:fs/promises';

const hosted = process.env.MARKET_REVIEW_URL;
const server = hosted ? null : spawn(process.execPath, ['src/server.mjs'], {
  env: {...process.env, HOST:'127.0.0.1', PORT:'0', MARKET_ORIGIN:'', MARKET_REQUIRE_ACCOUNT:'false',
    MARKET_SECURE_COOKIES:'false', MARKET_AFFILIATE_CONFIG:'', MARKET_AFFILIATE_DATA:'', MARKET_AFFILIATE_REPORT:''},
  stdio:['ignore','pipe','inherit'],
});
let browser;
try {
  const origin = hosted || String((await once(server.stdout,'data'))[0]).match(/http:\/\/127\.0\.0\.1:\d+/)[0];
  browser = await chromium.launch({headless:true});
  const mobile = await browser.newContext({...devices['iPhone 13']});
  const phone = await mobile.newPage();
  const errors = [];
  phone.on('pageerror', error => errors.push(error.message));
  await phone.goto(origin + '/marketplace');
  await phone.getByRole('heading',{name:'Household marketplace'}).waitFor();
  assert.equal(await phone.locator('body').evaluate(node => node.scrollWidth <= innerWidth), true);
  assert.match(await phone.locator('main').innerText(), /commission/);
  await phone.getByRole('link',{name:'Deals & sponsored offers'}).click();
  await phone.getByRole('heading',{name:'Deals & sponsored offers'}).waitFor();
  await phone.goto(origin + '/privacy');
  await phone.getByRole('heading',{name:'Privacy policy'}).waitFor();
  assert.deepEqual(errors, []);
  await mkdir('artifacts',{recursive:true});
  await phone.goto(origin + '/marketplace');
  await phone.screenshot({path:'artifacts/marketplace-phone.png',fullPage:true});
  const desktop = await browser.newPage({viewport:{width:1365,height:900}});
  await desktop.goto(origin + '/marketplace');
  assert.equal(await desktop.locator('body').evaluate(node => node.scrollWidth <= innerWidth), true);
  await desktop.screenshot({path:'artifacts/marketplace-desktop.png',fullPage:true});
  const finance = await desktop.request.get(origin + '/api/owner/revenue');
  assert.equal(finance.status(),403);
  console.log('Marketplace phone and desktop layout, privacy route, and owner-only revenue gate passed.');
} finally {
  await browser?.close();
  if (server && server.exitCode === null) { server.kill(); await once(server,'exit'); }
}
