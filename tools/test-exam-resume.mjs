import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { randomUUID } from 'node:crypto';
import { startBatchQueue } from '../background/engines/batch-queue.js';

const read = path => fs.readFileSync(new URL('../' + path, import.meta.url), 'utf8');
const panel = read('content/homework/panel.js');
const worker = read('background/service-worker.js');
const examUrl = 'https://mooc1-api.chaoxing.com/exam-ans/mooc2/exam/preview';
const questions = [], writes = [], screenshots = [], imageReads = [], requests = [], logs = [];
const statuses = new Map();
const flag = { tagName: 'svg', closest: selector => selector === '.asFlagBtn' ? {} : null };
const photo = { src: 'https://images.example.test/figure.png', closest: () => null };
let receive, done;
const completed = new Promise(resolve => { done = resolve; });

function editor(value, question, slot) {
  const doc = { defaultView: { Event }, getSelection: () => ({ removeAllRanges() {}, addRange() {} }),
    createRange: () => ({ selectNodeContents() {} }), execCommand: (_command, _ui, text) => {
      writes.push([question, slot]);
      doc.body.textContent = text;
      return true;
    } };
  doc.body = { ownerDocument: doc, textContent: value, dispatchEvent() {}, blur() {},
    focus: options => assert.equal(options.preventScroll, true) };
  return { tagName: 'IFRAME', contentDocument: doc, closest: () => null, blur() {} };
}

function question(type, values = [], images = [flag]) {
  const index = questions.length;
  const root = { matches: () => true, querySelector: () => ({ querySelectorAll: () => images }),
    querySelectorAll: () => [] };
  const clickEl = { hasAttribute: key => key === 'aria-checked', getAttribute: () => 'true',
    querySelector: selector => selector.includes('.check_answer') ? {} : null };
  const fields = values.map((value, slot) => editor(value, index, slot));
  questions.push({ meta: { type, stem: `Question ${index + 1}`, index, blanks: fields.length },
    el: { root, labels: fields.length ? [] : [{ key: 'A', clickEl }], stateInput: fields.length ? null : {}, fields, inputs: [] } });
}

for (let i = 0; i < 50; i++) question(i < 40 ? 'choice' : 'multi');
for (let i = 0; i < 15; i++) question('blank', ['saved']);
question('blank', ['original', ''], [flag, photo]);
for (const size of [2, 1, 4, 2]) question('blank', Array(size).fill(''));

const background = vm.createContext({ run: null, clearTimeout, setTimeout: (fn, ms) => setTimeout(fn, Math.min(ms, 20)),
  crypto: { randomUUID }, startBatchQueue, getConfig: async () => ({ engine: 'api', api: { apiKey: 'fixture' } }),
  cacheKeyOf: async q => q.stem, cached: async () => null, cacheSet: async () => {},
  answerBatchWithAPI: async items => {
    requests.push(...items.map(item => item.question.index));
    return { answers: new Map(items.map(item => [item.id, JSON.stringify(Array(item.question.blanks).fill('new'))])) };
  },
  askEngine() { throw Error('unexpected individual request'); }, AUTH_RE: /401/, RISKY_RE: /captcha/, notify() {},
  pauseRun(_tab, reason) { throw Error(reason); },
  sendTab(_tab, message) { receive(message); if (message.type === 'HW_DONE') done(message.payload); },
});
const ackMarker = "} else if (type === 'HW_FILLED') {";
const ackStart = worker.indexOf(ackMarker) + ackMarker.length;
vm.runInContext(worker.slice(worker.indexOf('async function fillAnswer('), worker.indexOf('async function rerunOne(')) +
  '\nfunction acknowledge(payload) { const tabId = 1, sender = { frameId: 0 }, sendResponse = value => value; ' +
  worker.slice(ackStart, worker.indexOf('} else if (type ===', ackStart)) + '\n}', background);

const HW = { questions };
const context = vm.createContext({ window: { HW }, HW, examPage: true, Date, setTimeout: (fn, ms) => setTimeout(fn, Math.min(ms, 5)),
  answerEpoch: 0, answerIndexes: [], fillMissingOnly: false, stopRequested: false,
  autoRun: false, autoDocument: null, detecting: false, answerPauseReason: '', rewriteConfirm: false, ignoreIncomplete: false,
  rewritePending: new WeakMap(), $: () => ({ classList: { contains: () => true } }),
  els: { start: {}, detect: {}, stop: { disabled: true } }, rows: [],
  ensureCurrentPage: () => true, requireCurrentPage: () => true, engineName: () => 'API',
  cachedAnswer() { throw Error('补答不应在面板里对旧答案查缓存'); }, answersMatch: () => false,
  setRow: (index, status) => statuses.set(index, status), log: text => logs.push(text), setSummary() {}, revealAutoCollapsed() {},
  setBusy: busy => { context.els.stop.disabled = !busy; },
  chrome: { runtime: { onMessage: { addListener: callback => { receive = callback; } },
    sendMessage: ({ type, payload }) => { assert.equal(type, 'HW_FILLED'); return background.acknowledge(payload); } } },
  send: async (type, payload) => {
    if (type === 'GET_CONFIG') return { config: await background.getConfig() };
    if (type === 'HW_START') return background.startRun(payload.questions, 1, examUrl, payload.auto, payload.requestId, 0, payload.wholePage);
    if (type === 'HW_READ_QUESTION_IMAGE') { imageReads.push(payload.src); return { ok: true, data: 'data:image/png;base64,AA==' }; }
    if (type === 'HW_CAPTURE_QUESTION_IMAGE') { screenshots.push(payload); throw Error('整卷补答不应触发截图'); }
    throw Error(type);
  },
});
for (const file of ['extractor.js', 'filler.js', 'question-images.js']) vm.runInContext(read('content/homework/' + file), context);
const slice = (from, to) => panel.slice(panel.indexOf(from), panel.indexOf(to, panel.indexOf(from)));
vm.runInContext(slice('    const collectQuestionImages =', '    els.abtn.addEventListener') +
  slice('    async function startAnswering(', '    els.stop.addEventListener') +
  slice('    chrome.runtime.onMessage.addListener((msg) => {', '\n    readPageQuestions();'), context);

assert.equal(await context.startAnswering({ wholePage: true }), true);
const timeout = setTimeout(() => { throw Error('整卷补答未到达完成状态'); }, 2000);
const result = await completed;
clearTimeout(timeout);
assert.deepEqual(requests.sort((a, b) => a - b), [65, 66, 67, 68, 69]);
assert.equal(result.filled, 5);
assert.equal(result.failed, 0);
assert.equal(writes.length, 10);
assert.ok(writes.every(([index, slot]) => index >= 65 && (index !== 65 || slot !== 0)));
assert.equal(questions[65].el.fields[0].contentDocument.body.textContent, 'original');
assert.ok(questions.every(question => HW.Extractor.isAnswered(question)));
assert.deepEqual(imageReads, [photo.src]);
assert.deepEqual(screenshots, []);
assert.equal([...statuses.values()].filter(s => s === 'skipped').length, 65);
assert.match(logs.at(-1), /全部处理完毕/);
console.log('PASS 整卷 70 题只派发 5 道待补题，回读 10 个空，保留原填内容，零自动截图');

const first = questions[0];
let selected = 'B';
let optionClicks = 0;
first.el.stateInput.value = 'A';
first.el.labels = ['A', 'B'].map(key => {
  let aria = key === 'A' ? 'true' : null;
  const keyEl = {
    classList: { contains: name => name === 'check_answer' && selected === key,
      toggle(name, present) { if (name === 'check_answer' && present) selected = key; } },
    click() { optionClicks++; first.el.stateInput.value = selected; selected = key; },
  };
  const clickEl = {
    querySelector: selector => selector.includes('.check_answer') && selected !== key ? null : keyEl,
    hasAttribute: () => aria !== null, getAttribute: () => aria,
    setAttribute: (_name, value) => { aria = value; },
  };
  return { key, keyEl, clickEl };
});
assert.equal(HW.Extractor.currentAnswer(first), 'B', '旧 aria 不应与当前蓝色选项拼成 AB');
context.cachedAnswer = async q => q === first ? 'A' : null;
const corrected = new Promise(resolve => { done = resolve; });
assert.equal(await context.startAnswering({ fromIndex: 0, only: true, force: true }), true);
const correctionTimeout = setTimeout(() => { throw Error('单题纠错未到达完成状态'); }, 2000);
const correctedRun = await corrected;
clearTimeout(correctionTimeout);
assert.equal(correctedRun.filled, 1);
assert.equal(optionClicks, 1);
assert.equal(first.el.stateInput.value, 'A');
assert.equal(HW.Filler.verify(first, 'A'), true);
assert.deepEqual(requests, [65, 66, 67, 68, 69], '已验证的答案不再调用 AI');
console.log('PASS 单选展示与旧字段不一致时，左键用可信答案纠错并同步答案字段');
