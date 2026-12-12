/* 收件箱模式：扫描收件箱里的作业通知，逐个打开作答页自动答题。
   链路：收件箱列表（li.dataBody_item，标题以「作业:」开头）
        → 通知详情页（iframe.attach-insertWeb 的 name = base64+URL 编码 JSON，取 att_web.url）
        → 作业作答页（mooc2/work/dowork），复用 HW.Panel.runHomework() 填题
   状态存 chrome.storage.local（跨 notice.chaoxing.com / mooc1-api.chaoxing.com 两个域都能读）。
   默认自动提交：config.inboxSubmit === false 才只填不交。 */
(function () {
  'use strict';
  const HW = (window.HW = window.HW || {});
  if (HW.InboxFollow || window.top !== window) return;

  const KEY = 'hwInboxState';
  const R = {
    list: /\/pc\/notice\/(?:myNotice|folderNotice)/,
    detail: /\/pc\/notice\/.+\/detail/,
    work: /\/mooc-ans\/mooc2\/work\/(?:dowork|preview|view|prompt)/,
  };
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const visible = (el) => !!el && el.getClientRects().length > 0;

  const getState = async () => (await chrome.storage.local.get(KEY))[KEY] || null;
  const setState = async (s) => chrome.storage.local.set({ [KEY]: s });

  /* 详情页：作业入口在 iframe 的 name 里（base64 → URL 解码 → JSON） */
  function cardUrl() {
    const name = document.querySelector('iframe.attach-insertWeb')?.name;
    if (!name) return null;
    try {
      return JSON.parse(decodeURIComponent(atob(name)))?.att_web?.url || null;
    } catch { return null; }
  }

  async function waitFor(fn, ms = 12000) {
    const t0 = Date.now();
    while (Date.now() - t0 < ms) {
      const v = fn();
      if (v) return v;
      await wait(400);
    }
    return null;
  }

  let pageId = '';
  let pageStartedAt = 0;

  async function requireCurrent() {
    const s = await getState();
    if (!s?.active || s.currentId !== pageId || s.startedAt !== pageStartedAt) throw new Error('收件箱处理已停止');
    return s;
  }

  async function finish(status, reason) {
    const s = await getState();
    if (!s?.active || s.currentId !== pageId || s.startedAt !== pageStartedAt) return;
    s.permanent ||= {};
    s.permanent[s.currentId] = { status, reason: reason || '' };
    s.lastResult = { title: s.currentTitle || '', status, reason: reason || '' };
    s.currentId = '';
    await setState(s);
    location.href = s.listUrl;
  }

  async function onList(tabId) {
    const s = await getState();
    if (!s?.active || s.ownerTabId !== tabId) return;
    /* 队列由面板按勾选写入，这里只取下一条没处理过的 */
    const next = (s.queue || []).find((t) => !s.permanent?.[t.id]);
    if (!next) {
      s.active = false;
      s.currentId = '';
      await setState(s);
      return;
    }
    s.currentId = next.id;
    s.currentTitle = next.title;
    await setState(s);
    location.href = next.url;
  }

  async function onDetail() {
    const url = await waitFor(cardUrl, 12000);
    if (!url) return finish('skip', '详情页没找到作业入口');
    location.href = url;
  }

  async function submitWork(result) {
    const btn = [...document.querySelectorAll('a.completeBtn, [onclick*="submitValidate"]')].find(visible);
    if (!btn) throw new Error('找不到提交按钮');
    btn.click();
    /* 站点确认弹窗 div#workpop：提示在 p#popcontent，确认按钮是 a#popok
       （文字是「提交」不是「确定」，aria-label 才是「确定」；取消是 a#popno） */
    const ok = await waitFor(() => {
      const b = document.getElementById('popok');
      return visible(document.getElementById('workpop')) && visible(b) ? b : null;
    }, 8000);
    if (!ok) throw new Error('没等到提交确认弹窗');
    /* 确认后页面会跳到 work/prompt 结果页，本脚本上下文随之销毁：
       先把结果落盘再点确认，否则回列表后会重复提交同一条 */
    const s = await getState();
    if (s?.active && s.currentId === pageId) {
      const reason = result ? `已提交 · ${result}` : '已提交';
      s.permanent ||= {};
      s.permanent[s.currentId] = { status: 'done', reason };
      s.lastResult = { title: s.currentTitle || '', status: 'done', reason };
      s.currentId = '';
      await setState(s);
    }
    ok.click();
    await wait(1500);
  }

  async function onWork() {
    try {
      /* preview / view 都是已提交的查看页：记完成，别停在这页 */
      if (/\/work\/(?:preview|view)/.test(location.pathname)) return finish('done', '这份作业已提交过');
      const ready = await waitFor(() => document.querySelector('.questionLi') || HW.isReviewPage?.(), 15000);
      if (!ready) return finish('fail', '作答页没加载出题目');
      if (HW.isReviewPage?.()) return finish('done', '这份作业已提交过');
      if (!(await waitFor(() => HW.Panel?.runHomework, 10000))) return finish('fail', '面板未就绪');
      const result = await HW.Panel.runHomework();
      const cfg = (await chrome.storage.local.get('config')).config || {};
      if (cfg.inboxSubmit === false) return finish('filled', '已填未提交');
      await requireCurrent();
      await submitWork(result);
    } catch (e) { await finish('fail', e?.message || String(e)); }
  }

  (async function main() {
    if (!Object.values(R).some((re) => re.test(location.pathname + location.search))) return;
    const s = await getState();
    if (!s?.active) return;
    const ctx = await chrome.runtime.sendMessage({ type: 'HW_TASK_CONTEXT' }).catch(() => null);
    if (!ctx?.ok || s.ownerTabId !== ctx.tabId) return;
    if (R.list.test(location.pathname)) return onList(ctx.tabId);
    /* 提交后的分数页：提交时上下文已销毁、currentId 已清空，只能靠这一页把流程带回列表 */
    if (/\/work\/prompt/.test(location.pathname)) { location.href = s.listUrl; return; }
    if (!s.currentId) return;
    pageId = s.currentId;
    pageStartedAt = s.startedAt;
    if (R.detail.test(location.pathname)) return onDetail();
    if (R.work.test(location.pathname)) return onWork();
  })().catch((e) => {
    try { chrome.storage.local.set({ hwInboxLastError: String(e?.message || e) + ' @ ' + location.pathname }); } catch { /* 忽略 */ }
    console.error('[inbox-follow]', e);
  });

  HW.InboxFollow = { getState, setState };
})();
