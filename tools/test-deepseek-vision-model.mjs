import assert from 'node:assert/strict';
import { answerBatchWithAPI } from '../background/engines/api-engine.js';
import { hashKey } from '../background/engines/engine.js';
const originalFetch = globalThis.fetch, originalChrome = globalThis.chrome;
const items = [{ id: 'q1', question: { type: 'choice', stem: '选择', options: [{ key: 'A', text: '甲' }] } }];
const stored = { apiEndpoint: { keyHash: await hashKey('test-key'), iface: 'openai', baseURL: 'https://api.deepseek.com/v1', model: 'deepseek-flash' } };
const requests = [];
globalThis.chrome = { storage: { local: { get: async () => stored, set: async value => Object.assign(stored, value) } } };
globalThis.fetch = async (_url, init) => {
  assert.equal(init.redirect, 'error');
  requests.push(JSON.parse(init.body));
  return { ok: true, json: async () => ({ choices: [{ message: { content: '{"results":[{"id":"q1","answers":["甲"]}]}', reasoning_content: '先求和再归一化' } }] }) };
};
try {
  const auto = await answerBatchWithAPI(items, { iface: 'auto', apiKey: 'test-key' });
  assert.equal(auto.answers.get('q1'), 'A');
  assert.equal(auto.reasoning, '先求和再归一化', '推理模型的思考过程要带回给面板');
  assert.equal(requests[0].model, 'deepseek-flash', '自动匹配默认用 flash');
  assert.equal(stored.apiEndpoint.model, 'deepseek-flash', '已记住的模型保持不变');
  await answerBatchWithAPI(items, { iface: 'openai', baseURL: 'https://api.deepseek.com/v1', model: 'deepseek-chat', apiKey: 'test-key' });
  assert.equal(requests[1].model, 'deepseek-chat', '手动指定的模型不能被替换');
  await answerBatchWithAPI(items, { iface: 'auto', apiKey: 'other-key' });
  assert.equal(stored.apiEndpoint.keyHash, await hashKey('other-key'), '同尾号 Key 必须独立匹配');

  const probeCfg = { iface: 'auto', apiKey: 'concurrency-key' };
  const probeHash = await hashKey(probeCfg.apiKey);
  for (const previous of [null, { keyHash: probeHash, iface: 'openai', baseURL: 'https://api.deepseek.com/v1', model: 'stale-model' }]) {
    stored.apiEndpoint = previous;
    const probes = [];
    let writes = 0;
    globalThis.chrome.storage.local.set = async value => { writes++; Object.assign(stored, value); };
    globalThis.fetch = async (url, init) => {
      const body = JSON.parse(init.body);
      if (body.model === 'stale-model') return { ok: false, status: 401, text: async () => 'expired endpoint' };
      if (body.max_tokens === 8) {
        probes.push(`${url}|${body.model}`);
        await new Promise(resolve => setImmediate(resolve));
      }
      return { ok: true, json: async () => ({ choices: [{ message: { content: '{"results":[{"id":"q1","answers":["甲"]}]}' } }] }) };
    };
    const answers = await Promise.all([answerBatchWithAPI(items, probeCfg), answerBatchWithAPI(items, probeCfg)]);
    assert.ok(answers.every(result => result.answers.get('q1') === 'A'));
    assert.ok(probes.length > 0);
    assert.equal(probes.length, new Set(probes).size, '首次匹配或接口过期时，并发批次不重复探测');
    assert.equal(writes, 1, '同次探测只保存一次结果');
  }
} finally { globalThis.fetch = originalFetch; globalThis.chrome = originalChrome; }
console.log('DeepSeek automatic vision model checks passed');
