const fixture = window.releaseFixture = { errors: [], actions: [], notes: [] };
window.addEventListener('error', event => fixture.errors.push(event.message));
window.addEventListener('unhandledrejection', event => fixture.errors.push(String(event.reason)));

const store = fixture.store = { config: { engine: 'api', panelMode: 'task', autoUpdate: false } };
let background;
Object.assign(window.chrome ||= {}, {
  runtime: {
    id: 'release-fixture',
    getManifest: () => ({ version: '0.0.0' }),
    getURL: file => new URL(file, location.origin).href,
    onMessage: { addListener(listener) { background ??= listener; } },
    async sendMessage(message) {
      if (message.type === 'HW_TASK_CONTEXT') return { ok: true, tabId: 5 };
      if (message.type === 'HW_TASK_ASK') return { ok: true, answer: '北京' };
      if (message.type === 'HW_TASK_BACK') return { ok: true };
      return background
        ? new Promise(resolve => background(message, { url: location.href, tab: { id: 5, url: location.href }, frameId: 0 }, resolve))
        : { ok: true };
    },
  },
  tabs: { onUpdated: { addListener() {} } },
  permissions: { contains: async () => true },
  scripting: {
    async executeScript({ target, func }) {
      if (target.tabId !== 5) throw new Error('刷新必须使用发起操作的标签页');
      const contexts = target.allFrames ? [window, ...Array.from(window.frames)] : [window];
      return Promise.all(contexts.map(async frame => ({ result: await frame.eval('(' + func.toString() + ')')() })));
    },
  },
  storage: {
    onChanged: { addListener() {} },
    local: {
      async get(keys) {
        if (keys === 'hwTaskState' && store.hwTaskState?.active === false) fixture.stoppedReads = (fixture.stoppedReads || 0) + 1;
        return keys == null ? structuredClone(store) :
          Object.fromEntries((Array.isArray(keys) ? keys : [keys]).map(key => [key, structuredClone(store[key])]));
      },
      async set(values) { Object.assign(store, structuredClone(values)); },
      async remove(key) { delete store[key]; },
    },
  },
});

if (location.pathname === '/mycourse/stu') {
  store.hwTaskState = { active: false, queue: [{ id: 'old' }], permanent: {} };
  document.querySelector('nav a').addEventListener('click', event => {
    event.preventDefault();
    fixture.actions.push('task-nav');
    document.querySelector('iframe').src = event.currentTarget.href + '?courseid=1&clazzid=2&cpi=3';
  });
  await import('/background/service-worker.js');
  HW.Panel.init();
} else if (location.pathname === '/page/answer/stuAnswer') {
  store.config.taskStepCheck = true;
  // 模拟旧的本地配置，正式代码也必须走正常的模拟提交路径。
  store.config.taskTestMode = true;
  store.hwTaskState = {
    active: true, startedAt: Date.now(), ownerTabId: 5, currentId: '7', permanent: {},
    queue: [{ id: '7', deadline: Date.now() + 60000 }],
  };
  document.querySelector('#qiangdabutton').addEventListener('click', () => {
    fixture.actions.push('submit');
    document.querySelector('#quickAnswer').append('抢答成功');
  });
  await import('/content/course/task-follow.js');
} else if (location.pathname === '/mycourse/studentstudy') {
  const frame = document.querySelector('iframe');
  if (!frame.contentDocument.querySelector('#course-video')) {
    await new Promise(resolve => frame.addEventListener('load', resolve, { once: true }));
  }
  const doc = frame.contentDocument;
  const video = fixture.video = doc.querySelector('#course-video');
  const play = doc.querySelector('.vjs-play-control');
  let startedAt = 0;
  // 保留真实媒体元素的 muted 和 playbackRate，播放进度由本地播放器模拟。
  Object.defineProperties(video, {
    currentSrc: { value: location.origin + '/fixture/movie.mp4' },
    duration: { value: 120 },
    readyState: { value: 4 },
    paused: { get: () => !startedAt },
    currentTime: { get: () => startedAt ? 1 + (performance.now() - startedAt) / 1000 : 0 },
  });
  play.addEventListener('click', () => {
    startedAt = startedAt ? 0 : performance.now();
    play.textContent = startedAt ? '暂停' : '播放';
  });
  fixture.addRateToggle = () => {
    const toggle = doc.createElement('button');
    toggle.className = 'vjs-playback-rate';
    toggle.textContent = '倍速';
    const menu = doc.createElement('ul');
    menu.hidden = true;
    toggle.addEventListener('click', () => {
      fixture.actions.push('open-rate');
      menu.hidden = !menu.hidden;
    });
    doc.body.append(toggle, menu);
    fixture.addRateChoices = () => {
      for (const rate of [1, 2, 4]) {
        const option = doc.createElement('li');
        option.className = 'vjs-menu-item';
        option.textContent = rate + 'x';
        option.addEventListener('click', () => {
          fixture.actions.push('rate-' + rate);
          video.playbackRate = rate;
          menu.hidden = true;
        });
        menu.append(option);
      }
    };
  };
  document.querySelector('#start').addEventListener('click', () => HW.Watch.start({
    rate: 2, autoRate: true, onLive: note => fixture.notes.push(note), onNote: note => fixture.notes.push(note),
  }));
  document.querySelector('#stop').addEventListener('click', () => HW.Watch.stop());
}
