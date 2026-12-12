import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const output = path.join(root, '.tmp-settings-tests');
fs.mkdirSync(output, { recursive: true });
const profile = fs.mkdtempSync(path.join(output, 'chrome-'));
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
function fixture() {
  window.testCalls = [];
  window.testConfig = { engine: 'api', subjMode: 'ask', verify2: true, api: { iface: 'openai', apiKey: 'fixture-old-3eb1', baseURL: 'https://api.deepseek.com/v1', model: 'deepseek-chat' }, bridge: { delayMin: 3000, delayMax: 8000, newChat: true } };
  window.testKeys = [{ id: 'old', key: 'fixture-old-3eb1', iface: 'openai', baseURL: 'https://api.deepseek.com/v1', model: 'deepseek-chat', savedAt: Date.now() }, { id: 'other', key: 'fixture-other-4abc', iface: 'anthropic', baseURL: 'https://ark.cn-beijing.volces.com/api/coding', model: 'doubao-seed-code', savedAt: Date.now() }];
  if (location.search.includes('empty')) { testKeys = []; testConfig.api = { iface: 'auto', baseURL: '', model: '', apiKey: '' }; }
  const merge = (target, value) => { for (const [k,v] of Object.entries(value)) { if (v && typeof v === 'object' && !Array.isArray(v)) merge(target[k] ||= {}, v); else target[k] = v; } return target; };
  window.chrome = { runtime: { id: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', getManifest: () => ({ version: '0.9.13' }), sendMessage: async ({ type, payload }) => {
    testCalls.push({ type, payload: structuredClone(payload) });
    if (window.testFailure === type) return { ok: false, error: '模拟失败，请重试' };
    if (type === 'GET_CONFIG') return { ok: true, config: structuredClone(testConfig) };
    if (type === 'KEY_LIST') return { ok: true, list: structuredClone(testKeys) };
    if (type === 'SET_CONFIG') { merge(testConfig, payload); return { ok: true, config: structuredClone(testConfig) }; }
    if (type === 'KEY_SAVE') {
      const api = { apiKey: payload.key, iface: 'openai', baseURL: 'https://api.deepseek.com/v1', model: 'deepseek-chat' };
      testKeys = [{ id: 'new', key: payload.key, ...api, savedAt: Date.now() }, ...testKeys.filter(r => r.key !== payload.key)];
      merge(testConfig, { api }); return { ok: true, detected: api, list: structuredClone(testKeys) };
    }
    if (type === 'KEY_USE') { const r = testKeys.find(r => r.id === payload.id); merge(testConfig, { api: { apiKey: r.key, iface: r.iface, baseURL: r.baseURL, model: r.model } }); return { ok: true }; }
    if (type === 'KEY_REMOVE') { testKeys = testKeys.filter(r => r.id !== payload.id); if (testConfig.api.apiKey === payload.key) testConfig.api.apiKey = ''; return { ok: true }; }
    if (type === 'CACHE_CLEAR') return { ok: true, count: window.testMemoryCount || 0 };
    if (type === 'HW_ISSUE_LIST') return { ok: true, issues: [{stage:'刷课跳过',message:'测试失败',course:'课程甲',chapter:'第一节',task:'第二页签',action:'跳过并继续，未计完成',stack:'Error: 测试失败',details:'测试上下文',sceneSummary:{status:'captured',documents:3,unreadable:1,truncated:true},at:new Date().toISOString(),version:'0.9.14'}], total: 1, offset: 0 };
    if (type === 'TEST_API') return { ok: true, reply: '测试通过' };
    return { ok: true };
  } }, permissions: { contains: async () => !window.testDenyPermission, request: async () => !window.testDenyPermission }, storage: { onChanged: { addListener() {} } } };
}
async function checks() {
  const $ = id => document.getElementById(id), results = [];
  const wait = ms => new Promise(r => setTimeout(r, ms));
  const until = async fn => { for (let i=0;i<100;i++) { if (fn()) return; await wait(10); } throw new Error('等待界面超时'); };
  const ok = (v, msg = 'assertion failed') => { if (!v) throw new Error(msg); };
  const check = async (name, fn) => { try { await fn(); results.push({ name, ok: true }); } catch (e) { results.push({ name, ok: false, error: e.message }); } };
  const click = async id => { $(id).click(); await wait(30); };
  const select = (id, value) => {
    if (id === 'engine') { document.querySelector(`.side [data-engine="${value}"]`).click(); return; }
    $(id).value = value;
    $(id).dispatchEvent(new Event('change'));
  };
  await until(() => !$('appFields').disabled);
  await check('答题入口独立，首屏优先显示当前模式的操作', async () => {
    ok($('keyEditor').hidden && !$('changeKey').hidden, '已有 Key 应先显示更换入口');
    ok(!$('savedKeySettings').hidden && !$('save').disabled, 'API 答题页应直接给保存入口');
    $('changeKey').click();
    ok(!$('keyEditor').hidden && !$('cancelKeyEdit').hidden);
    $('cancelKeyEdit').click();
    ok($('keyEditor').hidden && !$('changeKey').hidden);
    select('engine', 'bridge');
    ok(!$('save').disabled && $('apiFields').hidden && !$('bridgeFields').hidden);
    ok($('answerPrefs').compareDocumentPosition($('save')) & Node.DOCUMENT_POSITION_FOLLOWING, '保存入口应位于作答偏好之后');
    ok($('msg').textContent === '', '设置加载完成后应清除读取提示');
    select('engine', 'api');
  });
  await check('常用选项直接点选，下拉保留标签、键盘和单弹层行为', async () => {
    for (const id of ['model','watchSections']) {
      ok($(id).hidden && $(id+'-trigger'), '原生下拉未替换：'+id);
      ok(document.querySelector('label[for="'+id+'-trigger"]'), '标签未关联：'+id);
    }
    for (const id of ['provider','subjMode','bridgeProvider','bridgeViewMode']) {
      const group = $(id).nextElementSibling;
      ok($(id).hidden && group.getAttribute('role') === 'radiogroup', '点选组未生成：'+id);
      ok(group.querySelectorAll('input[type="radio"]').length === $(id).options.length, '有选项遗漏：'+id);
    }
    select('engine', 'bridge');
    ok(location.hash === '#web' && $('engine').value==='bridge' && !$('bridgeFields').hidden && $('apiFields').hidden);
    select('engine','api');
    ok(location.hash === '#api' && !$('apiFields').hidden && $('bridgeFields').hidden);
    const trigger = $('model-trigger');
    trigger.focus();
    ok(getComputedStyle(trigger).outlineStyle === 'none', '键盘焦点仍有外圈');
    $('watchSections-trigger').click();trigger.click();
    ok(document.querySelectorAll('body>.ddlist:not(.hidden)').length===1);
    trigger.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}));
    ok(!document.querySelector('body>.ddlist:not(.hidden)'));
  });
  await check('Key 输入框聚焦无外圈，标题留在左侧', async () => {
    $('changeKey').click();
    const input=$('apiKey'),label=document.querySelector('label[for="apiKey"]');
    input.focus();await wait(220);
    const style=getComputedStyle(input);
    ok(style.outlineStyle === 'none' && style.boxShadow === 'none', 'Key聚焦不能增加外框或光晕');
    ok(label.getBoundingClientRect().right <= input.getBoundingClientRect().left + 1 || label.getBoundingClientRect().bottom <= input.getBoundingClientRect().top + 1, '标题不应压住输入框');
    input.value='';
  });
  await check('输入框、下拉与步进器统一圆角，聚焦无外圈', async () => {
    const radius = getComputedStyle($('apiKey')).borderTopLeftRadius;
    for (const id of ['apiKey', 'baseURL', 'delayMin', 'delayMax']) {
      select('engine', id.startsWith('delay') ? 'bridge' : 'api');
      const input = $(id);
      input.focus(); await wait(220);
      const style = getComputedStyle(input);
      ok(style.outlineStyle === 'none' && style.boxShadow === 'none', id + ' 聚焦仍有外圈');
      /* 数字框的圆角和边框在步进器外框上，输入框自身没有 */
      const box = input.closest('.stepper') || input;
      ok(getComputedStyle(box).borderTopLeftRadius === radius, id + ' 圆角不一致');
    }
    const trig = $('model-trigger');
    ok(trig && getComputedStyle(trig).borderTopLeftRadius === radius, '模型下拉圆角不一致');
    select('engine', 'api'); document.activeElement.blur();
  });
  await check('数字步进器按 step 加减并卡在 min/max，隐藏原生上下箭头', async () => {
    const stepper = $('delayMin').closest('.stepper');
    ok(getComputedStyle($('delayMin')).appearance === 'textfield', '原生上下箭头没去掉');
    const plus = stepper.querySelector('button[data-step="1"]'), minus = stepper.querySelector('button[data-step="-1"]');
    select('engine', 'bridge'); // 间隔输入框在网页答题区块里，区块禁用时按钮点不动
    $('delayMin').value = '3'; plus.click();
    ok($('delayMin').value === '3.5', '加号应按 step 0.5 递增：' + $('delayMin').value);
    $('delayMin').value = '1'; minus.click();
    ok($('delayMin').value === '1', '已到下限不应再减');
    $('delayMin').value = '3';
    select('engine', 'api');
    const host = $('taskHostMin').closest('.stepper');
    $('taskHostMin').value = '30'; host.querySelector('button[data-step="1"]').click();
    ok($('taskHostMin').value === '30', '已到上限不应再加');
    $('taskHostMin').value = '1';
  });
  await check('恢复默认先弹确认，取消后不改动任何设置', async () => {
    const trigger = $('resetSettings');
    ok(trigger && !trigger.disabled, '保存设置旁应有可用的恢复默认按钮');
    trigger.focus();
    trigger.click();
    ok($('resetConfirm').matches(':modal') && document.activeElement === $('resetCancel'), '确认框应阻止背景操作，并先聚焦取消');
    $('resetCancel').click();
    ok(!$('resetConfirm').open && document.activeElement === trigger && !testCalls.some(x => x.type === 'RESET_CONFIG'), '取消后应回到原按钮，不发出恢复请求');
  });
  await check('切换接口类型保留已填的地址和模型', async () => {
    $('baseURL').value = 'https://api.deepseek.com/v1'; $('baseURL').dispatchEvent(new Event('change'));
    select('model', 'deepseek-chat');
    select('provider', 'anthropic');
    ok($('baseURL').value === 'https://api.deepseek.com/v1' && $('model').value === 'deepseek-chat', '切换接口类型清空了已填内容');
    $('baseURL').value = ''; select('provider', 'anthropic');
    ok($('baseURL').value === 'https://ark.cn-beijing.volces.com/api/coding', '地址为空时应填入该类型的预设');
    $('baseURL').value = 'https://api.deepseek.com/v1'; $('baseURL').dispatchEvent(new Event('change'));
    select('provider', 'openai');
  });
  await check('分段按钮切换时整条大小不变，说明文字各占一行', async () => {
    const group = $('provider').nextElementSibling;
    const widthOf = () => Math.round(group.getBoundingClientRect().width);
    const before = widthOf();
    for (const radio of group.querySelectorAll('input[type="radio"]')) {
      radio.click(); await wait(30);
      ok(widthOf() === before, '切换选项后分段按钮宽度变了：' + $('provider').value);
    }
    const lineHeight = parseFloat(getComputedStyle($('providerHint')).lineHeight);
    for (const value of ['auto', 'openai', 'anthropic']) {
      select('provider', value); await wait(30);
      ok($('providerHint').getBoundingClientRect().height <= lineHeight + 1, '接口类型说明换成了两行：' + value);
    }
  });
  await check('模型下拉按接口地址所属服务商给出，不串服务商', async () => {
    select('provider', 'openai');
    const labels = () => [...$('model').options].map(o => o.textContent);
    const trigger = $('model-trigger');
    const count = document.querySelectorAll('body > .ddlist').length;
    ok(!$('model-trigger').disabled, '模型下拉加载后应可用');
    $('baseURL').value = 'https://api.deepseek.com/v1'; $('baseURL').dispatchEvent(new Event('change'));
    ok(labels().includes('deepseek-chat') && !labels().includes('glm-4-flash'), 'DeepSeek 地址出现了别家模型');
    ok(labels().join(',') === 'deepseek-flash,deepseek-chat,deepseek-reasoner', 'DeepSeek 下拉应为 flash、chat、reasoner 三项');
    $('baseURL').value = 'https://open.bigmodel.cn/api/paas/v4'; $('baseURL').dispatchEvent(new Event('change'));
    ok(!labels().includes('deepseek-chat') && labels().includes('glm-4-flash'), '换智谱后仍列 DeepSeek 模型');
    ok($('model').value === 'glm-4-flash');
    $('baseURL').value = 'https://api.deepseek.com/v1'; $('baseURL').dispatchEvent(new Event('change'));
    ok($('model-trigger') === trigger && document.querySelectorAll('body > .ddlist').length === count, '更新模型选项后应复用原控件和弹层');
  });
  await check('设置复选框使用一致的中性色，切到网页答题后接口选项禁用', async () => {
    for (const input of document.querySelectorAll('input[type="checkbox"]')) {
      const rgb = getComputedStyle(input).accentColor.match(/\d+/g)?.map(Number);
      ok(rgb?.length === 3 && Math.max(...rgb) - Math.min(...rgb) < 40, input.id + ' 仍是蓝色勾选态');
    }
    select('engine', 'bridge');
    try {
      await until(() => $('provider').nextElementSibling.querySelector('input[type="radio"]').matches(':disabled'));
      ok(!document.querySelector('[data-sec="web"]').disabled);
    } finally { select('engine', 'api'); }
  });
  await check('常用分区排在前面，短说明随设置显示，反馈步骤直接可见', async () => {
    ok([...document.querySelectorAll('.side button')].map(b => b.dataset.sec).join(',') === 'api,web,course,upd,other', '侧栏分区顺序不对');
    ok(!document.querySelector('button.help'), '说明仍藏在问号按钮里');
    select('engine', 'bridge');
    const note = $('bridgeProviderNote');
    ok(note.textContent.includes('无需 API Key') && note.getBoundingClientRect().height > 0, '提供方说明没有显示');
    document.querySelector('[data-sec="other"]').click();
    const steps = document.querySelector('.diag-feedback .group-note');
    ok(steps.getBoundingClientRect().height > 0 && steps.textContent.includes('导出异常记录'), '反馈步骤没有显示');
    ok(!document.querySelector('.setting-fold, .setting-details'), '设置页不应再有折叠块');
    select('engine', 'api');
  });
  await check('默认进入应用设置，所有已保存Key仅显示尾号', () => {
    ok(location.hash === '#api' && !$('sec-app').hidden && $('sec-other').hidden);
    ok($('savedKeys').children.length === 2 && $('apiKey').value === '');
    ok($('keyStatus').textContent.includes('3eb1') && !document.body.innerText.includes('fixture-old-3eb1'));
  });
  await check('豆包打开方式默认分屏，可保存新窗口并切回分屏', async () => {
    select('engine','bridge');
    ok($('bridgeViewMode').value==='split');
    select('bridgeViewMode','window');await click('save');
    ok(!('api' in testCalls.findLast(call => call.type === 'SET_CONFIG').payload), '网页模式不应覆盖接口配置');
    ok(testConfig.bridge.viewMode==='window' && $('msg').textContent.includes('已保存'));
    select('bridgeViewMode','split');await click('save');
    ok(testConfig.bridge.viewMode==='split');select('engine','api');
  });
  await check('清除确认开关立即保存，保存失败回退，计数失败不清除', async () => {
    document.querySelector('[data-sec="other"]').click();
    try {
      await click('memNever'); ok(testConfig.clearAck === true);
      await click('memNever'); ok(testConfig.clearAck === false);
      window.testFailure = 'SET_CONFIG';
      await click('memNever'); ok(!$('memNever').checked && !$('memClear').disabled);
      window.testFailure = 'CACHE_CLEAR';
      await click('memClear'); ok($('memConfirm').hidden && $('memCount').textContent.includes('失败'));
      window.testFailure = null;
      window.testMemoryCount = 3;
      await click('memClear'); ok(!$('memConfirm').hidden && $('memConfirmBody').textContent.includes('3 条'));
      await click('memCancel'); ok($('memConfirm').hidden);
      ok(testCalls.filter(call => call.type === 'CACHE_CLEAR').every(call => call.payload.dryRun));
    } finally {
      window.testFailure = null;
      window.testMemoryCount = 0;
      document.querySelector('[data-sec="api"]').click();
    }
  });
  await check('诊断展示跳过任务的课程、章节、处理结果、堆栈和上下文', async () => {
    document.querySelector('[data-sec="other"]').click();await wait(30);
    const text=$('issueList').textContent;
    for(const value of ['课程甲','第一节','第二页签','跳过并继续','Error: 测试失败','测试上下文','已附 3 个','1 个无法读取','已截断']) ok(text.includes(value),value);
    document.querySelector('[data-sec="api"]').click();await wait(30);
  });
  await check('晚返回的旧诊断请求不会覆盖最新结果', async () => {
    const send = chrome.runtime.sendMessage;
    const replies = [];
    chrome.runtime.sendMessage = message => message.type === 'HW_ISSUE_LIST'
      ? new Promise(resolve => replies.push(resolve)) : send(message);
    try {
      document.querySelector('[data-sec="other"]').click();
      $('issueRefresh').click();
      const result = message => ({ ok: true, total: 1, offset: 0, issues: [{ stage: '诊断', message, at: Date.now() }] });
      replies[1](result('新结果'));
      await until(() => $('issueList').textContent.includes('新结果'));
      replies[0](result('旧结果'));
      await wait(0);
      ok($('issueList').textContent.includes('新结果'), '旧诊断结果覆盖了新结果');
    } finally {
      chrome.runtime.sendMessage = send;
      document.querySelector('[data-sec="api"]').click();
    }
  });
  await check('临时Key默认重置旧供应商并自动探测，不加入列表', async () => {
    $('changeKey').click();
    /* 接口设置保持成当前 Key 已保存的样子（等于用户没动过），临时 Key 才走自动识别 */
    $('baseURL').value = testConfig.api.baseURL; $('baseURL').dispatchEvent(new Event('change'));
    select('model', testConfig.api.model);
    $('apiKey').value = 'fixture-temp-5xyz'; await click('tempKey');
    ok(testConfig.api.apiKey === 'fixture-temp-5xyz' && testConfig.api.iface === 'auto');
    ok(testConfig.api.baseURL === '' && testConfig.api.model === '' && testKeys.length === 2);
    ok($('apiKey').value === '' && $('keyStatus').textContent.includes('未加入已保存列表'));
  });
  await check('切换已保存Key恢复对应接口，并正确标记当前项', async () => {
    $('savedKeys').children[1].querySelector('button').click(); await wait(30);
    ok(testConfig.api.apiKey === 'fixture-other-4abc' && testConfig.api.iface === 'anthropic');
    ok($('provider').value === 'anthropic' && $('savedKeys').children[1].querySelector('button').disabled);
  });
  await check('删除当前Key会传递id和key，同时停用且不影响其他记录', async () => {
    $('savedKeys').children[1].querySelectorAll('button')[1].click(); await wait(30);
    const call = testCalls.findLast(x => x.type === 'KEY_REMOVE');
    ok(call.payload.id === 'other' && call.payload.key === 'fixture-other-4abc');
    ok(testConfig.api.apiKey === '' && testKeys.length === 1 && $('clearKey').disabled);
  });
  await check('首次记住Key先告知，确认后走自动KEY_SAVE并刷新列表', async () => {
    $('apiKey').value = 'fixture-new-9key'; await click('saveKey');
    ok(!$('keyConfirm').hidden && !testCalls.some(x => x.type === 'KEY_SAVE'));
    await click('keyConfirmSave');
    ok(testConfig.keyWarned && $('keyConfirm').hidden && testKeys.length === 2);
    ok(testCalls.findLast(x => x.type === 'KEY_SAVE').payload.iface === 'auto');
    ok($('keyStatus').textContent.includes('9key') && $('provider').value === 'openai');
  });
  await check('停用仅清当前Key，列表保留可重新使用', async () => {
    await click('clearKey'); ok(testKeys.length === 2 && testConfig.api.apiKey === '');
    $('savedKeys').children[0].querySelector('button').click(); await wait(30);
    ok(testConfig.api.apiKey === 'fixture-new-9key');
  });
  await check('页面上改过接口设置时临时Key尊重手动配置，拒绝域名权限不会写配置', async () => {
    $('changeKey').click();
    select('provider', 'openai');
    $('baseURL').value = 'https://custom.example/v1'; $('baseURL').dispatchEvent(new Event('change')); select('model', '__custom'); $('modelCustom').value = 'custom-model'; $('apiKey').value = 'fixture-custom-7abc';
    window.testDenyPermission = true; await click('tempKey');
    ok(testConfig.api.apiKey === 'fixture-new-9key' && $('keyMsg').classList.contains('err'));
    window.testDenyPermission = false; await click('tempKey');
    ok(testConfig.api.apiKey === 'fixture-custom-7abc' && testConfig.api.baseURL === 'https://custom.example/v1' && testKeys.length === 2);
  });
  await check('测试连接具有成功和错误反馈', async () => {
    await click('test'); ok($('testMsg').classList.contains('ok'));
    window.testFailure = 'TEST_API'; await click('test'); ok($('testMsg').classList.contains('err') && !$('test').disabled); window.testFailure = null;
  });
  await check('普通设置保存简答策略，保留当前Key且不将输入框新Key悄悄入库', async () => {
    $('changeKey').click();
    ok(!$('verify2')); $('subjMode').value = 'keep'; $('apiKey').value = 'fixture-not-saved';
    await click('save');
    const payload = testCalls.findLast(x => x.type === 'SET_CONFIG').payload;
    ok(!('bridge' in payload), '接口模式不应覆盖网页配置');
    ok(!('apiKey' in payload.api) && !('verify2' in payload) && testConfig.subjMode === 'keep');
    ok(testConfig.api.apiKey === 'fixture-custom-7abc' && testKeys.length === 2 && $('msg').textContent.includes('新粘贴'));
    $('apiKey').value = '';
  });
  await check('豆包配置按引擎出现，间隔范围有校验且正常保存', async () => {
    select('engine', 'bridge'); ok($('apiFields').hidden && !$('bridgeFields').hidden);
    $('delayMin').value = '5'; $('delayMax').value = '3'; await click('save'); ok($('msg').classList.contains('err'));
    ok(!$('newChat'), '不应再显示每题新开对话开关');
    $('delayMax').value = '9'; await click('save');
    ok(testConfig.engine === 'bridge' && testConfig.bridge.delayMin === 5000 && testConfig.bridge.delayMax === 9000 && !testConfig.bridge.newChat);
    select('engine', 'api');
  });
  await check('Key操作失败后保留输入，恢复控件并显示错误', async () => {
    select('engine', 'api');
    if ($('keyEditor').hidden) $('changeKey').click();
    $('apiKey').value = 'fixture-failure'; window.testFailure = 'KEY_SAVE'; await click('saveKey');
    ok($('apiKey').value === 'fixture-failure' && !$('appFields').disabled && $('keyMsg').classList.contains('err'));
    window.testFailure = null; $('apiKey').value = '';
  });
  return results;
}
const fixtureScript = `<script>(${fixture.toString()})();window.runSettingsChecks=${checks.toString()};window.uiErrors=[];addEventListener('error', e=>uiErrors.push(e.message));addEventListener('unhandledrejection', e=>uiErrors.push(String(e.reason)));</script>`;
const server = http.createServer((req, res) => {
  const requestPath = new URL(req.url, 'http://localhost').pathname;
  const full = path.resolve(root, '.' + requestPath);
  if (!full.startsWith(root + path.sep) || !fs.existsSync(full) || fs.statSync(full).isDirectory()) { res.statusCode = 404; res.end(); return; }
  let text = fs.readFileSync(full, 'utf8');
  if (requestPath === '/settings.html') text = text.replace('<script type="module" src="settings.js">', fixtureScript + '<script type="module" src="settings.js">');
  res.setHeader('Content-Type', /\.m?js$/.test(full) ? 'text/javascript; charset=utf-8' : 'text/html; charset=utf-8'); res.end(text);
});
await new Promise(r => server.listen(0, '127.0.0.1', r));
const child = spawn(process.env.EDGE_BIN || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', ['--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check', '--disable-crash-reporter', '--disable-breakpad', '--disable-features=CalculateNativeWinOcclusion', '--remote-debugging-port=0', `--user-data-dir=${profile}`, 'about:blank'], { stdio: 'ignore', windowsHide: true });
let socket;
try {
  let port;
  for (let i=0;i<150;i++) { const f=path.join(profile,'DevToolsActivePort'); if(fs.existsSync(f)){port=Number(fs.readFileSync(f,'utf8').split('\n')[0]);break;} if(child.exitCode!==null)throw new Error('Chrome exited before DevTools'); await pause(100); }
  assert.ok(port,'Chrome unavailable');
  const target=await(await fetch(`http://127.0.0.1:${port}/json/new?${encodeURIComponent(`http://127.0.0.1:${server.address().port}/settings.html`)}`,{method:'PUT'})).json();
  socket=new WebSocket(target.webSocketDebuggerUrl); await new Promise((r,j)=>{socket.onopen=r;socket.onerror=j;});
  let id=0;const pending=new Map();socket.onmessage=({data})=>{const m=JSON.parse(data);if(pending.has(m.id)){const {r,j,t}=pending.get(m.id);pending.delete(m.id);clearTimeout(t);m.error?j(Error(JSON.stringify(m.error))):r(m.result);}};
  const call=(method,params={})=>new Promise((r,j)=>{const key=++id,t=setTimeout(()=>j(Error('CDP timeout '+method)),10000);pending.set(key,{r,j,t});socket.send(JSON.stringify({id:key,method,params}));});
  const evaluate=async expression=>{const r=await call('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true});if(r.exceptionDetails)throw Error(r.exceptionDetails.exception?.description||r.exceptionDetails.text);return r.result.value;};
  await call('Emulation.setDeviceMetricsOverride',{width:1280,height:900,deviceScaleFactor:1,mobile:false});
  for(let i=0;i<100&&!(await evaluate('document.readyState==="complete"&&!!window.runSettingsChecks&&!document.getElementById("appFields").disabled'));i++)await pause(50);
  for (const width of [1280,420]) {
    await call('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:false});await pause(100);
    const shot=await call('Page.captureScreenshot',{format:'png',captureBeyondViewport:true});fs.writeFileSync(path.join(output,`settings-default-${width}.png`),Buffer.from(shot.data,'base64'));
  }
  const interactionResults = [];
  await call('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
  await evaluate(`(()=>{document.querySelector('[data-sec="web"]').click();window.scrollTo(0,0);})()`);
  await pause(100);
  const noteShot = await call('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync(path.join(output, 'settings-note-open-1280.png'), Buffer.from(noteShot.data, 'base64'));
  await evaluate(`(()=>{document.querySelector('[data-sec="other"]').click();window.scrollTo(0,0);})()`);
  await pause(100);
  const diagNoteShot = await call('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true });
  fs.writeFileSync(path.join(output, 'settings-note-diag-1280.png'), Buffer.from(diagNoteShot.data, 'base64'));
  await evaluate(`(()=>{document.querySelector('[data-sec="api"]').click();})()`);
  for (const width of [1280, 420]) {
    await call('Emulation.setDeviceMetricsOverride', { width, height:900, deviceScaleFactor:1, mobile:false });
    await evaluate(`testConfig.watchSections=0;document.querySelector('[data-sec="course"]').click();document.getElementById('watchSections').value='0';document.getElementById('watchSections-trigger').scrollIntoView({block:'center'})`);
    await pause(100);
    const triggerPoint = await evaluate(`(()=>{const r=document.getElementById('watchSections-trigger').getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2};})()`);
    await call('Input.dispatchMouseEvent', { type:'mousePressed', ...triggerPoint, button:'left', clickCount:1 });
    await call('Input.dispatchMouseEvent', { type:'mouseReleased', ...triggerPoint, button:'left', clickCount:1 }); await pause(100);
    const listPoint = await evaluate(`(()=>{const l=document.querySelector('body>.ddlist:not(.hidden)'),r=l.getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2,scrollTop:l.scrollTop};})()`);
    await call('Input.dispatchMouseEvent', { type:'mouseMoved', x:listPoint.x, y:listPoint.y });
    await call('Input.dispatchMouseEvent', { type:'mouseWheel', x:listPoint.x, y:listPoint.y, deltaX:0, deltaY:180 }); await pause(200);
    const scrolled = await evaluate(`(()=>{const l=document.querySelector('body>.ddlist:not(.hidden)');return l && {top:l.scrollTop,expanded:document.getElementById('watchSections-trigger').getAttribute('aria-expanded')};})()`);
    assert.ok(scrolled && scrolled.expanded === 'true' && scrolled.top > listPoint.scrollTop, width + 'px 菜单内部滚轮导致关闭或无法滚动：' + JSON.stringify({listPoint,scrolled}));
    await call('Input.dispatchMouseEvent', { type:'mouseWheel', x:listPoint.x, y:listPoint.y, deltaX:0, deltaY:600 }); await pause(100);
    assert.ok(await evaluate(`!!document.querySelector('body>.ddlist:not(.hidden)')`), '滚到菜单底部后继续滚动导致关闭');
    const scrolledShot = await call('Page.captureScreenshot', {format:'png'});
    fs.writeFileSync(path.join(output, `settings-watch-scrolled-${width}.png`), Buffer.from(scrolledShot.data, 'base64'));
    const tenth = await evaluate(`(()=>{const r=document.querySelector('body>.ddlist:not(.hidden) [data-id="10"]').getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2};})()`);
    await call('Input.dispatchMouseEvent', { type:'mouseMoved', ...tenth }); await pause(100);
    assert.ok(await evaluate(`!!document.querySelector('body>.ddlist:not(.hidden)')`), '移到滚动后的选项时菜单提前关闭');
    await call('Input.dispatchMouseEvent', { type:'mousePressed', ...tenth, button:'left', clickCount:1 });
    await call('Input.dispatchMouseEvent', { type:'mouseReleased', ...tenth, button:'left', clickCount:1 }); await pause(100);
    assert.ok(await evaluate(`document.getElementById('watchSections').value==='10' && testConfig.watchSections===10 && document.getElementById('watchMsg').textContent.includes('10') && !document.querySelector('body>.ddlist:not(.hidden)')`), width + 'px 点击前10节未保存或未正常收起');
    await evaluate(`document.getElementById('watchSections-trigger').click()`); await pause(100);
    assert.ok(await evaluate(`(()=>{const l=document.querySelector('body>.ddlist:not(.hidden)'),o=l?.querySelector('[aria-selected="true"]');if(!o)return false;const r=o.getBoundingClientRect(),b=l.getBoundingClientRect();return o.dataset.id==='10' && r.top>=b.top && r.bottom<=b.bottom;})()`), '重新展开时选中的末项不可见或菜单误关闭');
    await call('Input.dispatchKeyEvent', {type:'keyDown', key:'ArrowUp', code:'ArrowUp'});
    await call('Input.dispatchKeyEvent', {type:'keyUp', key:'ArrowUp', code:'ArrowUp'});
    await call('Input.dispatchKeyEvent', {type:'keyDown', key:'Enter', code:'Enter'});
    await call('Input.dispatchKeyEvent', {type:'keyUp', key:'Enter', code:'Enter'}); await pause(100);
    assert.ok(await evaluate(`document.getElementById('watchSections').value==='9' && testConfig.watchSections===9`), '滚动后重新展开的键盘选择未保存');
    await call('Input.dispatchMouseEvent', {type:'mouseMoved', ...triggerPoint});
    await evaluate(`document.getElementById('watchSections-trigger').click()`); await pause(100);
    for (let step=0;step<9;step++) {
      await call('Input.dispatchKeyEvent', {type:'keyDown', key:'ArrowUp', code:'ArrowUp'});
      await call('Input.dispatchKeyEvent', {type:'keyUp', key:'ArrowUp', code:'ArrowUp'});
    }
    await pause(100);
    assert.ok(await evaluate(`(()=>{const l=document.querySelector('body>.ddlist:not(.hidden)');return l && l.scrollTop===0 && l.querySelector('.hot')?.dataset.id==='0';})()`), '键盘移动至菜单顶部时提前关闭或未滚动');
    await call('Input.dispatchKeyEvent', {type:'keyDown', key:'Enter', code:'Enter'});
    await call('Input.dispatchKeyEvent', {type:'keyUp', key:'Enter', code:'Enter'}); await pause(100);
    assert.ok(await evaluate(`document.getElementById('watchSections').value==='0' && testConfig.watchSections===0`), '键盘选择整门课程未保存');
    interactionResults.push({name:width + 'px 刷课下拉滚轮、末项点击保存、重新展开与键盘选择',ok:true});
  }
  await call('Emulation.setDeviceMetricsOverride', { width:420, height:900, deviceScaleFactor:1, mobile:false });
  for (const id of ['model', 'watchSections']) {
    await evaluate(`(()=>{document.querySelector('[data-sec="${id === 'watchSections' ? 'course' : 'api'}"]').click();document.getElementById('${id}-trigger').scrollIntoView({block:'center'});})()`);
    const point = await evaluate(`(()=>{const r=document.getElementById('${id}-trigger').getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2};})()`);
    await call('Input.dispatchMouseEvent', { type:'mouseMoved', ...point }); await pause(180);
    const hover = await evaluate(`(()=>{const s=getComputedStyle(document.getElementById('${id}-trigger'));return{background:s.backgroundColor,color:s.color};})()`);
    assert.equal(hover.background, 'rgb(255, 255, 255)', id + ' 悬停继承了普通按钮背景');
    await call('Input.dispatchMouseEvent', { type:'mousePressed', ...point, button:'left', clickCount:1 });
    await call('Input.dispatchMouseEvent', { type:'mouseReleased', ...point, button:'left', clickCount:1 }); await pause(180);
    const selected = await evaluate(`(()=>{const t=document.getElementById('${id}-trigger'),o=document.querySelector('body>.ddlist:not(.hidden) [aria-selected="true"]'),r=o.getBoundingClientRect();return{background:getComputedStyle(o).backgroundColor,outline:getComputedStyle(t).outlineStyle,x:r.x+r.width/2,y:r.y+r.height/2};})()`);
    assert.equal(selected.outline, 'none', id + ' 点击仍有外圈');
    const rgb = selected.background.match(/\d+/g).map(Number);
    assert.ok(Math.max(...rgb) - Math.min(...rgb) < 15, id + ' 选中项仍是蓝色');
    await call('Input.dispatchMouseEvent', { type:'mouseMoved', x:selected.x, y:selected.y }); await pause(100);
    assert.equal(await evaluate(`getComputedStyle(document.querySelector('body>.ddlist:not(.hidden) [aria-selected="true"]')).backgroundColor`), selected.background, id + ' 已选项悬停不应变色');
    const selectedShot = await call('Page.captureScreenshot', { format:'png' });
    fs.writeFileSync(path.join(output, `settings-${id}-selected-420.png`), Buffer.from(selectedShot.data, 'base64'));
    await evaluate(`document.getElementById('${id}-trigger').dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))`);
    interactionResults.push({ name:id + ' 实际鼠标悬停、展开、选中态一致且无外圈', ok:true });
  }
  await evaluate(`document.querySelector('[data-sec="api"]').click();window.scrollTo(0,0)`);
  const results=await evaluate('runSettingsChecks()');
  results.push(...interactionResults);
  for(const r of results)console.log(r.ok?'PASS':'FAIL',r.name,r.error||'');
  for(const width of [1280,420,320]) {
    await call('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:false});
    await evaluate(`document.querySelector('[data-sec="other"]').click()`);await pause(100);
    await evaluate(`(()=>{document.querySelector('.issue-history').open=true;document.querySelector('#issueList details').open=true;window.scrollTo(0,0);})()`);await pause(30);
    assert.ok(await evaluate('document.querySelector("#issueList details").open'),'诊断详情未展开');
    const diag = await call('Page.captureScreenshot',{format:'png',captureBeyondViewport:true});fs.writeFileSync(path.join(output,`settings-diag-${width}.png`),Buffer.from(diag.data,'base64'));
    assert.ok(await evaluate('document.documentElement.scrollWidth<=innerWidth'),'诊断内容溢出');
    await evaluate(`document.querySelector('[data-sec="api"]').click()`);
    for(const mode of ['api','advanced','bridge']) {
      await evaluate(`(()=>{const e=document.getElementById('engine');e.value=${JSON.stringify(mode==='bridge'?'bridge':'api')};e.dispatchEvent(new Event('change'));window.scrollTo(0,0);})()`);await pause(100);
      const geometry=await evaluate(`(()=>{const s=document.getElementById('sec-app'),r=s.getBoundingClientRect();return {width:innerWidth,scroll:document.documentElement.scrollWidth,left:r.left,right:r.right,cardScroll:s.scrollWidth,cardWidth:s.clientWidth};})()`);
      assert.ok(geometry.scroll<=width && geometry.left>=0 && geometry.right<=width && geometry.cardScroll<=geometry.cardWidth,JSON.stringify({mode,geometry}));
      const shot=await call('Page.captureScreenshot',{format:'png',captureBeyondViewport:true});fs.writeFileSync(path.join(output,`settings-${mode}-${width}.png`),Buffer.from(shot.data,'base64'));
      if (mode === 'advanced') {
        await evaluate(`document.getElementById('baseURL').focus();document.getElementById('baseURL').scrollIntoView({block:'center'})`); await pause(220);
        const focused = await call('Page.captureScreenshot', {format:'png'});
        fs.writeFileSync(path.join(output, `settings-manual-focus-${width}.png`), Buffer.from(focused.data, 'base64'));
      }
    }
    results.push({name:`设置页${width}px API/手动接口/豆包无横向溢出`,ok:true});
  }
  assert.deepEqual(await evaluate('uiErrors'),[],'运行时出现页面错误');
  await call('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/options/options.html`});
  for(let i=0;i<100&&!(await evaluate('location.pathname==="/settings.html"&&location.hash==="#api"'));i++)await pause(50);
  assert.ok(await evaluate('location.pathname==="/settings.html"&&location.hash==="#api"'),'旧options入口未定位到当前答题模式');
  results.push({name:'旧options入口跳转同一应用设置页',ok:true});
  await call('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/settings.html?empty=1`});
  for(let i=0;i<100&&!(await evaluate('document.readyState==="complete"&&document.getElementById("appFields")&&!document.getElementById("appFields").disabled'));i++)await pause(50);
  assert.ok(await evaluate('!document.getElementById("savedKeys").children.length&&document.getElementById("keyStatus").textContent.includes("当前未使用")&&document.getElementById("clearKey").disabled'),'无Key空状态错误');
  await call('Emulation.setDeviceMetricsOverride',{width:420,height:900,deviceScaleFactor:1,mobile:false});await pause(100);
  const empty=await call('Page.captureScreenshot',{format:'png',captureBeyondViewport:true});fs.writeFileSync(path.join(output,'settings-empty-420.png'),Buffer.from(empty.data,'base64'));
  await evaluate(`(()=>{document.getElementById('apiKey').focus();})()`);await pause(250);
  let detail=await call('Page.captureScreenshot',{format:'png'});fs.writeFileSync(path.join(output,'settings-key-focus.png'),Buffer.from(detail.data,'base64'));
  await evaluate(`(()=>{const t=document.getElementById('model-trigger');t.focus();t.click();})()`);await pause(100);
  detail=await call('Page.captureScreenshot',{format:'png'});fs.writeFileSync(path.join(output,'settings-dropdown-open.png'),Buffer.from(detail.data,'base64'));
  results.push({name:'首次使用无Key空状态正确，停用按钮禁用',ok:true});
  fs.writeFileSync(path.join(output,'results.json'),JSON.stringify(results,null,2));assert.ok(results.every(r=>r.ok),'设置验证失败');
  console.log(`PASS total ${results.length} groups; screenshots ${output}`);
}finally{socket?.close();child.kill();server.close();}
