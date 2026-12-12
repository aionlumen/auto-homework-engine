/* 读取题图：把图片转成 data URL 发给模型，不把远程链接本身交出去。
   题图来源不固定——超星的公式图会在 p.cldisk.com / p.ananas.chaoxing.com，还会 301 跳到 star4；
   别的学校/站点又可能是别家图床。以前写死只认 chaoxing.com 且禁止跳转，导致「期望与方差」
   第 1 题这类全图片题读不到图、又退回截图失败而写不进答案（2026-12-05）。
   现在放开域名，只保留必要的安全底线：
     1. 只允许 https，不允许带账号密码的地址；
     2. 拒绝本机/内网/IP 直连，防止被恶意页面拿来探测内网；
     3. 跳转后每一跳都要重新过同一套检查；
     4. 只接收真正的图片文件（按文件头判断），并限制 4MB。 */
const BLOCKED_HOST = /^(?:localhost|.*\.local|.*\.internal|.*\.lan)$/i;

function privateAddress(hostname) {
  const host = String(hostname || '').replace(/^\[|\]$/g, '');
  if (!host) return true;
  /* IPv4 字面量：10/8、172.16/12、192.168/16、127/8、169.254/16、0.0.0.0 等一律拒绝。 */
  const v4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (v4) {
    const [a, b] = [Number(v4[1]), Number(v4[2])];
    return a === 0 || a === 10 || a === 127 || (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || a >= 224;
  }
  /* IPv6 字面量：::1、fc00::/7、fe80::/10 等本机/内网段。 */
  if (host.includes(':')) return /^(?:::1?|f[cd][0-9a-f]{2}:|fe[89ab][0-9a-f]:)/i.test(host);
  return false;
}

function checkUrl(src) {
  let url;
  try { url = new URL(src); } catch { throw new Error('题目图片地址无效'); }
  if (url.protocol !== 'https:' || url.username || url.password) throw new Error('题目图片必须是 https 地址');
  if (BLOCKED_HOST.test(url.hostname) || privateAddress(url.hostname)) throw new Error('题目图片地址指向本机或内网，已拒绝');
  return url;
}

export async function readQuestionImage(src, fetcher = fetch) {
  const url = checkUrl(src);
  const response = await fetcher(url.href, { credentials: 'omit', redirect: 'follow', signal: AbortSignal.timeout(8000) });
  /* 跳转后可能落到别处：最终地址再过一遍同样的检查，防止被 302 引到内网。 */
  if (response.url) checkUrl(response.url);
  if (!response.ok) throw new Error('题目图片读取失败 HTTP ' + response.status);
  const limit = 4 * 1024 * 1024;
  if (Number(response.headers.get('content-length')) > limit) {
    await response.body?.cancel();
    throw new Error('题目图片过大');
  }
  const reader = response.body?.getReader();
  if (!reader) throw new Error('题目图片为空');
  const chunks = [];
  let size = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > limit) {
        await reader.cancel();
        throw new Error('题目图片过大');
      }
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
  if (!size) throw new Error('题目图片为空');
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length; }
  const sig = (...v) => v.every((n, i) => bytes[i] === n);
  let mime = '';
  if (sig(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) mime = 'image/png';
  else if (sig(0xff, 0xd8, 0xff)) mime = 'image/jpeg';
  else if (sig(0x47, 0x49, 0x46, 0x38)) mime = 'image/gif';
  else if (sig(0x52, 0x49, 0x46, 0x46) && bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50) mime = 'image/webp';
  if (!mime) throw new Error('题目图片格式不支持');
  let binary = '';
  for (let i = 0; i < bytes.length; i += 8192) binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return `data:${mime};base64,${btoa(binary)}`;
}
