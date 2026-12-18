import { createHash } from 'node:crypto';
import { cp, mkdir, readFile, writeFile } from 'node:fs/promises';

const root = new URL('../', import.meta.url);
const source = name => new URL(`frontend-src/${name}`, root);
const output = name => new URL(`frontend/${name}`, root);
const version = process.argv[2] ?? '7';
if (!/^[67]$/.test(version)) throw new Error('Choose release 6 or 7.');

const queue = await readFile(source('offlineQueue.js'), 'utf8');
const app = await readFile(source('app.js'), 'utf8');
const js = queue + '\n' + app.replace(/^import .*\n/, '');
const css = await readFile(source('style.css'), 'utf8');
await mkdir(output('assets/'), {recursive:true});
async function asset(content, suffix) {
  const hash = createHash('sha256').update(content).digest('hex').slice(0, 10);
  const name = `assets/index-${hash}.${suffix}`;
  await writeFile(output(name), content);
  return name;
}
const [script, style] = await Promise.all([asset(js,'js'),asset(css,'css')]);
await cp(source('public/'), output(''), {recursive:true});
await writeFile(output('sw.js'), (await readFile(source('public/sw.js'),'utf8')).replace('__CACHE_VERSION__',version));
const html = (await readFile(source('index.html'),'utf8'))
  .replace('__SCRIPT__',script).replace('__STYLE__',style).replace('__RELEASE__',`v${version}`)
  .replace('__RELEASE_NOTE__',version==='6'?'离线学习测试版':'离线学习与同步');
await writeFile(output('index.html'), html);
console.log(`qisi-app-v${version} | ${script} | ${style}`);
