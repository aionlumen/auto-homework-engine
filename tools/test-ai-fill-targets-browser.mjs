/* 通过 ego-browser nodejs 导入本文件。只运行本地模拟作业和固定的模型回复。 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';

function fixture() {
  const config = { engine: 'api', panelMode: 'homework', api: { apiKey: 'fixture-only' } };
  const listeners = [];
  const acks = [];
  let run;
  function emitAnswer(index) {
    const answer = ['B', '苏轼；宋代；有恒'][index];
    listeners.forEach(fn => fn({ type: 'HW_ANSWER', payload: { index, requestId: run.requestId, fillToken: String(index), answer } }));
  }
  window.chrome = {
    storage: { local: { get: async () => ({}), set: async () => {} }, onChanged: { addListener() {} } },
    runtime: {
      getManifest: () => ({ version: 'fixture' }),
      onMessage: { addListener: fn => listeners.push(fn) },
      sendMessage: async ({ type, payload }) => {
        if (type === 'GET_CONFIG') return { ok: true, config };
        if (type === 'KEY_LIST') return { ok: true, list: [] };
        if (type === 'HW_DETECT_QUESTIONS') {
          const id = name => payload.batches.join('').match(new RegExp('<section ref="([^"]+)" aria-label="' + name + '"'))?.[1];
          const first = payload.batches.join('').match(/<input ref="([^"]+)" kind="text"/)?.[1];
          return { ok: true, questions: [
            { type: 'choice', stem: '选一个城市', containerId: id('choice'), inputIds: [], options: [] },
            { type: 'blank', stem: '填写作者、朝代和要点', containerId: id('blank'), inputIds: [first], options: [] },
          ] };
        }
        if (type === 'HW_START') {
          run = payload;
          setTimeout(() => emitAnswer(0), 0);
        }
        if (type === 'HW_FILLED') {
          acks.push(payload.ok);
          if (payload.index === 0) setTimeout(() => emitAnswer(1), 0);
        }
        return { ok: true };
      },
    },
  };
  window.acks = acks;
  window.letterClicks = [];
  document.querySelectorAll('.num_option').forEach(letter => letter.addEventListener('click', () => {
    letterClicks.push(letter.textContent);
    document.querySelectorAll('.answerBg').forEach(row => row.setAttribute('aria-checked', String(row.contains(letter))));
    document.querySelector('[name="answer42"]').value = letter.textContent;
  }));
}

const scripts = ['adapters/chaoxing.js', 'dropdown.js', 'diagnostics.js', 'extractor.js', 'ai-extractor.js', 'filler.js', 'panel.js']
  .map(file => readFileSync(new URL('../content/homework/' + file, import.meta.url), 'utf8')).join('\n');
const html = `<!doctype html><meta charset="utf-8"><title>检测题目与填写验证</title>
<main><section class="questionLi" aria-label="choice"><h3>选一个城市</h3>
<input type="hidden" name="answer42">
<div class="answerBg" aria-checked="false"><span class="num_option">A</span> 上海</div>
<div class="answerBg" aria-checked="false"><span class="num_option">B</span> 北京</div></section>
<section class="TiMu" aria-label="blank"><h3>填写作者、朝代和要点</h3><input id="author">
<select id="dynasty"><option value="">请选择</option><option value="song">宋代</option></select>
<div id="details" contenteditable> </div></section></main>
<script>(${fixture.toString()})();</script><script>${scripts}\nHW.Panel.init();</script>`;
const server = createServer((_, res) => {
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.end(html);
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
try {
  const task = await taskSpace('homework-ai-detection-dec11');
  const page = task.page('p1');
  await page.goto('http://127.0.0.1:' + server.address().port);
  await page.click('loc=css:.fab');
  await page.click('loc=role:button[name="检测题目"]');
  await page.waitForFunction(() => HW.questions?.[1]?.meta.blanks === 3);
  const bindings = await page.evaluate(() => ({
    options: HW.questions[0].meta.options.map(o => o.key),
    blanks: HW.questions[1].el.fields.map(el => el.id),
    unsafe: ['choice', 'blank'].map((name, i) => {
      const snapshot = HW.AIDetection.collect();
      const q = HW.questions[i];
      const foreign = snapshot.ids.get(HW.questions[1 - i].el.root);
      return HW.AIDetection.bind(snapshot, [], [{
        type: q.meta.type, stem: q.meta.stem, containerId: snapshot.ids.get(q.el.root),
        inputIds: i ? [foreign] : [], options: i ? [] : [{ key: 'A', targetId: foreign }],
      }]).questions.length;
    }),
  }));
  assert.deepEqual(bindings, { options: ['A', 'B'], blanks: ['author', 'dynasty', 'details'], unsafe: [0, 0] });
  await page.click('loc=role:button[name="开始"]');
  await page.waitForFunction(() => acks.length === 2);
  const filled = await page.evaluate(() => ({
    clicks: letterClicks, selected: document.querySelector('[name="answer42"]').value,
    values: [document.querySelector('#author').value, document.querySelector('#dynasty').value,
      document.querySelector('#details').textContent.trim()], acks,
  }));
  assert.deepEqual(filled, { clicks: ['B'], selected: 'B', values: ['苏轼', 'song', '有恒'], acks: [true, true] });
  console.log('通过｜漏掉的选项和填空位置已补齐，字母点击与三空填写均通过回读，跨题控件被拒绝');
  await task.finish({ keep: [] });
} finally {
  server.close();
}
