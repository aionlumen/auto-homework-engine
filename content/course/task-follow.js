/* 任务跟进：盯住 mobilelearn 任务列表页，把「进行中」任务逐个处理完。
   状态存 chrome.storage.local（跨 mobilelearn / groupweb 两个域都能读）。
   一轮结束后重新刷新列表发现新任务；托管到期自动停止，并列出未完成项。
   签到需要重绘老师的手势图案，始终留给人工。抢答默认只处理填空题。 */
(function () {
  'use strict';
  const HW = (window.HW = window.HW || {});
  if (HW.TaskFollow) return;

  const KEY = 'hwTaskState';
  const R = {
    list: /\/page\/active\/stuActiveList/,
    quiz: /\/page\/quiz\/stu\/answerQuestion2/,
    /* 已提交的练习会跳到查看页（只有「我的答案」，没有提交按钮），不能当答题页处理 */
    quizView: /\/page\/quiz\/stu\/quizStudentQuestion/,
    vote: /\/page\/qvote\/stu\/answerQvote/,
    grab: /\/page\/answer\/stu(?:Quick)?Answer/,
    sign: /\/page\/sign\/signIn/,
    topic: /groupweb\.chaoxing\.com\/course\/topic\//,
  };
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const norm = (s) => String(s || '').replace(/\s+/g, ' ').trim();
  const visible = (el) => !!el && el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden';

  const getState = async () => (await chrome.storage.local.get(KEY))[KEY] || null;
  const setState = async (s) => chrome.storage.local.set({ [KEY]: s });

  /* 当前登录用户名：课程页顶部就显示（如「刘臣俊」），一进页面存本地，
     讨论页靠它认出哪条回复是自己的——比找「编辑/删除」按钮稳。 */
  const USER_KEY = 'hwUserName';
  async function rememberUser() {
    const name = norm(document.querySelector('.Header .headRight .name p, .headRight .name p')?.textContent);
    if (!name || name.length > 12) return;
    if ((await chrome.storage.local.get(USER_KEY))[USER_KEY] !== name) await chrome.storage.local.set({ [USER_KEY]: name });
  }
  const params = () => {
    const p = new URLSearchParams(location.search);
    return {
      courseId: p.get('courseid') || p.get('courseId') || '',
      classId: p.get('clazzid') || p.get('classId') || '',
      cpi: p.get('cpi') || '',
      fid: p.get('fid') || '270',
      stuenc: p.get('stuenc') || p.get('enc') || '',
    };
  };

  function taskUrl(t, p) {
    const qs = `courseId=${p.courseId}&classId=${p.classId}&activeId=${t.id}&fid=${p.fid}&timetable=0`;
    const base = location.origin + '/page';
    if (t.type === '2') return base + '/sign/signIn?' + qs;
    if (t.type === '42') return base + '/quiz/stu/answerQuestion2?' + qs;
    if (t.type === '43') return base + '/qvote/stu/answerQvote?' + qs;
    if (t.type === '4') return base + '/answer/stuAnswer?' + qs;
    return null;
  }

  async function topicUrl(id) {
    try {
      const r = await fetch('/v2/apis/discuss/getTopicDiscussInfo?activeId=' + encodeURIComponent(id), { credentials: 'include' });
      const j = await r.json();
      return j?.result === 1 && j.data?.topicV3Url ? j.data.topicV3Url : null;
    } catch { return null; }
  }

  async function ask(q) {
    await requireCurrentTask();
    const r = await chrome.runtime.sendMessage({ type: 'HW_TASK_ASK', payload: { q } });
    await requireCurrentTask();
    if (!r || !r.ok) throw new Error((r?.error || 'AI 未返回答案') + (r?.raw ? '（原文：' + String(r.raw).replace(/\s+/g, ' ').slice(0, 200) + '）' : ''));
    return String(r.answer || '').trim();
  }

  /* ---------- 列表页 ---------- */
  function grabRemainingMs(left) {
    const clock = /^(?:还剩|剩余(?:时间)?\s*[:：]?)\s*(?:(\d+):)?(\d+):([0-5]\d)$/.exec(left);
    if (clock) return (Number(clock[1] || 0) * 3600 + Number(clock[2]) * 60 + Number(clock[3])) * 1000;
    const units = /^(?:还剩|剩余(?:时间)?\s*[:：]?)?\s*(?:(\d+)\s*天\s*)?(?:(\d+)\s*(?:小时|时)\s*)?(?:(\d+)\s*(?:分钟|分)\s*)?(?:(\d+)\s*秒\s*)?(?:后(?:结束|截止))?$/.exec(left);
    if (!units?.slice(1).some(Boolean)) return null;
    const [days, hours, minutes, seconds] = units.slice(1).map(value => Number(value || 0));
    // 没有秒数时，按显示精度的最短剩余时间估算，避免把向上取整的分钟当成整分钟。
    const unit = units[4] ? 1 : units[3] ? 60 : units[2] ? 3600 : 86400;
    return Math.max(0, days * 86400 + hours * 3600 + minutes * 60 + seconds - unit + 1) * 1000;
  }

  const readTasks = () => [...document.querySelectorAll('.bottomList li')]
    .filter((li) => li.getAttribute('activestatus') === '1')
    .map((li) => {
      const type = li.getAttribute('activetype');
      const left = norm(li.querySelector('.right-content span')?.textContent);
      const remaining = type === '4' ? grabRemainingMs(left) : null;
      return {
        id: li.getAttribute('activeid'),
        type,
        title: norm(li.querySelector('.right-content p')?.textContent).slice(0, 60),
        left,
        ...(remaining !== null ? { deadline: Date.now() + remaining } : {}),
      };
    });

  async function onList(tabId) {
    await rememberUser();

    /* 列表是异步拉取的：DOM 没就绪时读到 0 行会被误判成「没有任务」而直接收工，
       所以先等任务行出现（最多 12 秒），仍为空才按空处理。 */
    for (let i = 0; i < 24 && !document.querySelectorAll('.bottomList li').length; i++) await wait(500);
    const s = await getState();
    if (!s || (s.active && s.ownerTabId !== tabId)) return;
    const fresh = readTasks();
    /* 换课程/换账号：任务 id 是老师发布的、所有学生共用，不能靠 id 判断。
       用 courseid+clazzid+cpi 认人（cpi 每个学生在课程内唯一，且不像 enc 每次登录都变） */
    const p0 = params();
    const ident = ['v2', p0.courseId, p0.classId, p0.cpi].join('|');
    const hasOld = Object.keys(s.permanent || {}).length > 0;
    /* 没 identity 的旧记录证明不了是谁做的，清一次，之后都带 identity 判断 */
    if (p0.cpi && hasOld && (!s.identity || s.identity !== ident)) {
      s.permanent = {};
      s.round = 0;
      s.report = null;
    }
    if (p0.cpi) s.identity = ident;
    /* 用最新「进行中」列表覆盖队列：任务结束后不再出现在列表里 */
    s.queue = fresh;
    if (s.fromId) {
      const index = fresh.findIndex(t => t.id === s.fromId);
      if (index > 0) s.queue = fresh.slice(index).concat(fresh.slice(0, index));
    }

    /* 未托管时只同步清单，面板才能看到最新任务状态 */
    if (!s.active || running) { await setState(s); return; }
    running = true;

    const p = p0;
    s.params = p;
    s.listUrl = location.href;
    try { sessionStorage.setItem('hwTaskList', s.listUrl); } catch { /* 存不了就靠 state */ }
    if (!s.startedAt) s.startedAt = Date.now();

    const next = s.queue.find(t => (!s.onlyId || t.id === s.onlyId) && !s.permanent?.[t.id]);
    if (s.onlyId && !next) s.active = false;
    if (next && (!s.endAt || Date.now() < s.endAt)) {
      let url = taskUrl(next, p);
      if (next.type === '5') url = await topicUrl(next.id);
      const current = await getState();
      if (!current?.active || current.ownerTabId !== tabId || current.startedAt !== s.startedAt) return;
      if (!url) {
        s.permanent ||= {};
        s.permanent[next.id] = { status: 'skip', reason: '找不到任务入口（可能已删除或需要人工）' };
        await setState(s);
        location.reload();
        return;
      }
      s.currentId = next.id;
      s.currentUrl = url;
      await setState(s);
      location.href = url;
      return;
    }

    /* 一轮走完：出清单。endAt=0 表示只跑一轮，到点也停 */
    s.round = (s.round || 0) + 1;
    s.report = buildReport(s);
    s.currentId = '';
    if (!s.active || !s.endAt || Date.now() >= s.endAt) {
      s.active = false;
      await setState(s);
      return;
    }
    const cfg = (await chrome.storage.local.get('config')).config || {};
    const gap = Math.max(1, Number(cfg.taskHostMin) || 1) * 60000;
    await setState(s);
    setTimeout(async () => {
      const current = await getState();
      if (current?.active && current.ownerTabId === tabId && current.startedAt === s.startedAt) location.reload();
    }, gap);
  }

  function buildReport(s) {
    const done = [], miss = [];
    const TYPE = { 2: '签到', 4: '抢答', 5: '讨论', 42: '练习', 43: '投票', 14: '问卷' };
    /* 未完成项给人看的：标题截短 + 原因精简，别把整段题干塞进去 */
    const SHORT = [
      [/题干信息不全/, '题干信息不全，需人工'],
      [/已经回复过|之前已回复过/, '已回复过'],
      [/手势签到|重绘.*手势/, '手势签到，需人工'],
      [/抢答题未处理/, '抢答未处理（设置里可开）'],
      [/未处理（可能页面加载失败）/, '未处理'],
      [/找不到任务入口/, '找不到入口'],
      [/未提交|提交/, ''],
    ];
    for (const t of s.queue || []) {
      const r = s.permanent?.[t.id];
      const type = TYPE[t.type] || t.type;
      const title = String(t.title || type).replace(/\s+/g, ' ').trim().slice(0, 28);
      const tag = type + ' ' + title;
      if (!r) { miss.push({ tag, why: '未处理' }); continue; }
      if (r.status === 'done') { done.push(tag); continue; }
      let why = String(r.reason || '未完成');
      for (const [re, short] of SHORT) if (re.test(why)) { why = short; break; }
      why = why.replace(/^[^，。]*（([^）]*)），?/, '').replace(/\s+/g, ' ').trim().slice(0, 34) || '未完成';
      miss.push({ tag, why });
    }
    return { at: new Date().toLocaleTimeString(), done: done.length, miss };
  }

  let running = false;
  let pageTaskId;
  let pageStartedAt;

  /* ---------- 逐步检查：提交前 / 换下一题前停一下，把待提交内容摊开给人看 ---------- */
  function askCheck(stage, detail) {
    return new Promise((resolve) => {
      document.getElementById('hw-step-check')?.remove();
      const host = document.createElement('div');
      host.id = 'hw-step-check';
      host.style.cssText = 'position:fixed;left:50%;top:0;transform:translateX(-50%);z-index:2147483647';
      document.documentElement.appendChild(host);
      const root = host.attachShadow({ mode: 'open' });
      root.innerHTML = `<style>
        .box{width:min(680px,92vw);background:#fff;border:1px solid #9DBBEA;border-radius:0 0 10px 10px;box-shadow:0 8px 24px rgba(37,99,235,.18);font:13px/1.6 system-ui,"Microsoft YaHei",sans-serif;color:#1F2937;overflow:hidden}
        .hd{display:flex;align-items:center;gap:8px;padding:10px 14px;background:#EFF5FF;border-bottom:1px solid #D6E4FA;cursor:default}
        .hd b{color:#1D4ED8;font-size:13px}
        .hd .hint{margin-left:auto;color:#64748B;font-size:12px}
        .body{max-height:38vh;overflow:auto;white-space:pre-wrap;overflow-wrap:anywhere;padding:12px 14px;margin:0;font-size:12.5px;line-height:1.7}
        .btns{display:flex;gap:10px;justify-content:flex-end;padding:0 14px 12px}
        button{height:32px;padding:0 16px;border-radius:6px;font-size:13px;cursor:pointer}
        .hold{background:#fff;color:#374151;border:1px solid #CBD5E1}
        .go{background:#2563EB;color:#fff;border:0}
        .mini{position:fixed;right:16px;top:16px;display:flex;gap:8px;align-items:center;padding:8px 12px;background:#fff;border:1px solid #9DBBEA;border-radius:8px;box-shadow:0 6px 18px rgba(37,99,235,.2);font:12.5px/1.4 system-ui,"Microsoft YaHei",sans-serif;color:#1D4ED8}
        .mini button{height:28px;padding:0 12px;font-size:12.5px}
      </style>
      <div class="box"><div class="hd"><b></b><span class="hint">检查完点「继续」</span></div><pre class="body"></pre>
        <div class="btns"><button class="hold">停在这里检查</button><button class="go">继续</button></div></div>`;
      root.querySelector('.hd b').textContent = '任务跟进 · ' + stage;
      const body = root.querySelector('.body');
      body.textContent = detail;
      const done = () => { host.remove(); chrome.storage.local.remove('hwTaskPause'); resolve(); };
      root.querySelector('.go').onclick = done;
      /* 停下来时收起成右上角小条，把页面让出来，方便核对实际填入的内容 */
      root.querySelector('.hold').onclick = () => {
        chrome.storage.local.set({ hwTaskPause: { stage: stage.replace(/（恢复）/g, ''), detail: String(detail).slice(0, 500), at: Date.now() } });
        /* 收起成右上角小条：直接把外层容器改成小条，避免嵌套 fixed 被外层 transform 带偏 */
        host.style.cssText = 'position:fixed;left:auto;right:16px;top:16px;transform:none;z-index:2147483647';
        root.querySelector('.box').remove();
        const mini = document.createElement('div');
        mini.className = 'mini';
        mini.innerHTML = '<span></span><button class="go">继续执行</button>';
        mini.querySelector('span').textContent = '已暂停 · ' + stage;
        mini.querySelector('.go').onclick = done;
        root.appendChild(mini);
      };
    });
  }

  async function stepCheck(stage, detail) {
    const cfg = (await chrome.storage.local.get('config')).config || {};
    if (cfg.taskStepCheck === true) await askCheck(stage, detail);
    await requireCurrentTask();
  }

  async function requireCurrentTask() {
    const state = await getState();
    if (!state?.active || state.currentId !== pageTaskId || state.startedAt !== pageStartedAt) throw new Error('托管已停止或已切换任务');
    return state;
  }

  /* 任务页处理完统一回列表 */
  async function finish(status, reason) {
    if (status === 'done') await stepCheck('换下一题前', '本题已完成，即将返回任务列表。\n' + (reason || ''));
    /* 重新读最新状态再写：否则会用任务开始时那份旧状态把「停止托管」覆盖回去 */
    const latest = await getState();
    if (!latest?.active || !latest.currentId || latest.currentId !== pageTaskId || latest.startedAt !== pageStartedAt) return;
    latest.permanent ||= {};
    latest.permanent[latest.currentId] = { status, reason: reason || '' };
    /* 只做指定这一题：做完就停，不继续后面的 */
    if (latest.onlyId && latest.currentId === latest.onlyId) {
      latest.active = false;
      delete latest.onlyId;
    }
    await setState(latest);
    await wait(1600); // 太快会显得界面在闪
    /* 提交后页面常会自己再跳一次（如投票→详情），等它稳定再回列表，否则会被覆盖 */
    for (let i = 0; i < 15; i++) {
      if (document.readyState === 'complete') break;
      await wait(300);
    }
    const current = await getState();
    if (!current || current.startedAt !== pageStartedAt || current.currentId !== pageTaskId || (latest.active && !current.active)) return;
    const back = latest.listUrl || sessionStorage.getItem('hwTaskList') || '';
    if (!back) return;
    /* 页面可能自己跳回详情页，content 里跳会被顶掉，交给后台用 tabs.update 强跳 */
    const r = await chrome.runtime.sendMessage({ type: 'HW_TASK_BACK', payload: { url: back } }).catch(() => null);
    if (!r?.ok) location.replace(back);
  }

  /* ---------- 练习 / 抢答：结构化题目 ---------- */
  function readQuiz() {
    return [...document.querySelectorAll('.question-box .question-item')].map((item) => {
      const stem = norm(item.querySelector('.question-name')?.textContent);
      const opts = [...item.querySelectorAll('.option-list li')].map((li, i) => ({
        key: 'ABCDEFGH'[i],
        text: norm(li.textContent).replace(/^[A-H]\s*/, ''),
      }));
      const kind = /\bmultiple-choice\b/.test(item.className) ? 'multi'
        : /\bjudgement\b|\btrue-or-false\b/.test(item.className) ? 'judge' : 'choice';
      return { stem, options: opts, kind };
    });
  }

  /* 选项节点不能缓存：等 AI 答复的几秒里题目会重渲染，缓存的 li 已脱离文档，点它没反应。
     每次按下标重新查一遍，点完回读 li.active 校验，没选上就报错，不能装作答好了。 */
  async function pickOptions(index, ans) {
    const lis = () => [...(document.querySelectorAll('.question-box .question-item')[index]?.querySelectorAll('.option-list li') || [])];
    const raw = norm(ans).toUpperCase();
    if (!raw) return false;
    const letters = /^[A-H](?:[\s,，、]*[A-H])*$/.test(raw) ? [...new Set(raw.match(/[A-H]/g))] : [];
    const want = new Set();
    if (letters.length) {
      for (const k of letters) {
        const j = 'ABCDEFGH'.indexOf(k);
        if (!lis()[j]) return false;
        want.add(j);
      }
    } else {
      const j = lis().findIndex((li) => {
        const t = norm(li.textContent).replace(/^[A-H]\s*/, '');
        return t === norm(ans);
      });
      if (j >= 0) want.add(j);
    }
    if (!want.size) return false;
    const selected = li => li.getAttribute('aria-checked') === 'true' || li.classList.contains('active') || li.classList.contains('check_answer_dx');
    for (let round = 0; round < 3; round++) {
      for (const [j, li] of lis().entries()) {
        if (selected(li) === want.has(j)) continue;
        await requireCurrentTask();
        lis()[j]?.click();
        await wait(320);
      }
      const rows = lis();
      if (rows.filter(selected).length === want.size && [...want].every(j => rows[j] && selected(rows[j]))) return true;
    }
    return false;
  }

  /* 这些任务页都是异步渲染的：DOM 没出来就读，会立刻判失败并跳回去，形成反复跳转 */
  async function waitFor(sel, ms = 12000) {
    const t0 = Date.now();
    while (Date.now() - t0 < ms) {
      const el = document.querySelector(sel);
      if (el) return el;
      await wait(400);
    }
    return null;
  }

  /* 填空题：找题目里的输入框逐空写入（多空按换行/分号拆）；没有输入框就交给人工 */
  async function fillBlanks(index, ans) {
    const item = document.querySelectorAll('.question-box .question-item')[index];
    const fields = [...(item?.querySelectorAll('input, textarea') || [])]
      .filter((el) => visible(el) && !/radio|checkbox|hidden|file|submit|button/i.test(el.type || ''));
    if (!fields.length) return false;
    const parts = String(ans).split(/\s*(?:\|\|\||\n|；|;)\s*/).map((s) => s.trim()).filter(Boolean);
    if (parts.length !== fields.length && fields.length > 1) return false;
    for (let i = 0; i < fields.length; i++) {
      const el = fields[i];
      el.focus();
      el.value = fields.length === 1 ? ans : parts[i];
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
      await wait(200);
    }
    return true;
  }

  async function fillQuizPage() {
    const qs = readQuiz();
    if (!qs.length) throw new Error('未识别到题目');
    const filled = [];
    for (let i = 0; i < qs.length; i++) {
      const q = qs[i];
      const type = q.kind === 'judge' ? 'judge'
        : q.options.length ? (q.kind === 'multi' ? 'multi' : 'choice')
        : (/_{2,}|＿{2,}|（\s*）|\(\s*\)/.test(q.stem) ? 'blank' : 'subjective');
      const r = await ask({ type, stem: q.stem, options: q.options.map(({ key, text }) => ({ key, text })), blanks: 0 });
      if (q.options.length) {
        if (!(await pickOptions(i, r))) throw new Error('答案与选项不匹配：' + r.slice(0, 30));
      } else {
        if (!(await fillBlanks(i, r))) throw new Error('未找到可填写的输入框，请人工作答');
      }
      filled.push('题干：' + q.stem.slice(0, 300) + '\n答案：' + r);
      await wait(300);
    }
    return filled;
  }

  const submitBtn = () => [...document.querySelectorAll('button,.btn,a,div')]
    .find((el) => visible(el) && /^(提交|交卷|完成|完成答题)$/.test(norm(el.textContent)));

  /* 提交要确认成功：有些页面点了「提交」还要再点一次「确定」，有些点了没反应 */
  async function submitPage() {
    const cands = [...document.querySelectorAll('button,div,a')]
      .filter((el) => visible(el) && /^(提交|交卷|完成答题)$/.test(norm(el.textContent)))
      .sort((a, b) => norm(a.textContent).length - norm(b.textContent).length);
    /* 练习题页有两个「提交」：底部固定栏的 div.bottom-btn 点了没反应，真正生效的是 div.submit-btn，
       必须先挑后者，否则点了等 12 秒超时会被误判成提交失败。 */
    const btn = cands.find((el) => /submit/i.test(String(el.className)))
      || cands.find((el) => /btn|act/i.test(String(el.className)))
      || cands[0];
    if (!btn) throw new Error('找不到提交按钮');
    /* 提交按钮在长页面底部（视口外）：不滚过去就点，平台会当没点，然后超时误判失败 */
    btn.scrollIntoView({ block: 'center' });
    await wait(400);
    const previousText = document.body.innerText || '';
    const receipt = /提交成功|已提交|交卷成功|投票成功/;
    await requireCurrentTask();
    btn.click();
    let confirmed = false, asked = false;
    for (let i = 0; i < 20; i++) {
      await wait(600);
      if (R.quizView.test(location.pathname) || /\/page\/qvote\/stu\/studentQvote/.test(location.pathname)) {
        confirmed = true;
        break;
      }
      const txt = document.body.innerText || '';
      if (receipt.test(txt) && !receipt.test(previousText)) { confirmed = true; break; }
      if (!asked) {
        const ok = [...document.querySelectorAll('button,div,a')].find((el) => visible(el) && /^(确定|确认|继续提交)$/.test(norm(el.textContent)));
        if (ok) { await requireCurrentTask(); ok.click(); asked = true; }
      }
    }
    if (!confirmed) throw new Error('点了提交但页面没反应，未确认成功');
  }


  async function onQuiz(s) {
    try {
      /* 已提交过的练习可能直接给查看页：先看有没有「已提交」字样且没有提交按钮，有就记完成 */
      if (/已提交|已完成/.test(document.body.innerText || '') && !submitBtn()) return finish('done', '这道练习已提交过');
      if (!(await waitFor('.question-box .question-item'))) throw new Error('题目页未加载出来');
      if (!submitBtn()) return finish('skip', '未找到提交按钮，无法确认练习已提交');
      const qs0 = readQuiz();
      if (!qs0.length || qs0.some((q) => !q.stem)) throw new Error('题目还没加载完整，稍后重试');
      const cfgQ = (await chrome.storage.local.get('config')).config || {};
      const bad = cfgQ.ignoreIncomplete === true ? '' : qs0.map((q) => HW.AIDetection?.incomplete?.(q.stem) || '').find(Boolean);
      if (bad) return finish('skip', '题干信息不全（' + bad + '），请补充材料或自己作答');
      await fillQuizPage().then((filled) => stepCheck('提交前', '【练习】\n' + filled.join('\n\n')));
      await submitPage();
      await finish('done');
    } catch (e) { await finish('fail', e.message || String(e)); }
  }

  /* ---------- 投票：正确/错误 ---------- */
  async function onVote(s) {
    try {
      if (!(await waitFor('.question-lists li.question-list a'))) throw new Error('投票页未加载出来');
      const stem = norm(document.querySelector('.vote-info .question-name, .vote-info p, .vote-info')?.textContent).slice(0, 2000);
      if (!stem) throw new Error('投票题目还没加载出来');
      const cfgV = (await chrome.storage.local.get('config')).config || {};
      const bad = cfgV.ignoreIncomplete === true ? '' : (HW.AIDetection?.incomplete?.(stem) || '');
      if (bad) return finish('skip', '题干信息不全（' + bad + '），请补充材料或自己作答');
      /* 选项是 li.question-list，选中态 = 该 li 带 active */
      const items = [...document.querySelectorAll('.question-lists li.question-list')].filter(visible);
      if (!items.length) throw new Error('未识别到投票选项');
      const labels = items.map((li) => norm(li.querySelector('a')?.textContent || li.textContent).replace(/^[A-H]\s*/, ''));
      const r = await ask({ type: 'judge', stem, options: labels.map((text, i) => ({ key: 'ABCDEFGH'[i], text })), blanks: 0 });
      const letter = /^[A-H]$/i.test(r) ? r.toUpperCase().charCodeAt(0) - 65 : -1;
      const judge = text => /^(对|正确|是|√)$/.test(text) ? '对' : /^(错|错误|否|×)$/.test(text) ? '错' : '';
      const hit = letter >= 0 ? letter : labels.findIndex(label => label === r || (judge(r) && judge(label) === judge(r)));
      const target = items[hit];
      if (!target) throw new Error('答案与投票选项不匹配');
      await stepCheck('提交前', '【投票】\n' + stem.slice(0, 300) + '\n选择：' + labels[hit]);
      (target.querySelector('a') || target).click(); // 只有点 a 才会选中
      await wait(500);
      if (!target.classList.contains('active') && !target.querySelector('a.active')) throw new Error('投票选项没有选中');
      await submitPage();
      await finish('done');
    } catch (e) { await finish('fail', e.message || String(e)); }
  }

  /* ---------- 抢答：只填空，填写和时间核对通过才点「抢」 ---------- */
  const grabStem = () => {
    const el = document.querySelector('.list-info-operate textarea') || document.querySelector('.top-con textarea');
    return norm(el?.value || el?.textContent);
  };

  async function requireGrabTime() {
    const state = await requireCurrentTask();
    const deadline = state.queue?.find(task => task.id === state.currentId)?.deadline;
    if (!deadline) throw new Error('无法确认抢答剩余时间');
    if (Math.min(deadline, state.endAt || Infinity) - Date.now() < 1000 ||
        [...document.querySelectorAll('#noAnswerList, .empty-data')].some(visible)) {
      throw new Error('抢答已结束或剩余时间不足');
    }
  }

  async function onGrab() {
    const cfg = (await chrome.storage.local.get('config')).config || {};
    if (cfg.taskGrabMode === 'off') return finish('skip', '抢答题未处理（设置里可开启）');
    try {
      if (!(await waitFor('#quickAnswer', 12000))) throw new Error('抢答页面未加载出来');
      /* 已出结果的抢答页会显示正确答案和排名榜，但任务列表仍标「进行中」：别当失败反复重进 */
      if (/正确答案|我的排名/.test(document.body.innerText || '')) return finish('done', '抢答已结束（页面已出结果）');
      const stem = grabStem();
      const label = /^(?:【填空题】|填空题(?:\s*[:：]|\s+|$))/;
      const blank = /_{2,}|＿{2,}|（\s*）|\(\s*\)/;
      if (!/[\p{L}\p{N}]/u.test(stem.replace(label, ''))) return finish('skip', '抢答题干为空');
      if (/^【?(?:单选题|多选题|选择题|判断题|简答题|问答题|论述题)/.test(stem) ||
          (!label.test(stem) && !blank.test(stem))) return finish('skip', '抢答题不是填空题');
      const missing = HW.AIDetection?.incomplete?.(stem);
      if (missing) return finish('skip', '抢答题干信息不全（' + missing + '）');
      const input = () => document.querySelector('#answerButton textarea');
      if (!visible(input())) throw new Error('未找到抢答输入框');
      await requireGrabTime();
      const answer = norm(await ask({ type: 'blank', stem, options: [], blanks: 0 }));
      if (!answer || /^(?:无法(?:确定|作答|判断)|不确定|信息不足|cannot determine|unable to answer)[.。!！]?$/i.test(answer)) {
        throw new Error('AI 未返回可用的抢答答案');
      }
      await requireGrabTime();
      if (grabStem() !== stem) throw new Error('抢答题干已变化');
      const box = input();
      if (!visible(box) || box.disabled || box.readOnly) throw new Error('抢答输入框不可填写');
      box.focus();
      box.value = answer;
      box.dispatchEvent(new Event('input', { bubbles: true }));
      await wait(400);
      await stepCheck('提交前', '【抢答】\n' + stem + '\n答案：' + answer);
      await requireGrabTime();
      if (grabStem() !== stem) throw new Error('抢答题干已变化');
      if (!visible(input()) || norm(input()?.value) !== answer) throw new Error('抢答答案未成功填入');
      const btn = document.querySelector('#qiangdabutton.enable') ||
        [...document.querySelectorAll('.btn-quick')].find((el) => visible(el) && /^抢/.test(norm(el.textContent)) && !/已准备|上限/.test(norm(el.textContent)));
      if (!visible(btn) || btn.disabled) throw new Error('抢答按钮不可用（可能未开启或人数已满）');
      btn.click();
      await wait(1500);
      const ok = /抢答成功|恭喜|已抢答/.test(document.body.innerText || '');
      await finish(ok ? 'done' : 'fail', ok ? '' : '已点「抢」但没看到成功提示，请在手机上确认');
    } catch (e) { await finish('fail', e.message || String(e)); }
  }

  /* ---------- 讨论：复用话题页回复 ---------- */
  async function onTopic(s) {
    try {
      /* 通用标题和回复框可能先渲染，等老师发布的标题或正文出现再判断。 */
      let topic;
      for (let i = 0; i < 30; i++) {
        topic = HW.CXAdapter.discussion();
        if (topic?.stem) break;
        await wait(500);
      }
      if (!topic) throw new Error('话题页未加载出来');
      if (!topic.stem) return finish('skip', '题干信息不全（讨论没有实际题干），请人工确认');
      const { box } = topic;
      const stem = topic.stem.slice(0, 2000);
      const cfgT = (await chrome.storage.local.get('config')).config || {};
      const myName = (await chrome.storage.local.get(USER_KEY))[USER_KEY] || '';
      const bad = cfgT.ignoreIncomplete === true ? '' : HW.AIDetection.incomplete(stem);
      if (bad) return finish('skip', '题干信息不全（' + bad + '），请补充材料或自己作答');
      /* 本机记录 + 页面双重校验。
         教训（2026-11-27 实测重复回复）：回复列表是异步渲染的，进页面时立刻查会读到 0 条，
         被当成「没答过」又发一遍。所以必须先等列表渲染，拿不准就跳过，绝不能盲发。 */
      const TOPICS = 'hwTaskTopics';
      const m = location.pathname.match(/\/([0-9a-f]{16,})_topicDiscuss/);
      const topicId = m ? m[1] : location.pathname;
      const topics = (await chrome.storage.local.get(TOPICS))[TOPICS] || {};
      /* 记录按话题 id 全局唯一：同一浏览器换账号也不再重发（重复回复绝对不允许，宁可不漏） */
      const recorded = Object.keys(topics).some((k) => k === topicId || k.endsWith('|' + topicId));
      if (recorded) return finish('done', '这个话题之前已回复过（本机记录）');

      /* 等回复列表真的渲染出来；一直空着就无法判断是「没人回复」还是「没加载」，不能猜 */
      const items = () => [...document.querySelectorAll('.topicDetail_replyList .topicDetail_replyItem')];
      let loaded = false;
      for (let i = 0; i < 24; i++) {
        if (items().length) { loaded = true; break; }
        if (/暂无回复|还没有回复|快来抢沙发/.test(document.body.innerText || '')) { loaded = true; break; }
        await wait(500);
      }
      if (!loaded) return finish('skip', '回复列表没加载出来，无法确认是否已回复过，留给人工');
      const hasOwnReply = () => items().some((it) => /编辑|删除/.test(it.querySelector('.operate_con')?.textContent || ''))
        || items().some((it) => /编辑|删除/.test(it.textContent || ''))
        || (myName && items().some((it) => (it.textContent || '').includes(myName)));
      if (hasOwnReply()) {
        topics[topicId] = Date.now();
        await chrome.storage.local.set({ [TOPICS]: topics });
        return finish('done', '这个话题之前已回复过（页面上有本人回复）');
      }

      const ans = await ask({ type: 'discuss', stem, options: [], blanks: 0 });
      if (!ans) throw new Error('AI 未返回内容');
      const reply = ans.slice(0, 200);
      box.focus();
      box.value = reply;
      box.dispatchEvent(new Event('input', { bubbles: true }));
      await wait(600);
      const btn = [...document.querySelectorAll('.addReply')].find(visible);
      if (!btn) throw new Error('找不到回复按钮');
      await stepCheck('提交前', '【讨论】\n' + stem.slice(0, 200) + '\n回复：\n' + reply);
      /* 点「回复」前最后再查一次页面：等 AI 答复的这几秒里列表可能已经渲染出本人回复 */
      if (hasOwnReply()) {
        topics[topicId] = Date.now();
        await chrome.storage.local.set({ [TOPICS]: topics });
        return finish('done', '这个话题已经回复过（提交前复检发现）');
      }
      const expected = norm(reply);
      const matchingReplies = () => items().filter(it => norm(it.textContent).includes(expected)).length;
      const before = matchingReplies();
      btn.click();
      await wait(1500);
      const ok = matchingReplies() > before;
      if (ok) {
        topics[topicId] = Date.now();
        await chrome.storage.local.set({ [TOPICS]: topics });
      }
      await finish(ok ? 'done' : 'fail', ok ? '' : '回复后未在页面看到内容，请人工确认');
    } catch (e) { await finish('fail', e.message || String(e)); }
  }

  async function toggle(s) {
    if (s?.active) {
      s.active = false;
      await setState(s);
      return;
    }
    const cfg = (await chrome.storage.local.get('config')).config || {};
    const end = Math.max(0, Number(cfg.taskHostEnd) || 0);
    const context = await chrome.runtime.sendMessage({ type: 'HW_TASK_CONTEXT' });
    if (!context?.ok) return;
    const next = {
      active: true, ownerTabId: context.tabId, startedAt: Date.now(),
      endAt: end > 0 ? Date.now() + end * 60000 : 0,
      listUrl: location.href, queue: [], permanent: {}, round: 0, report: null,
    };
    await setState(next);
    location.reload();
  }

  /* ---------- 路由 ---------- */
  (async function main() {
    if (!Object.values(R).some(pattern => pattern.test(location.href)) && !location.pathname.includes('/page/qvote/stu/studentQvote')) return;
    const s = await getState();
    if (!s) return;
    if (s.active && s.ownerTabId == null) { await setState({ ...s, active: false }); return; }
    const context = await chrome.runtime.sendMessage({ type: 'HW_TASK_CONTEXT' });
    if (!context?.ok || (s.active && s.ownerTabId !== context.tabId)) return;
    if (R.list.test(location.pathname)) return onList(context.tabId);
    if (!s.active || !s.currentId) return;
    const activeId = new URLSearchParams(location.search).get('activeId');
    if (activeId && activeId !== s.currentId) return;
    if (R.topic.test(location.href) && (!s.currentUrl || new URL(s.currentUrl, location.href).pathname !== location.pathname)) return;
    pageTaskId = s.currentId;
    pageStartedAt = s.startedAt;
    /* 检查点停住后刷新了页面：把暂停条挂回来，点「继续」才接着走 */
    const pause = (await chrome.storage.local.get('hwTaskPause')).hwTaskPause;
    if (pause) {
      if (Date.now() - (pause.at || 0) > 30 * 60000) await chrome.storage.local.remove('hwTaskPause');
      else await askCheck(pause.stage + '（恢复）', pause.detail || '');
    }
    if (R.sign.test(location.pathname)) return finish('skip', '手势签到需要重绘老师的手势，留给人工');
    if (R.quiz.test(location.pathname)) return onQuiz(s);
    /* 练习查看页：这题之前已交过，直接记完成回列表，否则会一直卡在无提交按钮的页面上 */
    if (R.quizView.test(location.pathname)) return finish('done', '这道练习已提交过');
    if (R.vote.test(location.pathname)) return onVote(s);
    if (R.grab.test(location.pathname)) return onGrab();
    /* 投票提交成功后平台会跳到详情页（studentQvote），这就算已完成，别再来回重试 */
    if (/\/page\/qvote\/stu\/studentQvote/.test(location.pathname)) return finish('done');
    if (R.topic.test(location.href)) return onTopic(s);
  })().catch((e) => {
    /* 出错不能静默：写进存储，面板会显示最后一条错误 */
    try { chrome.storage.local.set({ hwTaskLastError: String(e?.message || e) + ' @ ' + location.pathname }); } catch { /* 忽略 */ }
    console.error('[task-follow]', e);
  });

  HW.TaskFollow = { getState, setState, toggle };
})();
