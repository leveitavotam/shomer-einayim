// חיווי ופקדי שמע לווידאו שמוסתר בידי התוסף.
(() => {
  'use strict';
  if (globalThis.__shomerAudio) return;

  const players = new Map();
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(`
    :host { color-scheme: light dark; font: 14px system-ui, sans-serif; }
    .panel { display: inline-grid; gap: 5px; padding: 5px 9px; border-radius: 6px;
      background: #222; color: #fff; text-align: center; max-width: 95%; }
    details, .controls { pointer-events: auto; }
    summary, button { cursor: pointer; }
    .controls { display: flex; flex-wrap: wrap; justify-content: center; gap: 5px; }
    details:not([open]) .controls { display: none; }
    button { font: inherit; }
    input[type="range"] { width: min(120px, 35vw); }
    [role="status"]:empty { display: none; }
  `);

  function button(label, action) {
    const el = document.createElement('button');
    el.type = 'button';
    el.textContent = label;
    el.addEventListener('click', action);
    return el;
  }

  function slider(label, max, step, action) {
    const el = document.createElement('input');
    el.type = 'range';
    el.min = '0';
    el.max = String(max);
    el.step = String(step);
    el.setAttribute('aria-label', label);
    el.addEventListener('input', () => action(el.valueAsNumber));
    return el;
  }

  function mount(video, player) {
    const host = document.createElement('div');
    host.setAttribute('data-shomer-audio', '');
    host.dir = 'rtl';
    host.style.cssText = 'text-align:center;pointer-events:none;max-width:100%;';
    const root = host.attachShadow({ mode: 'open' });
    root.adoptedStyleSheets = [...root.adoptedStyleSheets, sheet];
    const panel = document.createElement('div');
    panel.className = 'panel';
    const label = document.createElement('span');
    label.textContent = 'מצב שמע בלבד · תמונת הווידאו מוסתרת';
    const details = document.createElement('details');
    const summary = document.createElement('summary');
    summary.textContent = 'פקדי שמע';
    const controls = document.createElement('div');
    controls.className = 'controls';
    const message = document.createElement('span');
    message.setAttribute('role', 'status');
    const play = button('הפעלה', async () => {
      message.textContent = '';
      if (!video.paused && !video.ended) { video.pause(); return; }
      try { await video.play(); } catch (_) { message.textContent = 'הנגן לא הצליח להתחיל בהפעלה'; }
    });

    function seek(to) {
      const ranges = video.seekable;
      if (!ranges.length || !Number.isFinite(to)) return;
      const min = ranges.start(0);
      const max = ranges.end(ranges.length - 1);
      video.currentTime = Math.min(max, Math.max(min, to));
    }
    const back = button('10 שניות אחורה', () => seek(video.currentTime - 10));
    const forward = button('10 שניות קדימה', () => seek(video.currentTime + 10));
    const progress = slider('מיקום בסרטון', 0, 0.1, seek);
    const mute = button('השתקה', () => { video.muted = !video.muted; });
    const volume = slider('עוצמת השמע', 1, 0.05, (value) => { video.volume = value; });
    controls.append(play, back, forward, progress, mute, volume);
    details.append(summary, controls, message);
    panel.append(label, details);
    root.append(panel);

    function update() {
      play.textContent = video.paused || video.ended ? 'הפעלה' : 'השהיה';
      mute.textContent = video.muted ? 'ביטול השתקה' : 'השתקה';
      volume.value = String(video.volume);
      back.disabled = forward.disabled = !video.seekable.length;
      progress.disabled = !video.seekable.length || !Number.isFinite(video.duration);
      progress.max = Number.isFinite(video.duration) ? String(video.duration) : '0';
      progress.value = String(video.currentTime);
    }
    const listeners = new AbortController();
    for (const name of ['play', 'pause', 'ended', 'timeupdate', 'durationchange', 'progress', 'loadedmetadata', 'volumechange', 'emptied']) {
      video.addEventListener(name, update, { signal: listeners.signal });
    }

    // פקדים מובנים של video נעלמים עם הווידאו. בנגן עם פקדים משלו, הפקדים שלנו זמינים לפי בחירה.
    details.open = video.controls;
    player.host = host;
    player.listeners = listeners;
    update();
  }

  function updatePlacement(video, player) {
    if (!video.isConnected) { unwatch(video); return; }
    const rect = video.getBoundingClientRect();
    if (rect.width < 150 || rect.height < 70 || !video.parentElement) {
      if (player.host) player.host.hidden = true;
      return;
    }
    if (!player.host) mount(video, player);
    const { host } = player;
    const parent = video.parentElement;
    const bounds = parent.getBoundingClientRect();
    const overlay = getComputedStyle(parent).position !== 'static' &&
      !video.controls && bounds.height >= 100 && Math.abs(bounds.height - rect.height) < 64;
    host.style.position = overlay ? 'absolute' : '';
    host.style.insetInline = overlay ? '0' : '';
    host.style.top = overlay ? '18%' : '';
    host.style.zIndex = overlay ? '2' : '';
    if (host.parentElement !== parent) video.after(host);
    host.hidden = false;
  }

  const resize = new ResizeObserver((entries) => {
    for (const { target } of entries) {
      const player = players.get(target);
      if (player) updatePlacement(target, player);
    }
  });

  function watch(video) {
    if (players.has(video)) return;
    const player = {};
    players.set(video, player);
    resize.observe(video);
  }

  function unwatch(video) {
    const player = players.get(video);
    if (!player) return;
    player.listeners?.abort();
    player.host?.remove();
    resize.unobserve(video);
    players.delete(video);
  }

  globalThis.__shomerAudio = { watch, unwatch };
})();
