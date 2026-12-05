import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { formalSources } from './release/formal-sources.mjs';

const source = process.argv.includes('--formal')
  ? formalSources(fileURLToPath(new URL('../', import.meta.url))).get('content/course/task-follow.js')
  : readFileSync(new URL('../content/course/task-follow.js', import.meta.url), 'utf8');
const hasLocalMode = source.includes('  async function testMode(');
const list = 'https://mobilelearn.chaoxing.com/page/active/stuActiveList?courseid=1&clazzid=2&cpi=3';
const quiz = 'https://mobilelearn.chaoxing.com/page/quiz/stu/answerQuestion2?activeId=7';

async function visit(url, patch = {}, ids = [], tabId = 5, grabLeft) {
  const state = { active: true, startedAt: 1, ownerTabId: 5, currentId: '7', queue: [{ id: 'old' }], permanent: {}, ...patch };
  const store = { hwTaskState: state };
  const rows = ids.map(id => ({
    getAttribute: key => ({ activestatus: '1', activeid: id, activetype: grabLeft == null ? '42' : '4' })[key],
    querySelector: sel => sel === '.right-content span' ? { textContent: grabLeft } : null,
  }));
  const location = new URL(url);
  const document = { querySelector: () => null, querySelectorAll: sel => sel === '.bottomList li' ? rows : [], body: { innerText: '' }, readyState: 'complete' };
  const ctx = vm.createContext({ window: {}, chrome: {
    runtime: { sendMessage: async () => ({ ok: true, tabId }) },
    storage: { local: { get: async key => ({ [key]: structuredClone(store[key]) }), set: async obj => Object.assign(store, obj) } },
  }, URL, URLSearchParams, document, location, sessionStorage: { setItem() {}, getItem() {} }, setTimeout: fn => { fn(); }, console });
  vm.runInContext(source, ctx);
  await new Promise(resolve => setImmediate(resolve));
  return { state: store.hwTaskState, location };
}

assert.equal((await visit(list, {}, ['7'], 6)).location.href, list);
assert.equal((await visit(quiz, {}, [], 6)).state.permanent['7'], undefined);
const empty = await visit(list);
assert.equal(empty.state.queue.length, 0);
assert.equal(empty.state.active, false);
const single = await visit(list, { onlyId: 'gone' }, ['7']);
assert.equal(single.state.active, false);
assert.equal(single.location.href, list);
const ordered = await visit(list, { fromId: '8' }, ['7', '8', '9']);
assert.equal(ordered.location.searchParams.get('activeId'), '8');
assert.equal((await visit(list, { endAt: 1 }, ['7'])).location.href, list);
assert.equal((await visit(list, { ownerTabId: undefined }, ['7'])).state.active, false);
for (const [left, ms] of [['剩余 1分30秒', 90000], ['剩余时间：02:05', 125000], ['剩余 1分钟', 1000]]) {
  const before = Date.now();
  const { state } = await visit(list, {}, ['7'], 5, left);
  assert.ok(state.queue[0].deadline >= before + ms && state.queue[0].deadline <= Date.now() + ms);
}
assert.equal((await visit(list, {}, ['7'], 5, '12:35')).state.queue[0].deadline, undefined);
console.log('任务标签隔离、空清单、指定任务消失、起始顺序、托管到期和旧状态检查通过');

async function submit(scenario) {
  let active = true;
  let clicked = 0;
  const location = new URL(quiz);
  const body = { innerText: '已有条目已提交' };
  const button = { textContent: '完成答题', className: 'submit-btn', scrollIntoView() {}, click() {
    clicked++;
    if (scenario === 'other-page') location.pathname = '/login';
    if (scenario === 'receipt-page') location.pathname = '/page/quiz/stu/quizStudentQuestion';
  } };
  const ctx = vm.createContext({
    document: { body, querySelectorAll: () => [button] }, location, norm: text => text.trim(), visible: () => true,
    R: { quizView: /quizStudentQuestion/ },
    wait: async ms => { if (scenario === 'stopped' && ms === 400) active = false; },
    requireCurrentTask: async () => { if (!active) throw new Error('托管已停止'); },
  });
  vm.runInContext(source.slice(source.indexOf('  async function submitPage()'), source.indexOf('  async function onQuiz(')), ctx);
  if (scenario === 'receipt-page') await ctx.submitPage();
  else await assert.rejects(ctx.submitPage(), scenario === 'stopped' ? /托管已停止/ : /未确认成功/);
  assert.equal(clicked, scenario === 'stopped' ? 0 : 1);
}

for (const scenario of ['stopped', 'other-page', 'stale-receipt', 'receipt-page']) await submit(scenario);
console.log('停止后拦截提交、无关跳转和旧回执不算完成、练习回执页可确认');

const adapter = readFileSync(new URL('../content/homework/adapters/chaoxing.js', import.meta.url), 'utf8');
const detection = readFileSync(new URL('../content/homework/ai-extractor.js', import.meta.url), 'utf8');
const topicHandler = source.slice(source.indexOf('  async function onTopic('), source.indexOf('  async function toggle('));

async function discuss({ heading = '主题讨论', body = '', delay = 0, ignoreIncomplete = false, previousReply = false, receiveReply = true }) {
  const questions = [];
  const replies = previousReply ? [{ textContent: '模拟回复', querySelector: () => null }] : [];
  const results = [];
  let clicks = 0;
  let waits = 0;
  const box = { value: '', focus() {}, dispatchEvent() {} };
  const button = { click() { clicks++; if (receiveReply) replies.push({ textContent: box.value, querySelector: () => null }); } };
  const node = (textContent) => ({ nodeType: 1, childNodes: [{ nodeType: 3, data: textContent }], textContent });
  const title = { ...node(heading), closest: () => ({ querySelector: () => waits >= delay && body ? node(body) : null }) };
  const document = {
    querySelector: (selector) => ({ '.topicDetail_detail .topicDetail_title': title, '.topicDetail_editContainer textarea': box })[selector],
    querySelectorAll: (selector) => selector === '.addReply' ? [button] : replies,
    body: { innerText: '暂无回复' },
  };
  const HW = {};
  const ctx = vm.createContext({
    HW, window: { HW }, document, Event, USER_KEY: 'hwUserName',
    location: { pathname: '/course/topic/v3/bbs/1234567812345678_topicDiscuss/replysList' },
    chrome: { storage: { local: { get: async () => ({ config: { ignoreIncomplete } }), set: async () => {} } } },
    wait: async () => { waits++; }, norm: (text) => text.trim(), visible: () => true,
    ask: async (question) => { questions.push(question.stem); return '模拟回复'; },
    stepCheck: async () => {}, testMode: async () => false, finish: async (status, reason) => results.push({ status, reason }),
  });
  vm.runInContext(adapter + '\n;\n' + detection + '\n;\n' + topicHandler, ctx);
  await ctx.onTopic();
  return { questions, clicks, value: box.value, status: results[0].status };
}

const noStem = { questions: [], clicks: 0, value: '', status: 'skip' };
assert.deepEqual(await discuss({}), noStem);
assert.deepEqual(await discuss({ ignoreIncomplete: true }), noStem);
assert.deepEqual(await discuss({ body: '根据教材第 42 页回答。' }), noStem);
const stem = '怎样理解文化自信？';
const answered = { questions: [stem], clicks: 1, value: '模拟回复', status: 'done' };
assert.deepEqual(await discuss({ heading: stem }), answered);
assert.deepEqual(await discuss({ body: stem, delay: 2 }), answered);
console.log('无题干讨论不请求 AI 或发布，缺材料遵循开关，正文异步加载后可读取');
assert.deepEqual(await discuss({ heading: stem, previousReply: true }), answered);
assert.deepEqual(await discuss({ heading: stem, previousReply: true, receiveReply: false }), { ...answered, status: 'fail' });
console.log('讨论中已有同文回复时，仅新增同文回复才作为提交回执');

/* 测试模式：填完不提交——投票不点提交、抢答不点「抢」，只记一条待人工核对的记录 */
const helpers = source.slice(source.indexOf('  const KEY ='), source.indexOf('  /* 当前登录用户名'))
  + (hasLocalMode ? source.slice(source.indexOf('  /* 测试模式：只填不交'), source.indexOf('  async function onQuiz(')) : '');

async function vote(test) {
  let submitted = 0, clicked = 0, finished = null;
  const a = { textContent: '正确', click() { clicked++; } };
  const li = { classList: { contains: () => true }, getClientRects: () => [1], querySelector: (sel) => sel === 'a' ? a : null };
  const store = { hwTaskState: { active: true, currentId: '7', permanent: {} } };
  const document = {
    querySelector: (sel) => sel.startsWith('.vote-info') ? { textContent: '判断：地球是圆的' } : null,
    querySelectorAll: (sel) => sel === '.question-lists li.question-list' ? [li] : [],
  };
  const ctx = vm.createContext({
    HW: { AIDetection: { incomplete: () => '' } }, document, pageTaskId: '7',
    getComputedStyle: () => ({ visibility: 'visible' }), setTimeout: (fn) => { fn(); },
    chrome: { storage: { local: {
      get: async (key) => key === 'config' ? { config: { taskTestMode: test } } : { [key]: structuredClone(store[key]) },
      set: async (obj) => Object.assign(store, structuredClone(obj)),
    } } },
    waitFor: async () => ({}), ask: async () => '对', stepCheck: async () => {},
    submitPage: async () => { submitted++; }, finish: async (status) => { finished = status; },
  });
  vm.runInContext(helpers + '\n;\n' + source.slice(source.indexOf('  async function onVote('), source.indexOf('  /* ---------- 抢答')), ctx);
  await ctx.onVote({});
  return { submitted, clicked, finished, held: store.hwTaskState.permanent['7']?.reason || '' };
}

const voteOff = await vote(false);
assert.deepEqual({ submitted: voteOff.submitted, finished: voteOff.finished }, { submitted: 1, finished: 'done' });
const voteOn = await vote(true);
if (hasLocalMode) {
  assert.equal(voteOn.submitted, 0);
  assert.equal(voteOn.finished, null);
  assert.match(voteOn.held, /测试模式/);
} else assert.deepEqual(voteOn, voteOff);

async function grab({
  test = false, mode = 'blank', stem = '填空题：中国的首都是____', answer = '北京', time = 20000,
  askMs = 0, checkMs = 0, hostTime = Infinity, clears = false, askFails = false, stop = false, changes = false,
} = {}) {
  let clicked = 0, finished = null, reason = '', asks = 0, now = 100000;
  const body = { innerText: '' };
  const box = { value: '', getClientRects: () => [1], focus() {}, dispatchEvent() { if (clears) this.value = ''; } };
  const stemEl = { value: stem };
  const btn = { getClientRects: () => [1], click() { clicked++; body.innerText = '抢答成功'; } };
  const document = {
    body,
    querySelector: (sel) => ({ '#quickAnswer': {}, '.list-info-operate textarea': stemEl, '#answerButton textarea': box, '#qiangdabutton.enable': btn })[sel] || null,
    querySelectorAll: () => [],
  };
  const state = {
    active: true, currentId: '7', startedAt: 1, permanent: {}, endAt: now + hostTime,
    queue: [{ id: '7', deadline: time === null ? null : now + time }],
  };
  const store = { hwTaskState: state };
  const ctx = vm.createContext({
    HW: {}, document, pageTaskId: '7', pageStartedAt: 1, Date: { now: () => now },
    Event, getComputedStyle: () => ({ visibility: 'visible' }), setTimeout: (fn, ms) => { now += ms; fn(); },
    chrome: { storage: { local: {
      get: async (key) => key === 'config' ? { config: { taskGrabMode: mode, taskTestMode: test } } : { [key]: structuredClone(store[key]) },
      set: async (obj) => Object.assign(store, structuredClone(obj)),
    } } },
    waitFor: async () => ({}),
    ask: async () => { asks++; now += askMs; if (askFails) throw new Error('取答案失败'); return answer; },
    stepCheck: async () => { now += checkMs; if (stop) state.active = false; if (changes) stemEl.value = '填空题：另一道题____'; },
    finish: async (status, detail) => { finished = status; reason = detail; },
  });
  const currentTask = source.slice(source.indexOf('  async function requireCurrentTask('), source.indexOf('  /* 任务页处理完'));
  const handler = source.slice(source.indexOf('  const grabStem ='), source.indexOf('  /* ---------- 讨论'));
  vm.runInContext([helpers, currentTask, handler].join('\n'), ctx);
  await ctx.onGrab();
  return { clicked, finished, reason, asks, filled: box.value, held: store.hwTaskState.permanent['7']?.reason || '' };
}

const grabOff = await grab();
assert.deepEqual({ clicked: grabOff.clicked, finished: grabOff.finished }, { clicked: 1, finished: 'done' });
assert.equal(grabOff.filled, '北京');
const grabOn = await grab({ test: true });
if (hasLocalMode) {
  assert.equal(grabOn.clicked, 0);
  assert.equal(grabOn.finished, null);
  assert.equal(grabOn.filled, '北京');
  assert.match(grabOn.held, /测试模式/);
} else assert.deepEqual(grabOn, grabOff);
for (const [options, reason, asks] of [
  [{ stem: '' }, /题干为空/, 0],
  [{ stem: '填空题：____' }, /题干为空/, 0],
  [{ stem: '简答题：请解释符号（）', mode: 'all' }, /不是填空题/, 0],
  [{ mode: 'off' }, /未处理/, 0],
  [{ answer: '' }, /未返回可用/, 1],
  [{ answer: '无法确定' }, /未返回可用/, 1],
  [{ askFails: true }, /取答案失败/, 1],
  [{ clears: true }, /未成功填入/, 1],
  [{ time: null }, /无法确认/, 0],
  [{ time: 999 }, /时间不足/, 0],
  [{ time: 3000, askMs: 2400 }, /时间不足/, 1],
  [{ time: 5000, checkMs: 4300 }, /时间不足/, 1],
  [{ hostTime: 1100 }, /时间不足/, 1],
  [{ stop: true }, /托管已停止/, 1],
  [{ changes: true }, /题干已变化/, 1],
]) {
  const result = await grab(options);
  assert.equal(result.clicked, 0, JSON.stringify(options));
  assert.equal(result.asks, asks, JSON.stringify(options));
  assert.match(result.reason, reason);
}
console.log('模拟抢答核对题型、题干、答案回填和截止时间');

/* 交卷：测试模式不点提交 */
async function quizGate(test) {
  let submitted = 0, finished = null;
  const store = { hwTaskState: { active: true, currentId: '7', permanent: {} } };
  const ctx = vm.createContext({
    document: { body: { innerText: '' }, querySelectorAll: () => [{}] }, pageTaskId: '7',
    chrome: { storage: { local: {
      get: async (key) => key === 'config' ? { config: { taskTestMode: test } } : { [key]: structuredClone(store[key]) },
      set: async (obj) => Object.assign(store, structuredClone(obj)),
    } } },
    HW: { AIDetection: { incomplete: () => '' } },
    waitFor: async () => ({}), submitBtn: () => ({}), stepCheck: async () => {},
    readQuiz: () => [{ stem: '1+1=?', options: [{ key: 'A', text: '2' }], kind: 'choice' }],
    fillQuizPage: async () => ['题干：1+1=? 答案：A'],
    submitPage: async () => { submitted++; },
    finish: async (status) => { finished = status; },
    setTimeout: (fn) => { fn(); },
  });
  vm.runInContext(helpers + '\n;\n' + source.slice(source.indexOf('  async function onQuiz('), source.indexOf('  /* ---------- 投票')), ctx);
  await ctx.onQuiz({});
  return { submitted, finished, held: store.hwTaskState.permanent['7']?.reason || '' };
}

const quizOff = await quizGate(false);
assert.deepEqual({ s: quizOff.submitted, f: quizOff.finished }, { s: 1, f: 'done' });
const quizOn = await quizGate(true);
if (hasLocalMode) {
  assert.equal(quizOn.submitted, 0);
  assert.equal(quizOn.finished, null);
  assert.match(quizOn.held, /测试模式/);
} else assert.deepEqual(quizOn, quizOff);

/* 讨论：测试模式不点发布回复 */
async function topicGate(test) {
  let clicks = 0, finished = null;
  const replies = [];
  const box = { value: '', focus() {}, dispatchEvent() {} };
  const btn = { getClientRects: () => [1], click() { clicks++; replies.push({ textContent: box.value }); } };
  const store = { hwTaskState: { active: true, currentId: '7', permanent: {} } };
  const ctx = vm.createContext({
    document: { body: { innerText: '暂无回复' }, querySelectorAll: (sel) => sel === '.addReply' ? [btn] : replies },
    pageTaskId: '7', USER_KEY: 'hwUserName', Event,
    HW: { CXAdapter: { discussion: () => ({ stem: '怎样理解文化自信？', box }) }, AIDetection: { incomplete: () => '' } },
    location: { pathname: '/course/topic/v3/bbs/1234567812345678_topicDiscuss/replysList' },
    getComputedStyle: () => ({ visibility: 'visible' }),
    chrome: { storage: { local: {
      get: async (key) => key === 'config' ? { config: { taskTestMode: test } } : key === 'hwTaskTopics' ? {} : { [key]: structuredClone(store[key]) },
      set: async (obj) => Object.assign(store, structuredClone(obj)),
    } } },
    ask: async () => '模拟回复', stepCheck: async () => {},
    finish: async (status) => { finished = status; },
    setTimeout: (fn) => { fn(); },
  });
  vm.runInContext(helpers + '\n;\n' + source.slice(source.indexOf('  async function onTopic('), source.indexOf('  async function toggle(')), ctx);
  await ctx.onTopic({});
  return { clicks, finished, held: store.hwTaskState.permanent['7']?.reason || '' };
}

const topicOff = await topicGate(false);
assert.deepEqual({ c: topicOff.clicks, f: topicOff.finished }, { c: 1, f: 'done' });
const topicOn = await topicGate(true);
if (hasLocalMode) {
  assert.equal(topicOn.clicks, 0);
  assert.equal(topicOn.finished, null);
  assert.match(topicOn.held, /测试模式/);
} else assert.deepEqual(topicOn, topicOff);
console.log(hasLocalMode ? '本地测试模式拦住四类提交' : '四类模拟提交均按正式规则处理，旧测试配置不起作用');
