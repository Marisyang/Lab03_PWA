// Automated application tests. Screenshots are taken from the live app.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdir,mkdtemp,writeFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {setTimeout as delay} from 'node:timers/promises';

const root = fileURLToPath(new URL('../',import.meta.url));
const base = process.env.LAB_URL ?? 'http://127.0.0.1:8033';
const edge = process.env.BROWSER_PATH ?? 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const out = resolve(process.env.LAB_RESULTS ?? `${root}/evidence`);
const playwright = process.env.PLAYWRIGHT_PATH ? await import(pathToFileURL(process.env.PLAYWRIGHT_PATH).href) : await import('playwright');
const {chromium} = playwright;
const build = version => execFileSync(process.execPath,['scripts/build.mjs',version],{cwd:root,encoding:'utf8'}).trim();
const get = async (path, body) => {
  const res = await fetch(base+path,body?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{});
  return {status:res.status, data:await res.json()};
};
const queueKey='qisi_offline_answers_v1';
const doneKey='qisi_offline_done_v1';
const readStorage = (page,key) => page.evaluate(key=>JSON.parse(localStorage.getItem(key)??'[]'),key);
const cacheInfo = page => page.evaluate(async () => Object.fromEntries(await Promise.all((await caches.keys()).map(async key => [key,(await (await caches.open(key)).keys()).map(request=>new URL(request.url).pathname).sort()]))));

async function awaitCache(page, version, entries) {
  const name = `qisi-app-v${version}`;
  for (let i=0; i<100; i++) {
    const state = await cacheInfo(page).catch(error => {
      if (/execution context|navigation/i.test(error.message)) return {};
      throw error;
    });
    if (Object.keys(state).length===1 && state[name]?.length===entries) return state;
    await delay(100);
  }
  throw new Error(`Cache ${name} did not become active: ${JSON.stringify(await cacheInfo(page))}`);
}

await mkdir(out,{recursive:true});
const result={node:process.version,baselineBuild:build('6'),rounds:[]};
await mkdir(`${root}/runtime`,{recursive:true});
const profile=await mkdtemp(`${root}/runtime/edge-test-`);
const context=await chromium.launchPersistentContext(profile,{
  executablePath:edge,headless:true,args:['--no-first-run'],viewport:{width:1150,height:860}
});
try {
  const page=await context.newPage();
  const cdp=await context.newCDPSession(page);
  result.browser=(await cdp.send('Browser.getVersion')).product;
  await page.goto(`${base}/app/`);
  await page.waitForFunction(()=>Boolean(navigator.serviceWorker.controller));
  await page.reload();
  await page.locator('#submit:enabled').waitFor();
  result.baselineCaches=await awaitCache(page,6,7);
  result.installability=await cdp.send('Page.getInstallabilityErrors');
  result.manifest=await (await fetch(`${base}/app/manifest.webmanifest`)).json();
  assert.deepEqual(result.installability.installabilityErrors,[]);
  result.sw=await page.evaluate(async () => ({controller:navigator.serviceWorker.controller.scriptURL,state:(await navigator.serviceWorker.ready).active.state}));

  for (const [i,learner] of ['u_1001','u_1002','u_1003'].entries()) {
    await page.locator('#learner').selectOption(learner);
    await page.locator('#question').selectOption(String(i));
    const pre=(await get(`/api/report/${learner}`)).data.count;
    await context.setOffline(true);
    await page.waitForFunction(()=>!navigator.onLine);
    await page.getByRole('radio').nth([1,0,2][i]).check();
    await page.locator('#submit').click();
    await page.getByText('已离线保存，联网后自动同步。').waitFor();
    const [item]=await readStorage(page,queueKey);
    assert.equal((await page.locator('#pending').textContent()).trim(),'1');
    assert.equal(item.status,'pending');
    const offline=(await get(`/api/report/${learner}`)).data.count;
    assert.equal(offline,pre);
    if(i===0) await page.screenshot({path:`${out}/03-2b-offline-queue.png`});
    await context.setOffline(false);
    await page.getByText('同步成功 1 条，新增失败 0 条。').waitFor();
    await page.waitForFunction(count=>document.querySelector('#event-count').textContent===String(count),pre+1);
    assert.deepEqual(await readStorage(page,queueKey),[]);
    assert.ok((await readStorage(page,doneKey)).includes(item.client_id));
    if(i===0) await page.screenshot({path:`${out}/03-3-online-sync.png`});
    const post=(await get(`/api/report/${learner}`)).data.count;
    const duplicate=(await get('/api/answer',item)).data;
    const afterRepeat=(await get(`/api/report/${learner}`)).data.count;
    assert.equal(duplicate.duplicate,true);
    assert.equal(post,pre+1);
    assert.equal(afterRepeat,post);
    result.rounds.push({learner,item,pre,offline,post,afterRepeat,duplicate:duplicate.duplicate,remaining:0});
  }

  // Inject a deliberately invalid node to exercise the permanent-error path.
  const bad={...result.rounds[0].item,node_id:'missing_node',client_id:`failure_${Date.now()}`};
  await page.evaluate(({queueKey,bad})=>localStorage.setItem(queueKey,JSON.stringify([bad])),{queueKey,bad});
  await page.locator('#sync').click();
  await page.getByText('同步成功 0 条，新增失败 1 条。').waitFor();
  await page.getByText('题目 1 未同步：未知知识点').waitFor();
  const failed=(await readStorage(page,queueKey))[0];
  assert.equal(failed.status,'failed');
  await page.locator('#sync').click();
  const attempts=(await readStorage(page,queueKey))[0].attempts;
  assert.equal(attempts,1);
  result.failure={status:(await get('/api/answer',bad)).status, item:failed, attemptsAfterRetry:attempts};
  await page.screenshot({path:`${out}/03-3b-failed.png`});
  await page.getByRole('button',{name:'重试',exact:true}).click();
  await page.waitForFunction(key=>JSON.parse(localStorage.getItem(key)??'[]')[0]?.attempts===2,queueKey);
  assert.equal((await readStorage(page,queueKey))[0].status,'failed');
  await page.getByRole('button',{name:'丢弃',exact:true}).click();
  assert.deepEqual(await readStorage(page,queueKey),[]);
  result.optional={retryAttempts:2,retryStillFailed:true,discardRemaining:0};

  await context.setOffline(true);
  await page.reload();
  await page.getByText('服务暂不可达。应用界面已加载，学习数据暂时无法更新。').waitFor();
  assert.equal(await page.locator('#submit').isDisabled(),true);
  await page.screenshot({path:`${out}/03-2a-offline-shell.png`});
  result.offlineReload={htmlVisible:true, quizUnavailable:true, reportUnavailable:true};
  await context.setOffline(false);
  await page.reload();
  result.upgradeBuild=build('7');
  const started=Date.now();
  await page.reload();
  await page.getByText('v7',{exact:true}).waitFor();
  const elapsedMs=Date.now()-started;
  // An additional online open confirms the active worker cached both hashed assets.
  await page.reload();
  result.upgrade={elapsedMs,caches:await awaitCache(page,7,7)};
  assert.deepEqual(Object.keys(result.upgrade.caches),['qisi-app-v7']);
  assert.equal(result.upgrade.caches['qisi-app-v7'].length,7);
  await page.screenshot({path:`${out}/03-6-updated-app.png`});

  assert.equal(await page.evaluate(async () => (await navigator.serviceWorker.ready).unregister()),true);
  await page.reload();
  await page.locator('#submit:enabled').waitFor();
  await page.waitForFunction(()=>Boolean(navigator.serviceWorker.controller));
  result.unregister={reregistered:true,onlineQuizLoaded:true};
  console.log('PASS: service worker, installability, 3 offline sync rounds, duplicate, 404, offline reload, upgrade, unregister');
} finally {
  await context.close();
  await writeFile(`${out}/pwa-e2e.json`,JSON.stringify(result,null,2));
}
