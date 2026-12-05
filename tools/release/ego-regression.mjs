import assert from 'node:assert/strict';

export async function run(origin, spaceId) {
  const task = await taskSpace(spaceId || 'extension-release-regression');
  const page = task.page('p1');
  const wait = (predicate, arg) => page.waitForFunction(predicate, arg, { timeout: 10000 });
  /* 面板与确认浮层都在 shadow root 里；ego 0.6.x 的 page.click 只找主文档可见元素会超时。
     ego 的 evaluate 会把带 ?. / 箭头函数 / for..of 的复杂表达式弄坏（实测同一页面手动单句能查到、
     这套写法返回 false），所以只用最简单的 DOM 语句：先探路径，再逐级 click。 */
  const clickShadow = async (selector, label) => {
    const clickExpr = '(function(){ var s = ' + JSON.stringify(selector) + ';' +
      ' var p = document.getElementById("hw-panel-host"); var c = document.getElementById("hw-step-check");' +
      ' var e = (p && p.shadowRoot && p.shadowRoot.querySelector(s)) || (c && c.shadowRoot && c.shadowRoot.querySelector(s)) || document.querySelector(s);' +
      ' if (e) { e.click(); return true; } return false; })()';
    for (let i = 0; i < 60; i++) {
      if (await page.evaluate(clickExpr)) return;
      await page.waitForTimeout(200);
    }
    throw new Error('找不到可点击元素：' + selector + '（' + label + '）');
  };
  const go = pathname => page.goto(origin + pathname, { timeout: 8000 });

  await go('/mycourse/stu');
  await wait(() => {
    const root = document.querySelector('#hw-panel-host')?.shadowRoot;
    return root && !root.querySelector('.taskview').classList.contains('hidden');
  });
  await clickShadow('.fab', '打开测试面板');
  assert.equal(await page.evaluate(() =>
    !!document.querySelector('#hw-panel-host').shadowRoot.querySelector('.tasktest')), false,
  '正式面板不能显示本地测试入口');
  await clickShadow('.taskrefresh', '刷新模拟任务列表');
  await wait(() => releaseFixture.store.hwTaskState.queue[0]?.id === '7');
  const refreshed = await page.evaluate(() => ({
    actions: releaseFixture.actions,
    queue: releaseFixture.store.hwTaskState.queue.map(task => task.title),
    errors: releaseFixture.errors,
  }));
  assert.deepEqual(refreshed.actions, ['task-nav']);
  assert.deepEqual(refreshed.queue, ['新出现的模拟任务']);
  assert.deepEqual(refreshed.errors, []);
  console.log('通过｜刷新点击课程「任务」入口，等待加载后取到新任务');

  for (const scenario of ['expired', 'stopped', 'allowed']) {
    await go('/page/answer/stuAnswer?activeId=7');
    await wait(() => !!document.querySelector('#hw-step-check')?.shadowRoot?.querySelector('.go'));
    assert.equal(await page.evaluate(() => document.querySelector('#answerButton textarea').value), '北京');
    await page.evaluate(scenario => {
      const state = releaseFixture.store.hwTaskState;
      if (scenario === 'expired') state.queue[0].deadline = Date.now() - 1;
      if (scenario === 'stopped') state.active = false;
    }, scenario);
    await clickShadow('.go', '结束模拟提交前核对');
    await wait(scenario => releaseFixture.actions.includes('submit') ||
      (scenario === 'expired' && !!releaseFixture.store.hwTaskState.permanent['7']) ||
      (scenario === 'stopped' && releaseFixture.stoppedReads >= 2), scenario);
    const submission = await page.evaluate(() => ({
      actions: releaseFixture.actions,
      reason: releaseFixture.store.hwTaskState.permanent['7']?.reason || '',
      errors: releaseFixture.errors,
    }));
    assert.deepEqual(submission.actions, scenario === 'allowed' ? ['submit'] : [], scenario);
    if (scenario === 'expired') assert.match(submission.reason, /剩余时间不足/);
    assert.deepEqual(submission.errors, []);
  }
  console.log('通过｜已填模拟题在到期或停止后零提交，有效对照题触发一次模拟按钮');

  await go('/mycourse/studentstudy');
  await wait(() => !!releaseFixture?.video);
  assert.equal(await page.evaluate(() => releaseFixture.video.muted), false);
  await clickShadow('#start', '启动模拟刷课');
  await wait(() => releaseFixture.video.muted && !releaseFixture.video.paused);
  assert.equal(await page.evaluate(() => releaseFixture.video.playbackRate), 1);
  await page.evaluate(() => releaseFixture.addRateToggle());
  await wait(() => releaseFixture.notes.some(line => line.includes('没提供倍速选项')));
  await page.evaluate(() => releaseFixture.addRateChoices());
  await wait(() => releaseFixture.actions.includes('rate-4') && releaseFixture.video.playbackRate === 4);
  console.log('通过｜倍速菜单和选项延迟出现后，切到播放器最高 4 倍速');

  await clickShadow('#stop', '停止模拟刷课');
  const audio = await page.evaluate(() => ({
    running: HW.Watch.running,
    muted: releaseFixture.video.muted,
    previouslyMuted: releaseFixture.video.ownerDocument.querySelector('#already-muted').muted,
    errors: releaseFixture.errors,
  }));
  assert.deepEqual(audio, { running: false, muted: false, previouslyMuted: true, errors: [] });
  console.log('通过｜停止刷课恢复播放器原来的声音');

  if (!spaceId) await task.finish({ keep: [] });
  console.log('HW_RELEASE_BROWSER_RESULT=refresh,submission,delayed-rate,restore-audio');
}
