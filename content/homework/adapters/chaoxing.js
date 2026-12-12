/* 超星学习通专用适配器（真实 DOM 结构于 2026-09-26 在 mooc2 作业页实测确认）：
   - 题块 .questionLi[id=question{id}][typename=单选题/多选题/判断题/填空题/简答题/写作题]
   - 答案状态载体 = 隐藏 input[name="answer{id}"] 的 value（"A"/"ABC"/对错，写作题存 JSON；""=未答，提交读它）
   - 题型另有隐藏 input[name="answertype{id}"]（0 单选 1 多选 2 填空 3 判断 4 简答；2026-10-11 实测写作题 = 26）
   - 可见选项 = .answerBg 行，点击行即写入状态；选中标记 = 字母圈 span 的 check_answer 类
   - 简答 = textarea / UEditor iframe；写作题 = 可见 textarea（.textarea26，页面 input 事件把正文写进隐藏 input） */
(function () {
  'use strict';
  window.HW = window.HW || {}; // 必须先建命名空间（适配器是第一个加载的内容脚本）
  if (window.HW.CXAdapter) return;
  const TYPE_MAP = { '单选题': 'choice', '多选题': 'multi', '判断题': 'judge', '填空题': 'blank', '简答题': 'subjective', '写作题': 'subjective' };
  const norm = (s) => (s || '').replace(/\s+/g, ' ').trim();
  const textOf = el => window.HW.AIDetection?.textOf?.(el) || norm(el?.textContent);
  const TOPIC_LABEL = /^(?:主题讨论|课堂讨论|课程讨论|讨论题|讨论)[\s:：。.!！?？]*$/;
  /* 考试页（exam-ans）没有 typename / answertype：题块 id 是 sigleQuestionDiv_<qid>，
     题型写在题号旁的 aria-label「(多选题, 2.0 分)」里，个别页面有 typeName<qid> 隐藏项。 */
  const KIND = { 单选题: 'choice', 多选题: 'multi', 判断题: 'judge', 填空题: 'blank', 简答题: 'subjective', 论述题: 'subjective', 编程题: 'subjective' };
  const NAMED = /\((单选题|多选题|判断题|填空题|简答题|论述题|编程题)/;
  const qidOf = (q) => {
    const raw = (q.id || '').replace(/^question/, '');
    if (/^\d+$/.test(raw)) return raw;
    return (/\d{5,}/.exec(q.id || '') || [])[0] || '';
  };
  const examType = (q) => {
    const named = norm(q.querySelector('input[name^="typeName"]')?.value);
    if (KIND[named]) return KIND[named];
    const label = norm(q.querySelector('.mark_name .colorShallow')?.getAttribute('aria-label') ||
      q.querySelector('.mark_name .colorShallow')?.textContent);
    const m = NAMED.exec(label);
    return m ? KIND[m[1]] : '';
  };

  const CX = {
    discussion(doc = document) {
      const title = doc.querySelector('.topicDetail_detail .topicDetail_title');
      const box = doc.querySelector('.topicDetail_editContainer textarea');
      if (!title || !box) return null;
      // 按用户指定的页面状态：出现同学回复记录后，不再列为待答讨论题。
      /* 只有自己的回复项才有「编辑/删除」，别人的只有「举报」；
         不能把"页面上有任何一个同学的回复"当成自己已完成——那会让班级讨论永远识别成 0 题。 */
      const completed = [...doc.querySelectorAll('.topicDetail_replyList .topicDetail_replyItem')]
        .some((item) => /编辑|删除/.test(item.querySelector('.operate_con')?.textContent || ''));
      const body = title.closest('.topicDetail_detail')?.querySelector('.richText');
      const stem = [textOf(title), textOf(body)].filter((text) => text && !TOPIC_LABEL.test(text)).join('\n');
      return { title, box, completed, body, stem };
    },
    match(doc = document) {
      /* 考试页/整卷预览页的题块没有 typename，但一定有 .stem_answer 作答区 */
      return !!doc.querySelector('.questionLi[typename],#answer_form .question-item,.questionLi .stem_answer') || !!CX.discussion(doc);
    },
    /* 已提交查看页：题块可读但没有任何答题控件，只供「解析本题」只读使用。
       通用提取器要求题块含 input/textarea/li，填空题（dl.mark_fill）会整块被丢，
       所以这里按 .questionLi 直接取题干/题型/选项，不做可填性校验。 */
    review(doc = document) {
      const CODE = { 0: 'choice', 1: 'multi', 2: 'blank', 3: 'judge', 4: 'subjective' };
      return [...doc.querySelectorAll('.questionLi')].map((q, i) => {
        const id = (q.id || '').replace(/^question/, '');
        const label = norm(q.querySelector('.mark_name .colorShallow')?.textContent).replace(/[（）()\s]/g, '');
        const code = q.querySelector('input[name="answertype' + id + '"]')?.value;
        const type = TYPE_MAP[label] || CODE[code];
        const stem = textOf(q.querySelector('.mark_name, .Zy_TItle') || q).slice(0, 2000);
        if (!type || !stem) return null;
        const options = [...q.querySelectorAll('.mark_letter > li')].map((li, idx) => {
          const text = textOf(li).replace(/^[A-H][.、．:：)）\s]*/, '').trim();
          const key = type === 'judge' ? (/^(对|正确|是|真)/.test(text) ? 'T' : 'F') : 'ABCDEFGHIJ'[idx];
          return { key, text, li };
        });
        const blanks = type === 'blank' ? Math.max(1, q.querySelectorAll('.mark_fill dd').length) : 0;
        /* labels 带 clickEl 是为了题图分组（选项 A/B 的图要分别打标签）；查看页只读，不会被点。 */
        return { meta: { index: i, type, stem, options: options.map(({ key, text }) => ({ key, text })), blanks },
          el: { root: q, labels: options.map(({ key, text, li }) => ({ key, text, input: null, clickEl: li })), inputs: [] } };
      }).filter(Boolean);
    },
    extract(doc = document) {
      if (doc.querySelector('#answer_form .question-item')) {
        if (/手动结束|已结束/.test(doc.querySelector('.tip')?.textContent || '')) return [];
        return [...doc.querySelectorAll('#answer_form .question-item')].map((q, index) => {
          const stem = textOf(q.querySelector('.topic-txt'));
          const inputs = [...q.querySelectorAll('textarea,input[type="text"]')].filter(el => !el.disabled && !el.readOnly);
          const labels = [...q.querySelectorAll('.optionRadio,.optionCheckbox')].map((row, i) => ({
            key: 'ABCDEFGH'[i], text: textOf(row.querySelector('.optionContent') || row),
            input: row.querySelector('input[type="radio"],input[type="checkbox"]'), clickEl: row,
          })).filter(label => label.input && !label.input.disabled);
          const type = labels.length ? labels[0].input.type === 'checkbox' ? 'multi' : 'choice' : 'subjective';
          return stem && (labels.length || inputs.length) ? {
            meta: { index, type, stem, options: labels.map(({ key, text }) => ({ key, text })) }, el: { inputs, labels },
          } : null;
        }).filter(Boolean);
      }
      const topic = CX.discussion(doc);
      if (topic) {
        /* 自绘输入框的 textarea 常被判无 rects，外层 .textareawrap 可见即算展开 */
        const shown = topic.box.getClientRects().length || topic.box.closest('.textareawrap')?.getClientRects().length;
        if (topic.completed || !topic.stem || !shown || topic.box.disabled || topic.box.readOnly) return [];
        return [{ meta: { index: 0, type: 'discuss', stem: topic.stem, options: [], blanks: 0 },
          el: { inputs: [topic.box], labels: [], contexts: [topic.title, topic.body].filter(Boolean) } }];
      }
      return [...doc.querySelectorAll('.questionLi')].map((q, i) => {
        const id = qidOf(q);
        const code = q.querySelector('input[name="answertype' + id + '"]')?.value;
        const type = TYPE_MAP[q.getAttribute('typename')] || { 0: 'choice', 1: 'multi', 2: 'blank', 3: 'judge', 4: 'subjective' }[code]
          || examType(q);
        if (!type) return null;
        const title = q.querySelector('.mark_name, .Zy_TItle');
        const stem = textOf(title?.querySelector(':scope > .qnoRow + div') || title || q).slice(0, 2000);
        const stateInput = q.querySelector('input[name="answer' + id + '"]') ||
          q.querySelector('input[name="answers' + id + '"]');
        if (type === 'subjective' || type === 'blank') {
          const tas = [...q.querySelectorAll('textarea')];
          const iframe = q.querySelector('iframe');
          // 填空题：一个空一个 UEditor（交卷时页面用 UE.getEditor("answerEditor{id}{j}").getContent()
          // 现取正文，隐藏 textarea 只是源码容器，写它无效）；写作题仍走那个可见 textarea
          const eds = type === 'blank' ? [...q.querySelectorAll('[class*="edui-editor"] iframe')] : [];
          // 空数以页面声明为准（隐藏 input[name=tiankongsize{id}]），读不到才退回编辑器/文本框数量。
          // 题干里的 "____" 个数不等于空数：第22题题干两个下划线，页面只有 1 个空。
          const sizeEl = type === 'blank' ? q.querySelector('input[name="tiankongsize' + id + '"]') : null;
          const blanks = type === 'blank' ? parseInt(sizeEl && sizeEl.value, 10) || eds.length || tas.length : 0;
          return {
            meta: { index: i, type, stem, blanks, writing: type === 'subjective' && q.getAttribute('typename') === '写作题' },
            el: {
              inputs: type === 'blank' ? tas : tas.slice(0, 1),
              iframe: type === 'subjective' && iframe ? iframe : null,
              iframes: eds,
              labels: [],
              stateInput,
            },
          };
        }
        const rows = [...q.querySelectorAll('.answerBg')];
        const labels = rows.map((row, idx) => {
          const letterEl = row.querySelector('[class*="num_option"]');
          let key = norm((letterEl ? letterEl.textContent : '')).toUpperCase()[0] || 'ABCDEFGH'[idx] || 'A';
          // 判断题真值在字母圈 span 的 data 上（true=对 / false=错，2026-10-14 导出页实测）；
          // b.ri/b.wr 是旧版式的图标标记，保留兼容
          if (type === 'judge') {
            const d = (letterEl ? letterEl.getAttribute('data') : '') || '';
            key = /^true$/i.test(d) || row.querySelector('b.ri') ? 'T' : /^false$/i.test(d) || row.querySelector('b.wr') ? 'F' : key;
          }
          /* clickEl 保持外层 .answerBg：状态判读靠它的 aria-checked / check_answer；
             真正要点的位置另给 keyEl —— 考试页的点击绑定挂在字母 span 上（saveSingleSelect / saveMultiSelect），
             点外层不触发，点字母会冒泡，作业页也照样有效 */
          return { key, text: textOf(row.querySelector('.answer_p') || row), input: null, clickEl: row, keyEl: letterEl };
        });
        return {
          meta: { index: i, type, stem, options: labels.map((l) => ({ key: l.key, text: l.text })) },
          el: { inputs: [], labels, stateInput },
        };
      }).filter(Boolean);
    },
  };
  window.HW.CXAdapter = CX;
})();
