import assert from 'node:assert/strict';
import { once } from 'node:events';
import { spawn } from 'node:child_process';
import { chromium, devices } from 'playwright';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const hosted = process.env.MARKET_REVIEW_URL;
const fixture = hosted ? null : await mkdtemp(join(tmpdir(),'market-browser-'));
if (fixture) {
  const checkedAt = new Date().toISOString();
  await writeFile(join(fixture,'config.json'),JSON.stringify({partners:{53950:{enabled:true,status:'active',
    offerEligible:true,checkedAt,scopes:['links','web','mobile-web','products','promotions']}}}));
  await writeFile(join(fixture,'catalog.json'),JSON.stringify({syncedAt:checkedAt,products:[
    {slug:'p-synthetic-filter',mid:53950,merchant:'Synthetic merchant',name:'Synthetic kitchen filter',category:'Kitchen',
      link:'https://click.linksynergy.com/test'},
    {slug:'c-synthetic-deal',mid:53950,merchant:'Synthetic merchant',name:'Synthetic current deal',category:'Kitchen',
      link:'https://click.linksynergy.com/deal',deal:true,expiresAt:new Date(Date.now()+86400000).toISOString()},
  ]}));
}
const server = hosted ? null : spawn(process.execPath, ['src/server.mjs'], {
  env: {...process.env, HOST:'127.0.0.1', PORT:'0', MARKET_ORIGIN:'', MARKET_REQUIRE_ACCOUNT:'false',
    MARKET_SECURE_COOKIES:'false', MARKET_AFFILIATE_CONFIG:join(fixture,'config.json'),
    MARKET_AFFILIATE_DATA:join(fixture,'catalog.json'), MARKET_AFFILIATE_REPORT:''},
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
  if (fixture) {
    await phone.getByRole('searchbox',{name:'Search products'}).fill('unmatched');
    await phone.getByRole('button',{name:'Search'}).click();
    await phone.getByRole('heading',{name:'No matching products'}).waitFor();
    await phone.goto(origin + '/marketplace?department=Kitchen');
    await phone.getByRole('heading',{name:'Synthetic kitchen filter'}).waitFor();
    await phone.getByRole('link',{name:'Synthetic merchant'}).click();
    await phone.getByRole('heading',{name:'Synthetic merchant storefront'}).waitFor();
    await phone.goto(origin + '/marketplace');
  }
  await phone.getByRole('link',{name:'Deals & sponsored offers'}).click();
  await phone.getByRole('heading',{name:'Deals & sponsored offers'}).waitFor();
  if (fixture) await phone.getByRole('heading',{name:'Synthetic current deal'}).waitFor();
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
  if (fixture) await rm(fixture,{recursive:true,force:true});
}
