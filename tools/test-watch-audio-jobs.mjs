import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
const source = fs.readFileSync(new URL('../content/course/watch.js', import.meta.url), 'utf8');
/* videoJobs()/textJobs() 依赖 audioJobIcon()，三者切片一起跑。 */
const code = source.slice(source.indexOf('  /* 音频任务点的角标和视频不一样'), source.indexOf('  function textJobsDone()'));

function makeIcon(cls, frameSrc, tag) {
  const card = { querySelector: () => (frameSrc == null ? null : { src: frameSrc }) };
  return { tag, closest: sel => (sel === '.ans-attach-ct' ? card : null), classList: { contains: c => cls.includes(c) } };
}
function fixture(icons) {
  const doc = { querySelectorAll: sel => (sel === '.ans-job-icon' ? icons : []) };
  const ctx = vm.createContext({ docs: () => [doc], Math, Set, Number, Error });
  vm.runInContext(code, ctx);
  return ctx;
}
{
  // 视频角标 + 音频卡里的 plain 角标 + 纯阅读角标
  const video = makeIcon(['ans-job-icon', 'ans-job-video'], null, 'video');
  const audio = makeIcon(['ans-job-icon'], 'https://mooc1.chaoxing.com/ananas/modules/audio/index_new.html', 'audio');
  const reading = makeIcon(['ans-job-icon'], null, 'reading');
  const c = fixture([video, audio, reading]);
  assert.equal(Array.from(c.videoJobs(), x => x.tag).join(','), 'video,audio', '视频与音频都要进 videoJobs');
  assert.equal(Array.from(c.textJobs(), x => x.tag).join(','), 'reading', '阅读角标才进 textJobs，音频不能被重复计入');
  console.log('PASS 音频任务点（plain ans-job-icon + audio 模块）计入音视频，且不重复计入阅读');
}
{
  // 视频模块 iframe 的角标没有 ans-job-video 类，也不该算音频
  const odd = makeIcon(['ans-job-icon'], 'https://mooc1.chaoxing.com/ananas/modules/video/index.html', 'odd');
  const c = fixture([odd]);
  assert.equal(Array.from(c.videoJobs(), x => x.tag).join(','), '', '只有视频模块不该凭 audio 规则进 videoJobs');
  assert.equal(Array.from(c.textJobs(), x => x.tag).join(','), 'odd');
  console.log('PASS 仅视频模块 iframe 的普通角标仍按阅读处理');
}