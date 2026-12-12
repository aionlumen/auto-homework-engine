import assert from 'node:assert/strict';
import { readQuestionImage } from '../background/engines/image-data.js';
const png = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const jpeg = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0]);
const okFetch = (bytes = png) => async () => new Response(bytes, { headers: { 'content-type': 'image/png' } });

/* 1. 普通超星图床可读，走 follow（题图会 301 跳 star4，不能再用 error）。 */
{
  let seen = null;
  const fetcher = async (url, opts) => { seen = { url, opts }; return new Response(png, { headers: { 'content-type': 'image/png' } }); };
  assert.equal(await readQuestionImage('https://p.ananas.chaoxing.com/a.png', fetcher), 'data:image/png;base64,iVBORw0KGgo=');
  assert.equal(seen.opts.credentials, 'omit');
  assert.equal(seen.opts.redirect, 'follow', '题图会 301 跳到 star4，必须允许跟随跳转');
  assert.ok(seen.opts.signal instanceof AbortSignal, '题图的请求和响应体必须受超时限制');
}
/* 2. p.cldisk.com 是另一家图床（「期望与方差」第 1 题就在这里），也要能读。 */
assert.equal(await readQuestionImage('https://p.cldisk.com/star3/origin/x.png', okFetch()), 'data:image/png;base64,iVBORw0KGgo=');
/* 3. 完全陌生的图床也放行——不再逐个加域名。 */
assert.equal(await readQuestionImage('https://img.example.edu/x.png', okFetch()), 'data:image/png;base64,iVBORw0KGgo=');
/* 4. 跳转后最终地址也要过检查：被 302 引到内网就拒绝。 */
{
  const redirectsToPrivate = async () => {
    const res = new Response(png, { headers: { 'content-type': 'image/png' } });
    Object.defineProperty(res, 'url', { value: 'https://127.0.0.1/a.png' });
    return res;
  };
  await assert.rejects(readQuestionImage('https://img.example.edu/x.png', redirectsToPrivate), /本机或内网/);
}
/* 5. 安全底线：非 https、带账号密码、本机/内网/IP 一律拒绝。 */
for (const src of [
  'http://p.ananas.chaoxing.com/a', 'ftp://img.example.edu/a',
  'https://u:p@img.example.edu/a', 'https://localhost/a', 'https://127.0.0.1/a',
  'https://10.1.2.3/a', 'https://192.168.1.1/a', 'https://172.20.0.1/a',
  'https://169.254.1.1/a', 'https://[::1]/a', 'https://foo.internal/a',
]) {
  await assert.rejects(readQuestionImage(src, okFetch()), /https|本机或内网|内网/, '应拒绝：' + src);
}
/* 6. 只收真正的图片 + 限 4MB。 */
await assert.rejects(readQuestionImage('https://img.example.edu/a.png', async () => new Response('not image')), /格式/);
await assert.rejects(readQuestionImage('https://img.example.edu/a.png', async () => new Response(png, { headers: { 'content-length': '5000000' } })), /过大/);
{
  let cancelled = false;
  const stream = new ReadableStream({ pull(c) { c.enqueue(new Uint8Array(1024 * 1024)); }, cancel() { cancelled = true; } });
  await assert.rejects(readQuestionImage('https://img.example.edu/a.png', async () => new Response(stream)), /过大/);
  assert.ok(cancelled, '没有大小标头的题图超过限制时必须取消下载');
}
/* 7. jpeg 也能识别。 */
assert.equal(await readQuestionImage('https://img.example.edu/a.jpg', okFetch(jpeg)), 'data:image/jpeg;base64,/9j/4A==');
console.log('question image fetch checks passed');
