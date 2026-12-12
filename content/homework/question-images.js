/* 只收集题干、选项和共享材料中的图片，图片不可读时必须报错。 */
(function () {
  'use strict';
  const HW = (window.HW = window.HW || {});
  const ROOT_SEL = '.questionLi,.TiMu,.mark_item,.q-item,.question-item,.question,.exam-question,.topic-item,fieldset';
  const IMAGE_SEL = 'img,canvas,svg';
  const isQuestionImage = img => !img.closest?.('.asFlagBtn');
  function questionRoot(q) {
    const el = q.el || {};
    const target = el.stateInput || el.labels?.[0]?.clickEl || el.labels?.[0]?.input || el.fields?.[0] || el.inputs?.[0] || el.iframe || el.iframes?.[0];
    return el.root || target?.closest?.(ROOT_SEL) || null;
  }
  function imageNodes(q) {
    const root = questionRoot(q);
    const areas = [...(q.el?.contexts || [])];
    if (root?.matches('.questionLi')) {
      areas.push(...root.querySelectorAll('.mark_name,.Zy_TItle,.answer_p'));
    } else if (root) areas.push(root);
    else if (!areas.length) throw new Error('无法定位题目图片区域');
    const images = new Set();
    for (const area of areas) {
      if (area.matches?.(IMAGE_SEL)) images.add(area);
      for (const img of area.querySelectorAll(IMAGE_SEL)) images.add(img);
    }
    /* 公式图（ans-latex-moudle）也要发：豆包/API 看到渲染后的公式比纯 LaTeX 文字更稳。
       原图直读失败时会走截图，需要用户点工具栏图标授权当前页面。 */
    return [...images].filter(isQuestionImage);
  }

  /* 题图分组：给每张图标清「这是题干的」还是「这是选项 A 的」。
     一道题常有好几张图——第 4 题 3 张题干 + 每选项 1 张，第 6 题题干 4 张 + 每选项 2 张。
     原来只是把图按顺序一串发给模型、不给任何标签，模型得自己数着猜哪几张属于 A，
     一错位就整题答错（2026-12-05 第 4/6 题：A 是当成标准正态算出的值）。
     分组后把标签写进消息文本，模型就能对上「选项 A 的两张图是同一个式子」。 */
  function imageGroups(q) {
    const root = questionRoot(q);
    const groups = [];
    const seen = new Set();
    const push = (label, node) => {
      if (!node) return;
      const imgs = node.matches?.(IMAGE_SEL) ? [node] : [...(node.querySelectorAll?.(IMAGE_SEL) || [])];
      for (const img of imgs) { if (!isQuestionImage(img) || seen.has(img)) continue; seen.add(img); groups.push({ label, img }); }
    };
    /* 共享材料图（题块外）先收，再题干、再选项。 */
    for (const area of q.el?.contexts || []) push('材料', area);
    if (root?.matches?.('.questionLi')) {
      const stem = root.querySelector?.('.mark_name,.Zy_TItle');
      if (stem) push('题干', stem);
      const labels = q.el?.labels || [];
      for (const l of labels) {
        if (l.clickEl && root.contains?.(l.clickEl)) push('选项 ' + String(l.key || '').toUpperCase(), l.clickEl);
      }
      /* 没认出带 label 结构的题（纯样式选项）：退回整块收集，标签只标题干/其余。 */
      if (!labels.length) {
        for (const area of root.querySelectorAll?.('.answer_p') || []) push('选项', area);
      }
    } else if (root) {
      push('题干', root);
    }
    if (!groups.length) return imageNodes(q).map((img) => ({ label: '题干', img }));
    return groups;
  }
  let screenshotQueue = Promise.resolve();
  function screenshot(node, capture) {
    const job = screenshotQueue.then(() => captureScreenshot(node, capture));
    screenshotQueue = job.catch(() => {});
    return job;
  }
  async function captureScreenshot(node, capture) {
    if (!node?.isConnected || !node.ownerDocument?.defaultView) throw new Error('题图已离开页面');
    const win = node.ownerDocument.defaultView;
    if (node.ownerDocument.visibilityState !== 'visible') throw new Error('作业标签页不可见，无法截取题图');
    const saved = [], hidden = [];
    let current = win, element = node;
    try {
      while (current) {
        const doc = current.document;
        const host = doc.getElementById('hw-panel-host');
        if (host) { hidden.push([host, host.style.getPropertyValue('visibility'), host.style.getPropertyPriority('visibility')]); host.style.setProperty('visibility', 'hidden', 'important'); }
        for (let parent = element.parentElement; parent; parent = parent.parentElement) saved.push([parent, parent.scrollLeft, parent.scrollTop]);
        saved.push([current, current.scrollX, current.scrollY]);
        if (current === current.top) break;
        element = current.frameElement;
        if (!element) throw new Error('无法读取跨域题目框架');
        current = current.parent;
      }
      node.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
      await new Promise(resolve => { const timer = setTimeout(resolve, 150); win.requestAnimationFrame(() => { clearTimeout(timer); resolve(); }); });
      const style = win.getComputedStyle(node);
      if (style.display === 'none' || style.visibility !== 'visible' || Number(style.opacity) === 0) throw new Error('题图不可见，无法截图');
      let r = node.getBoundingClientRect();
      let rect = { x: r.left, y: r.top, width: r.width, height: r.height };
      current = win;
      while (true) {
        if (rect.width < 1 || rect.height < 1 || rect.x < 0 || rect.y < 0 || rect.x + rect.width > current.innerWidth || rect.y + rect.height > current.innerHeight) throw new Error('题图未完整显示在窗口内，请手动调整页面');
        if (current === current.top) break;
        const frame = current.frameElement;
        if (!frame) throw new Error('无法读取跨域题目框架');
        const fr = frame.getBoundingClientRect();
        const sx = fr.width / frame.offsetWidth, sy = fr.height / frame.offsetHeight;
        rect = { x: fr.left + (frame.clientLeft + rect.x) * sx, y: fr.top + (frame.clientTop + rect.y) * sy, width: rect.width * sx, height: rect.height * sy };
        current = current.parent;
      }
      return await capture({ rect, viewport: { width: current.innerWidth, height: current.innerHeight } });
    } finally {
      for (const [target, x, y] of saved.reverse()) {
        if (target.window === target) target.scrollTo(x, y);
        else { target.scrollLeft = x; target.scrollTop = y; }
      }
      for (const [host, value, priority] of hidden) value ? host.style.setProperty('visibility', value, priority) : host.style.removeProperty('visibility');
    }
  }
  async function loadGrouped(q, load, capture) {
    const groups = imageGroups(q);
    /* 公式图带 data 源码、文字里已还原成可读公式的，不再发图。 */
    const unreadable = groups.filter(({ img }) => !(img.matches?.('img.ans-latex-moudle,img.ans-edrawmath-moudle')
      && HW.AIDetection?.imageText?.(img)));
    if (!unreadable.length) return [];
    /* 先读原图（最清楚）；读不到的再逐张截图，仍不行才整题截一张兜底。 */
    const rows = new Array(unreadable.length);
    const failed = [];
    for (const [index, { label, img }] of unreadable.entries()) {
      const src = img.currentSrc || img.src || img.getAttribute('src');
      try {
        if (!src) throw new Error('题图没有可读取的原图');
        const value = /^data:image\/(?:png|jpeg|webp|gif);base64,/i.test(src) ? src : await load(src);
        if (!/^data:image\/(?:png|jpeg|webp|gif);base64,/i.test(value || '')) throw new Error('题目图片读取失败');
        rows[index] = { label, data: value };
      } catch (error) {
        if (!capture) throw error;
        failed.push(index);
      }
    }
    try {
      for (const index of failed) {
        const { label, img } = unreadable[index];
        rows[index] = { label, data: await screenshot(img, capture) };
      }
      return rows;
    } catch (error) {
      const root = questionRoot(q);
      if (!root || !unreadable.every(({ img }) => root.contains(img))) throw error;
    }
    try { return [{ label: '整题', data: await screenshot(questionRoot(q), capture) }]; }
    catch (error) { throw new Error('题目图片无法完整截图：' + String(error.message || error) + '（请最大化作业窗口后重试）'); }
  }
  /* 兼容旧调用：只要图片数据、不要分组信息。 */
  async function collect(q, load, capture) {
    return (await loadGrouped(q, load, capture)).map((row) => row.data);
  }
  HW.QuestionImages = { imageNodes, imageGroups, questionRoot, collect, loadGrouped, screenshot };
})();
