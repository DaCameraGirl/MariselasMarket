import { once } from 'node:events';
import { spawn } from 'node:child_process';
import { mkdir } from 'node:fs/promises';
import { chromium, devices } from 'playwright';

const server = spawn(process.execPath,['src/server.mjs'],{env:{...process.env,HOST:'127.0.0.1',PORT:'0',MARKET_ORIGIN:'',
  MARKET_REQUIRE_ACCOUNT:'false',MARKET_ALLOW_GUESTS:'true',MARKET_SECURE_COOKIES:'false',MARKET_EDITION:'standard',
  MARKET_AFFILIATE_CONFIG:'',MARKET_AFFILIATE_DATA:''},stdio:['ignore','pipe','inherit']});
let browser;
try {
  const origin=String((await once(server.stdout,'data'))[0]).match(/http:\/\/127\.0\.0\.1:\d+/)[0];
  browser=await chromium.launch({headless:true});
  await mkdir('artifacts/mobile-release',{recursive:true});
  for (const [name,device] of [['iphone-13',devices['iPhone 13']],['ipad-pro-11',devices['iPad Pro 11']],
    ['pixel-7',devices['Pixel 7']]]) {
    const context=await browser.newContext(device);
    const page=await context.newPage();
    await page.goto(origin);
    await page.getByText('4 people',{exact:true}).waitFor();
    await page.screenshot({path:`artifacts/mobile-release/${name}-home.png`});
    await page.locator('nav').getByRole('link',{name:'Meal planner'}).click();
    await page.getByRole('heading',{name:'Meal planner'}).waitFor();
    await page.screenshot({path:`artifacts/mobile-release/${name}-planner.png`});
    await context.close();
  }
  console.log('Captured real web-app screens for iPhone, iPad, and Pixel review.');
} finally {
  await browser?.close();
  if (server.exitCode === null) {server.kill(); await once(server,'exit');}
}
