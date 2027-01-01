(() => {
  'use strict';

  const KEY = 'app_meditation_sessions';
  const EVENT = 'app:meditation-updated';
  const PRESETS = [10, 15, 20];
  const MIN_MINUTES = 1;
  const MAX_MINUTES = 180;
  const RADIUS = 104;
  const LENGTH = 2 * Math.PI * RADIUS;
  const MESSAGES = [
    '¡Bien hecho! Tu mente también ha entrenado hoy.',
    'Sesión completada. Llévate esta calma contigo.',
    '¡Genial! Cada respiración cuenta.',
    'Un paso más en tu racha. Sigue así.'
  ];

  /* ---------- Fechas (siempre en hora local) ---------- */
  const pad = (n) => String(n).padStart(2, '0');
  const toKey = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const fromKey = (key) => {
    const [y, m, d] = key.split('-').map(Number);
    return new Date(y, m - 1, d, 12);
  };
  const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n, 12);
  const capitalize = (text) => text.charAt(0).toUpperCase() + text.slice(1);

  /* ---------- Almacenamiento ---------- */
  const isSession = (s) =>
    s && typeof s.id === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s.date) &&
    Number.isFinite(s.minutes) && s.minutes > 0;

  function loadSessions() {
    let raw = null;
    try {
      raw = localStorage.getItem(KEY);
      if (!raw) return [];
      const data = JSON.parse(raw);
      if (Array.isArray(data)) return data.filter(isSession);
    } catch (error) {
      console.warn('Meditación: no se pudieron leer las sesiones.', error);
    }
    // Datos dañados: se guarda una copia antes de que puedan sobrescribirse
    try {
      if (raw) localStorage.setItem(`${KEY}_backup`, raw);
    } catch (error) { /* sin espacio o almacenamiento bloqueado */ }
    return [];
  }

  function saveSessions(sessions) {
    try {
      localStorage.setItem(KEY, JSON.stringify(sessions));
    } catch (error) {
      console.warn('Meditación: no se pudo guardar.', error);
      return false;
    }
    window.dispatchEvent(new CustomEvent(EVENT));
    return true;
  }

  function addSession(minutes, date, completedAt) {
    const session = {
      id: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
      date,
      minutes,
      completedAt: completedAt.toISOString()
    };
    return saveSessions([...loadSessions(), session]);
  }

  const deleteSession = (id) => saveSessions(loadSessions().filter((s) => s.id !== id));

  function parseMinutes(value) {
    const n = Number(value);
    return Number.isInteger(n) && n >= MIN_MINUTES && n <= MAX_MINUTES ? n : null;
  }

  function init() {
    const container = document.getElementById('tab-meditacion');
    if (!container) return;

    container.innerHTML = `
      <div class="med-root">
        <header class="med-header">
          <h2 class="med-title">Meditación</h2>
          <p class="med-subtitle">Respira, suelta y concéntrate.</p>
        </header>

        <div class="med-card med-timer-card">
          <div class="med-presets" role="group" aria-label="Duración">
            ${PRESETS.map((m) => `<button type="button" class="med-pill" data-med-minutes="${m}">${m} min</button>`).join('')}
            <label class="med-custom">
              <input class="med-input med-custom-input" type="number" inputmode="numeric"
                min="${MIN_MINUTES}" max="${MAX_MINUTES}" step="1" placeholder="Otro" aria-label="Minutos personalizados">
              <span>min</span>
            </label>
          </div>

          <div class="med-dial">
            <svg class="med-svg" viewBox="0 0 240 240" aria-hidden="true">
              <defs>
                <linearGradient id="med-gradient" x1="0" y1="0" x2="1" y2="1">
                  <stop offset="0" class="med-stop-mint"/>
                  <stop offset="1" class="med-stop-lavender"/>
                </linearGradient>
              </defs>
              <circle class="med-track" cx="120" cy="120" r="${RADIUS}"/>
              <circle class="med-ring" cx="120" cy="120" r="${RADIUS}" stroke="url(#med-gradient)"
                stroke-dasharray="${LENGTH}" stroke-dashoffset="0" transform="rotate(-90 120 120)"/>
            </svg>
            <div class="med-readout">
              <span class="med-time" role="timer"></span>
              <span class="med-status"></span>
            </div>
          </div>

          <div class="med-actions">
            <button type="button" class="med-btn med-btn-primary med-start">Iniciar</button>
            <button type="button" class="med-btn med-reset">Reiniciar</button>
          </div>
          <p class="med-message" aria-live="polite"></p>
        </div>

        <div class="med-stats">
          <div class="med-stat"><strong class="med-stat-value med-streak">0</strong><span class="med-stat-label">Racha actual</span></div>
          <div class="med-stat"><strong class="med-stat-value med-week">0</strong><span class="med-stat-label">Min. últimos 7 días</span></div>
          <div class="med-stat"><strong class="med-stat-value med-total">0</strong><span class="med-stat-label">Días totales</span></div>
        </div>

        <div class="med-card">
          <div class="med-cal-header">
            <button type="button" class="med-nav med-prev" aria-label="Mes anterior">‹</button>
            <h3 class="med-month" aria-live="polite"></h3>
            <button type="button" class="med-nav med-next" aria-label="Mes siguiente">›</button>
          </div>
          <div class="med-weekdays" aria-hidden="true">
            ${['L', 'M', 'X', 'J', 'V', 'S', 'D'].map((d) => `<span>${d}</span>`).join('')}
          </div>
          <div class="med-grid"></div>
        </div>

        <div class="med-card med-day-panel">
          <h3 class="med-day-title"></h3>
          <ul class="med-list"></ul>
          <form class="med-form" novalidate>
            <input class="med-input med-form-input" type="number" inputmode="numeric"
              min="${MIN_MINUTES}" max="${MAX_MINUTES}" step="1" placeholder="Minutos" aria-label="Minutos meditados">
            <button type="submit" class="med-btn med-btn-primary">Añadir sesión</button>
          </form>
          <p class="med-feedback" aria-live="polite"></p>
        </div>
      </div>`;

    const $ = (selector) => container.querySelector(selector);
    const ui = {
      presets: container.querySelectorAll('[data-med-minutes]'),
      custom: $('.med-custom'),
      customInput: $('.med-custom-input'),
      ring: $('.med-ring'),
      time: $('.med-time'),
      status: $('.med-status'),
      start: $('.med-start'),
      reset: $('.med-reset'),
      message: $('.med-message'),
      streak: $('.med-streak'),
      week: $('.med-week'),
      total: $('.med-total'),
      month: $('.med-month'),
      grid: $('.med-grid'),
      dayTitle: $('.med-day-title'),
      list: $('.med-list'),
      form: $('.med-form'),
      formInput: $('.med-form-input'),
      feedback: $('.med-feedback')
    };

    /* ---------- Estado ---------- */
    const today = new Date();
    let selected = toKey(today);
    let view = new Date(today.getFullYear(), today.getMonth(), 1);
    let renderedToday = selected;

    const timer = {
      status: 'idle', // idle | running | paused | done
      minutes: PRESETS[0],
      remaining: PRESETS[0] * 60000,
      endAt: 0,
      interval: null,
      frame: null
    };

    /* ---------- Sonido, vibración y pantalla ---------- */
    let audio = null;
    let wakeLock = null;

    // Debe llamarse desde un toque del usuario (requisito de los móviles)
    function unlockAudio() {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (!Ctx) return;
      try {
        if (!audio || audio.state === 'closed') audio = new Ctx();
        if (audio.state !== 'running') audio.resume().catch(() => {});
        const source = audio.createBufferSource();
        source.buffer = audio.createBuffer(1, 1, 22050);
        source.connect(audio.destination);
        source.start(0);
      } catch (error) {
        console.warn('Meditación: audio no disponible.', error);
      }
    }

    function ringBell() {
      if (!audio) return;
      const play = () => {
        const now = audio.currentTime + 0.05;
        [0, 1.2, 2.4].forEach((delay) => {
          [[528, 0.22], [1056, 0.08], [1584, 0.035]].forEach(([frequency, volume]) => {
            const osc = audio.createOscillator();
            const gain = audio.createGain();
            osc.type = 'sine';
            osc.frequency.value = frequency;
            gain.gain.setValueAtTime(0.0001, now + delay);
            gain.gain.exponentialRampToValueAtTime(volume, now + delay + 0.02);
            gain.gain.exponentialRampToValueAtTime(0.0001, now + delay + 2.2);
            osc.connect(gain).connect(audio.destination);
            osc.start(now + delay);
            osc.stop(now + delay + 2.3);
          });
        });
      };
      if (audio.state === 'running') play();
      else audio.resume().then(play).catch(() => {});
    }

    function vibrate() {
      try {
        navigator.vibrate?.([200, 100, 200]);
      } catch (error) { /* no permitido en este dispositivo */ }
    }

    // Evita que la pantalla se apague durante la sesión, si el navegador lo permite
    async function keepAwake() {
      try {
        const lock = await navigator.wakeLock?.request('screen');
        if (!lock) return;
        if (timer.status === 'running') wakeLock = lock;
        else lock.release();
      } catch (error) { /* opcional */ }
    }

    function releaseAwake() {
      wakeLock?.release().catch(() => {});
      wakeLock = null;
    }

    /* ---------- Temporizador ---------- */
    const timeLeft = () =>
      timer.status === 'running' ? Math.max(0, timer.endAt - Date.now()) : timer.remaining;

    function paintTimer() {
      const left = timeLeft();
      const seconds = Math.ceil(left / 1000);
      const text = `${pad(Math.floor(seconds / 60))}:${pad(seconds % 60)}`;
      if (ui.time.textContent !== text) ui.time.textContent = text;
      const fraction = timer.status === 'done' ? 1 : left / (timer.minutes * 60000);
      ui.ring.style.strokeDashoffset = String(LENGTH * (1 - fraction));
    }

    function paintControls() {
      const { status } = timer;
      const locked = status === 'running' || status === 'paused';
      ui.start.textContent = status === 'running' ? 'Pausar' : status === 'paused' ? 'Continuar' : 'Iniciar';
      ui.status.textContent = {
        idle: 'Preparado', running: 'Respira…', paused: 'En pausa', done: '¡Completado!'
      }[status];
      ui.presets.forEach((button) => {
        const active = Number(button.dataset.medMinutes) === timer.minutes && !ui.customInput.value;
        button.classList.toggle('med-is-active', active);
        button.setAttribute('aria-pressed', String(active));
        button.disabled = locked;
      });
      ui.custom.classList.toggle('med-is-active', Boolean(ui.customInput.value));
      ui.customInput.disabled = locked;
      paintTimer();
    }

    function stopLoops() {
      clearInterval(timer.interval);
      cancelAnimationFrame(timer.frame);
    }

    function tick() {
      if (timer.status !== 'running') return;
      if (timeLeft() <= 0) finish();
      else paintTimer();
    }

    // rAF mueve el aro con suavidad; el intervalo asegura el final en segundo plano
    function animate() {
      tick();
      if (timer.status === 'running') timer.frame = requestAnimationFrame(animate);
    }

    function start() {
      if (ui.customInput.value && !parseMinutes(ui.customInput.value)) {
        ui.message.textContent = `Escribe un número entero entre ${MIN_MINUTES} y ${MAX_MINUTES}.`;
        return;
      }
      unlockAudio();
      if (timer.status === 'done') timer.remaining = timer.minutes * 60000;
      timer.status = 'running';
      timer.endAt = Date.now() + timer.remaining;
      ui.message.textContent = '';
      stopLoops();
      timer.interval = setInterval(tick, 250);
      paintControls();
      animate();
      keepAwake();
    }

    function pause() {
      timer.remaining = timeLeft();
      if (timer.remaining <= 0) {
        finish();
        return;
      }
      timer.status = 'paused';
      stopLoops();
      releaseAwake();
      paintControls();
    }

    function reset() {
      stopLoops();
      releaseAwake();
      timer.status = 'idle';
      timer.remaining = timer.minutes * 60000;
      ui.message.textContent = '';
      paintControls();
    }

    function finish() {
      if (timer.status !== 'running') return;
      // Hora real de finalización, aunque el móvil despierte más tarde
      const endedAt = new Date(timer.endAt);
      timer.status = 'done';
      timer.remaining = 0;
      stopLoops();
      releaseAwake();
      ringBell();
      vibrate();

      const date = toKey(endedAt);
      selected = date;
      view = new Date(endedAt.getFullYear(), endedAt.getMonth(), 1);
      const saved = addSession(timer.minutes, date, endedAt);
      ui.message.textContent = saved
        ? MESSAGES[Math.floor(Math.random() * MESSAGES.length)]
        : 'Sesión completada, pero no se ha podido guardar en este navegador.';
      paintControls();
      render();
    }

    function setDuration(minutes) {
      timer.minutes = minutes;
      reset();
    }

    /* ---------- Resumen, calendario y detalle del día ---------- */
    function renderStats(sessions) {
      const days = new Set(sessions.map((s) => s.date));
      const now = new Date();

      let cursor = days.has(toKey(now)) ? now : addDays(now, -1);
      let streak = 0;
      while (days.has(toKey(cursor))) {
        streak += 1;
        cursor = addDays(cursor, -1);
      }

      const from = toKey(addDays(now, -6));
      const to = toKey(now);
      ui.streak.textContent = streak;
      ui.week.textContent = sessions
        .filter((s) => s.date >= from && s.date <= to)
        .reduce((sum, s) => sum + s.minutes, 0);
      ui.total.textContent = days.size;
    }

    function renderCalendar(sessions) {
      const year = view.getFullYear();
      const month = view.getMonth();
      const days = new Set(sessions.map((s) => s.date));
      const todayKey = toKey(new Date());
      const offset = (new Date(year, month, 1).getDay() + 6) % 7; // lunes = 0
      const length = new Date(year, month + 1, 0).getDate();

      ui.month.textContent = capitalize(
        view.toLocaleDateString('es-ES', { month: 'long', year: 'numeric' })
      );
      ui.grid.innerHTML = '<span></span>'.repeat(offset);

      for (let day = 1; day <= length; day += 1) {
        const date = new Date(year, month, day, 12);
        const key = toKey(date);
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'med-day';
        button.dataset.medDate = key;
        button.textContent = day;
        button.classList.toggle('med-is-done', days.has(key));
        button.classList.toggle('med-is-today', key === todayKey);
        button.classList.toggle('med-is-selected', key === selected);
        button.classList.toggle('med-is-future', key > todayKey);
        button.setAttribute('aria-pressed', String(key === selected));
        button.setAttribute('aria-label',
          date.toLocaleDateString('es-ES', { day: 'numeric', month: 'long' }) +
          (days.has(key) ? ', con meditación' : ''));
        ui.grid.appendChild(button);
      }
    }

    function renderDay(sessions) {
      const daySessions = sessions
        .filter((s) => s.date === selected)
        .sort((a, b) => String(a.completedAt).localeCompare(String(b.completedAt)));
      const isFuture = selected > toKey(new Date());

      ui.dayTitle.textContent = capitalize(
        fromKey(selected).toLocaleDateString('es-ES', { weekday: 'long', day: 'numeric', month: 'long' })
      );
      ui.list.innerHTML = '';

      if (!daySessions.length) {
        const empty = document.createElement('li');
        empty.className = 'med-empty';
        empty.textContent = isFuture ? 'Este día aún no ha llegado.' : 'Sin sesiones este día.';
        ui.list.appendChild(empty);
      }

      daySessions.forEach((session, index) => {
        const item = document.createElement('li');
        item.className = 'med-item';

        const label = document.createElement('span');
        label.textContent = `Sesión ${index + 1} · ${session.minutes} min`;

        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'med-delete';
        button.dataset.medId = session.id;
        button.textContent = 'Borrar';
        button.setAttribute('aria-label', `Borrar sesión ${index + 1}`);

        item.append(label, button);
        ui.list.appendChild(item);
      });

      ui.form.hidden = isFuture;
    }

    function render() {
      const sessions = loadSessions();
      renderedToday = toKey(new Date());
      renderStats(sessions);
      renderCalendar(sessions);
      renderDay(sessions);
    }

    function changeMonth(step) {
      view = new Date(view.getFullYear(), view.getMonth() + step, 1);
      renderCalendar(loadSessions());
    }

    /* ---------- Eventos ---------- */
    ui.presets.forEach((button) => {
      button.addEventListener('click', () => {
        ui.customInput.value = '';
        setDuration(Number(button.dataset.medMinutes));
      });
    });

    ui.customInput.addEventListener('input', () => {
      const minutes = parseMinutes(ui.customInput.value);
      if (minutes) {
        setDuration(minutes);
        return;
      }
      paintControls();
      ui.message.textContent = ui.customInput.value
        ? `Escribe un número entero entre ${MIN_MINUTES} y ${MAX_MINUTES}.`
        : '';
    });

    ui.start.addEventListener('click', () => (timer.status === 'running' ? pause() : start()));
    ui.reset.addEventListener('click', reset);
    $('.med-prev').addEventListener('click', () => changeMonth(-1));
    $('.med-next').addEventListener('click', () => changeMonth(1));

    ui.grid.addEventListener('click', (event) => {
      const day = event.target.closest('[data-med-date]');
      if (!day) return;
      selected = day.dataset.medDate;
      ui.feedback.textContent = '';
      render();
      ui.grid.querySelector(`[data-med-date="${selected}"]`)?.focus({ preventScroll: true });
    });

    ui.list.addEventListener('click', (event) => {
      const button = event.target.closest('[data-med-id]');
      if (!button || !window.confirm('¿Borrar esta sesión?')) return;
      ui.feedback.textContent = deleteSession(button.dataset.medId)
        ? 'Sesión borrada.'
        : 'No se ha podido borrar.';
      render();
    });

    ui.form.addEventListener('submit', (event) => {
      event.preventDefault();
      if (selected > toKey(new Date())) return;
      const minutes = parseMinutes(ui.formInput.value);
      if (!minutes) {
        ui.feedback.textContent = `Escribe un número entero entre ${MIN_MINUTES} y ${MAX_MINUTES}.`;
        return;
      }
      // Para días pasados no se conoce la hora: se usa el mediodía local
      const completedAt = selected === toKey(new Date()) ? new Date() : fromKey(selected);
      const saved = addSession(minutes, selected, completedAt);
      ui.feedback.textContent = saved ? 'Sesión añadida.' : 'No se ha podido guardar.';
      if (saved) ui.formInput.value = '';
      render();
    });

    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState !== 'visible') return;
      if (timer.status === 'running') {
        tick();
        if (timer.status === 'running') keepAwake();
      }
      if (renderedToday !== toKey(new Date())) render();
    });

    // Cambios hechos desde otra pestaña del navegador
    window.addEventListener('storage', (event) => {
      if (event.key === KEY || event.key === null) {
        render();
        window.dispatchEvent(new CustomEvent(EVENT));
      }
    });

    paintControls();
    render();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init, { once: true });
  } else {
    init();
  }
})();
