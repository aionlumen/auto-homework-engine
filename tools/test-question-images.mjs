import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
const context = vm.createContext({ window: {} });
vm.runInContext(fs.readFileSync(new URL('../content/homework/question-images.js', import.meta.url), 'utf8'), context);
const HW = context.window.HW;
HW.AIDetection = { imageText: img => img.latex ? '$' + img.latex + '$' : '' };
const img1 = { src: 'https://example.test/1.png' }, img2 = { src: 'https://example.test/2.png' };
const area = imgs => ({ querySelectorAll: () => imgs });
const root = { matches: () => true, querySelectorAll: () => [area([img1]), area([img2, img1])] };
const q = { el: { stateInput: { closest: () => root } } };
const seen = [];
const images = await context.window.HW.QuestionImages.collect(q, async src => { seen.push(src); return 'data:image/png;base64,AA=='; });
assert.equal(images.length, 2);
assert.deepEqual(seen, [img1.src, img2.src]);
const embedded = { src: 'data:image/png;base64,AA==' };
const embeddedRoot = { matches: () => true, querySelectorAll: () => [area([embedded])] };
const embeddedResult = await context.window.HW.QuestionImages.collect({ el: { stateInput: { closest: () => embeddedRoot } } }, () => { throw Error('不应请求内嵌图片'); });
assert.equal(embeddedResult[0], embedded.src);
await assert.rejects(context.window.HW.QuestionImages.collect(q, async () => ''), /图片读取失败/);
await assert.rejects(context.window.HW.QuestionImages.collect({ el: {} }, async () => ''), /无法定位/);
const formula = { src: 'https://example.test/formula.png', latex: 'P(X=x_i)',
  matches: sel => sel.includes('ans-latex-moudle') };
const photo = { src: 'https://example.test/photo.png', matches: () => false };
/* 纯公式题：源码已还原成文字，不需要截图/上传。 */
const formulaRoot = { matches: () => true, querySelectorAll: () => [area([formula])] };
const formulaOnly = await HW.QuestionImages.collect({ el: { root: formulaRoot } },
  async () => { throw Error('公式图不应请求原图'); });
assert.equal(formulaOnly.length, 0, '公式图有可读源码时不发图片');
/* 公式 + 真实照片（材料在题块外）：只传读不出文字的那张。 */
const photoShared = { matches: () => false, querySelector: () => photo, querySelectorAll: () => [photo] };
const mixedSeen = [];
const mixedImages = await HW.QuestionImages.collect({ el: { root: formulaRoot, contexts: [photoShared] } },
  async src => { mixedSeen.push(src); return 'data:image/png;base64,AA=='; });
assert.equal(mixedImages.length, 1, '只上传读不出文字的真实图片');
assert.deepEqual(mixedSeen, [photo.src]);
const standalone = { ...photo, matches: sel => sel.includes('img') && !sel.includes('ans-'), querySelectorAll: () => [] };
const standaloneResult = await HW.QuestionImages.collect({ el: { root: { ...formulaRoot, contains: () => false }, contexts: [standalone] } },
  async src => { assert.equal(src, photo.src); return 'data:image/png;base64,AA=='; },
  async () => { throw Error('题块截图会漏掉独立的共享材料图'); });
assert.equal(standaloneResult.length, 1);
/* 先读原图：原图读得到时根本不该走截图（「期望与方差」第 1 题曾是先截图→截不全→整题失败）。 */
const picRoot = { matches: () => true, querySelectorAll: () => [area([img1])], contains: node => node === img1 };
let shot = 0;
const viaOriginal = await HW.QuestionImages.collect({ el: { root: picRoot } },
  async () => { return 'data:image/png;base64,AA=='; },
  async () => { shot++; return 'data:image/png;base64,BB=='; });
assert.equal(viaOriginal.length, 1);
assert.equal(shot, 0, '原图能读时不应截图');
/* 原图读不到、截图也失败：报错（不再静默当没图）。 */
await assert.rejects(HW.QuestionImages.collect({ el: { root: picRoot } }, async () => '',
  async () => { throw new Error('截不到'); }), /无法完整截图|图片读取失败/);
console.log('question image collection checks passed');

/* 多图选项分组：第 6 题题干 4 张 + A/B/C/D 各 2 张。标签要成组出现，
   不能拉平成一串无标签图片（2026-12-05 第 4/6 题选错就出在这）。 */
{
  const mk = (name) => ({ src: 'https://x.test/' + name + '.png', matches: () => false });
  const stem = { querySelectorAll: () => [mk('s1'), mk('s2'), mk('s3'), mk('s4')] };
  const opt = (key) => ({ key, clickEl: { querySelectorAll: () => [mk(key + 'a'), mk(key + 'b')] } });
  const root6 = {
    matches: () => true,
    contains: () => true,
    querySelector: (sel) => (sel.includes('mark_name') ? stem : null),
    querySelectorAll: () => [],
  };
  const groups = HW.QuestionImages.imageGroups({
    el: { root: root6, labels: ['A', 'B', 'C', 'D'].map(opt) },
  });
  const labels = groups.map(g => g.label);
  assert.equal(labels.slice(0, 4).join(','), '题干,题干,题干,题干', '题干 4 张在前');
  assert.equal(labels.slice(4).join(','), '选项 A,选项 A,选项 B,选项 B,选项 C,选项 C,选项 D,选项 D',
    '每个选项的 2 张图归到各自的选项标签下');
  console.log('multi-image option grouping checks passed');
}
