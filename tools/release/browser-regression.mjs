import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { formalSources } from './formal-sources.mjs';

const root = new URL('../../', import.meta.url);
const read = file => readFileSync(new URL(file, root), 'utf8');
const manifest = JSON.parse(read('manifest.json'));
const panelScripts = manifest.content_scripts.find(script => script.matches.includes('*://*.chaoxing.com/*')).js
  .filter(file => !file.endsWith('/content.js') && !file.endsWith('/task-follow.js'));
const scripts = files => files.map(file => `<script defer src="/${file}"></script>`).join('');
const page = (title, content, files = []) =>
  `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><title>${title}</title><h1>${title}</h1>${content}
  ${scripts(files)}<script type="module" src="/tools/release/browser-fixture.js"></script></html>`;

const pages = new Map([
  ['/mycourse/stu', page('任务刷新模拟页', '<nav><a href="/page/active/stuActiveList" data-url="/page/active/stuActiveList">任务</a></nav><iframe id="frame_content-hd" src="/fixture/stale"></iframe>', panelScripts)],
  ['/fixture/stale', '<!doctype html><p>上次读取的任务</p>'],
  ['/page/active/stuActiveList', '<!doctype html><meta charset="utf-8"><ul class="bottomList"><li activestatus="1" activeid="7" activetype="4"><div class="right-content"><p>新出现的模拟任务</p><span>剩余 35 秒</span></div></li><li activestatus="0" activeid="8">已结束的模拟任务</li></ul>'],
  ['/page/answer/stuAnswer', page('限时抢答模拟页', '<main id="quickAnswer"><div class="list-info-operate"><textarea>填空题：中国的首都是____</textarea></div><div id="answerButton"><textarea aria-label="模拟答案"></textarea><button id="qiangdabutton" class="enable">抢答</button></div></main>')],
  ['/mycourse/studentstudy', page('刷课播放器模拟页', `<div id="coursetree"><div id="cur900" class="posCatalog_select posCatalog_active"><span class="posCatalog_name" onclick="getTeacherAjax('1','2','900');">视频任务点</span></div></div>
    <ul class="prev_ul"><li id="dct1" class="c1 active" title="视频讲义">视频讲义</li></ul>
    <button id="start">开始刷课</button> <button id="stop">停止刷课</button>
    <iframe id="iframe" src="/knowledge/cards?knowledgeid=900&amp;num=0" width="420" height="240"></iframe>`, ['content/course/watch.js'])],
  ['/knowledge/cards', '<!doctype html><meta charset="utf-8"><video id="course-video" width="220" height="105"></video><video id="already-muted" muted width="50" height="45"></video><button class="vjs-play-control">播放</button>'],
]);

const csp = "default-src 'self'; script-src 'self' 'unsafe-inline' 'unsafe-eval'; style-src 'self' 'unsafe-inline'; connect-src 'self'; form-action 'none'";
const createFixtureServer = overrides => createServer((req, res) => {
  const pathname = new URL(req.url, 'http://127.0.0.1').pathname;
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Content-Security-Policy', csp);
  if (pages.has(pathname)) {
    res.setHeader('Content-Type', 'text/html;charset=utf-8');
    // 模拟任务列表从网络加载，刷新必须等新 iframe 就绪。
    if (pathname === '/page/active/stuActiveList') setTimeout(() => res.end(pages.get(pathname)), 250);
    else res.end(pages.get(pathname));
    return;
  }
  if (/^\/(?:background|content)\/[\w/-]+\.js$/.test(pathname) || pathname === '/tools/release/browser-fixture.js') {
    try {
      const file = pathname.slice(1);
      const source = overrides.get(file) ?? read(file);
      res.setHeader('Content-Type', 'text/javascript;charset=utf-8');
      res.end(source);
      return;
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
  }
  res.writeHead(404).end();
});

export async function withFixtureServer(run, { formal = false } = {}) {
  const server = createFixtureServer(formal ? formalSources(fileURLToPath(root)) : new Map());
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  try {
    await run(`http://127.0.0.1:${server.address().port}`);
  } finally {
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
  }
}

async function runEgoCli(origin) {
  const driver = new URL('ego-regression.mjs', import.meta.url).href;
  const spaceId = Number(process.env.HW_EGO_TASK_SPACE_ID) || null;
  const command = `await (await import('${driver}')).run('${origin}', ${spaceId})`;
  const child = spawn('ego-browser', ['nodejs', '-e', command], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  let stdout = '';
  let stderr = '';
  child.stdout.setEncoding('utf8').on('data', data => { stdout += data; process.stdout.write(data); });
  child.stderr.setEncoding('utf8').on('data', data => { stderr += data; process.stderr.write(data); });
  const timer = setTimeout(() => child.kill(), 55000);
  try {
    const code = await new Promise((resolve, reject) => {
      child.once('error', reject);
      child.once('close', resolve);
    });
    assert.equal(code, 0, 'ego-lite 浏览器回归运行失败');
    assert.match(`${stdout}\n${stderr}`, /^HW_RELEASE_BROWSER_RESULT=refresh,submission,delayed-rate,restore-audio\s*$/m,
      '缺少四项全部通过的浏览器结果');
  } finally {
    clearTimeout(timer);
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  try {
    await withFixtureServer(runEgoCli, { formal: true });
  } catch (error) {
    console.error('发版前浏览器回归未通过：' + error.message);
    process.exitCode = 1;
  }
}
