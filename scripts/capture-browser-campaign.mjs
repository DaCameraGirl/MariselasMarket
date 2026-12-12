import { once } from 'node:events';
import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright';

const outputDirectory = 'artifacts/browser-campaign';
const run = new Date().toISOString().replace(/[:.]/g, '-');
const databaseDirectory = await mkdtemp(join(tmpdir(), 'mariselas-campaign-'));
const serverEnv={ ...process.env,
  HOST:'127.0.0.1', PORT:'0', MARKET_DB:join(databaseDirectory, 'market.sqlite'), MARKET_ORIGIN:'',
  MARKET_REQUIRE_ACCOUNT:'false', MARKET_ALLOW_GUESTS:'true', MARKET_SECURE_COOKIES:'false',
  MARKET_EDITION:'standard', MARKET_RETAILER_CONFIG:'', MARKET_RESTAURANT_CONFIG:'',
  MARKET_AFFILIATE_CONFIG:'', MARKET_AFFILIATE_DATA:'',
};
const server = spawn(process.execPath, ['src/server.mjs'], { env:serverEnv, stdio:['ignore', 'pipe', 'inherit'] });

let browser;
try {
  const origin = String((await once(server.stdout, 'data'))[0]).match(/http:\/\/127\.0\.0\.1:\d+/)[0];
  await mkdir(outputDirectory, { recursive:true });
  browser = await chromium.launch({ headless:true });
  const context = await browser.newContext({ viewport:{ width:720, height:1280 }, deviceScaleFactor:1,
    recordVideo:{ dir:outputDirectory, size:{ width:720, height:1280 } } });
  const page = await context.newPage();
  page.setDefaultTimeout(45_000);
  const video = page.video();
  const pause = milliseconds => page.waitForTimeout(milliseconds);
  const checkWidth = () => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);
  const button = name => page.getByRole('button', { name, exact:true });
  const nav = name => page.locator('nav').getByRole('link', { name, exact:true }).click();

  await page.goto(origin);
  await page.getByText('4 people', { exact:true }).waitFor();
  assert.equal(await checkWidth(), true);
  await pause(1200);
  await button('Household settings').click();
  await page.getByLabel('Household size').fill('7');
  await button('Save household').click();
  await page.getByText('7 people', { exact:true }).waitFor();
  await page.screenshot({ path:`${outputDirectory}/${run}-home-seven.png` });
  await pause(900);

  await nav('Meal planner');
  await button('Suggest my week').click();
  await page.getByLabel('Household request').fill('Plan dinners and school lunches for a family of seven using pantry staples.');
  await button('Review suggestions').click();
  await button('Add suggested meals').click();
  await page.getByRole('heading', { name:'Meal planner', exact:true }).waitFor();
  await page.screenshot({ path:`${outputDirectory}/${run}-meal-plan.png` });
  await pause(1400);

  await nav('Grocery list');
  await page.getByRole('heading', { name:'Grocery list', exact:true }).waitFor();
  await page.screenshot({ path:`${outputDirectory}/${run}-grocery-list.png` });
  await pause(1400);

  const ownerInvite=execFileSync(process.execPath,['src/invite.mjs'],{env:serverEnv,encoding:'utf8'}).trim().split(' ').at(-1);
  await button('Account').click();
  await button('Create account').click();
  await page.getByLabel('Email',{exact:true}).fill('campaign.owner@example.test');
  await page.getByLabel('Password',{exact:true}).fill('synthetic-campaign-password');
  await page.getByLabel('One-time invitation',{exact:true}).fill(ownerInvite);
  await button('Create household account').click();
  await button('My account').waitFor();
  await button('My account').click();
  await button('Family sharing').click();
  await button('Invite member').click();
  await page.getByLabel('Role').selectOption('restricted');
  await button('Create family invitation').click();
  const memberInvite=await page.getByLabel('Invitation code').inputValue();
  const memberContext=await browser.newContext({viewport:{width:390,height:844}});
  try{
    const memberPage=await memberContext.newPage();
    const memberButton=name=>memberPage.getByRole('button',{name,exact:true});
    await memberPage.goto(origin);
    await memberButton('Account').click();
    await memberButton('Create account').click();
    await memberPage.getByLabel('Email',{exact:true}).fill('campaign.shopper@example.test');
    await memberPage.getByLabel('Password',{exact:true}).fill('synthetic-shopper-password');
    await memberPage.getByLabel('One-time invitation',{exact:true}).fill(memberInvite);
    await memberButton('Create household account').click();
    await memberButton('My account').waitFor();
  }finally{await memberContext.close();}
  await button('Back to family sharing').click();
  await page.getByText('campaign.shopper@example.test',{exact:true}).first().waitFor();
  await button('Close').click();
  await nav('Grocery list');
  await button('Assign').first().click();
  await page.getByLabel('Shopper').selectOption('campaign.shopper@example.test');
  await button('Save assignment').click();
  await page.getByText(/Assigned to campaign\.shopper@example\.test/).first().waitFor();
  await page.screenshot({path:`${outputDirectory}/${run}-household-assignment.png`});
  await pause(1400);
  await button('My account').click();
  await button('Family sharing').click();
  await page.getByText(/Assigned .* to campaign\.shopper@example\.test/).waitFor();
  await page.screenshot({path:`${outputDirectory}/${run}-household-activity.png`});
  await pause(1200);
  await button('Close').click();

  await nav('Budget');
  await button('Scan receipt').click();
  await page.getByRole('group', { name:'Add a receipt image' }).waitFor();
  assert.equal(await checkWidth(), true);
  await page.screenshot({ path:`${outputDirectory}/${run}-receipt-capture.png` });
  await pause(1200);
  await page.locator('input[data-image=receipt]').last().setInputFiles('test/fixtures/receipt.png');
  await page.getByLabel('Actual amount paid, USD').waitFor();
  await page.screenshot({ path:`${outputDirectory}/${run}-receipt-review.png` });
  await pause(1400);
  await button('Close').click();

  await nav('Pantry');
  await button('Add pantry item').click();
  await page.getByText('Scan a product barcode', { exact:true }).click();
  await page.locator('input[data-image=barcode]').last().setInputFiles('test/fixtures/barcode.png');
  await page.waitForFunction(() => document.querySelector('input[name=upc]')?.value.length >= 12);
  await page.getByLabel('Item name').fill('Synthetic pantry item');
  await page.screenshot({ path:`${outputDirectory}/${run}-barcode-review.png` });
  await pause(1200);
  await button('Add item').click();
  await page.getByText('Synthetic pantry item', { exact:true }).waitFor();
  await pause(1200);

  await context.close();
  const videoPath = `${outputDirectory}/${run}-browser-first-demo.webm`;
  await rename(await video.path(), videoPath);
  const digest = createHash('sha256').update(await readFile(videoPath)).digest('hex');
  let mp4 = null;
  if (process.env.FFMPEG_BIN) {
    mp4 = `${outputDirectory}/${run}-browser-first-demo.mp4`;
    execFileSync(process.env.FFMPEG_BIN, ['-y', '-loglevel', 'error', '-i', videoPath,
      '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', mp4]);
  }
  const manifest = { createdAt:new Date().toISOString(), video:{ webm:{ path:videoPath, sha256:digest },
    ...(mp4 ? { mp4:{ path:mp4, sha256:createHash('sha256').update(await readFile(mp4)).digest('hex') } } : {}) },
    width:720, height:1280,
    source:'Functioning local Marisela’s Market browser application', data:'Isolated synthetic household',
    scenes:['Household size seven','Weekly meal suggestions','Consolidated grocery list','Two-account shopping assignment',
      'Synchronized household activity','On-device receipt OCR','On-device barcode scan'],
    publicationApproved:false };
  const manifestPath = `${outputDirectory}/${run}-manifest.json`;
  await writeFile(manifestPath, JSON.stringify(manifest, null, 2) + '\n');
  console.log(JSON.stringify({ video:videoPath, mp4, manifest:manifestPath, sha256:digest }));
} finally {
  await browser?.close();
  if (server.exitCode === null) { server.kill(); await once(server, 'exit'); }
  await rm(databaseDirectory, { recursive:true, force:true });
}
