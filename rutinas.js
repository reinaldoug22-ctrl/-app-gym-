/* Módulo de Rutinas: series independientes, descansos opcionales y modo guiado con lista desplegable */
(function () {
  'use strict';

  var KEY_ROUTINES = 'app_routines';
  var KEY_WORKOUTS = 'app_workouts';
  var REST_PRESETS = [0, 60, 90, 120, 180];
  var TIMER_RADIUS = 84;
  var TIMER_CIRC = 2 * Math.PI * TIMER_RADIUS;

  var REST_PHRASES = [
    'Respira hondo, que True Adam no se construyó en un día.',
    'El Mossad está comprobando si bajas hasta abajo.',
    'Hidrátate y no mires el móvil media hora.',
    'Descansa ahora, tira como un Chad en la siguiente.',
    'Si hoy no subes peso, que al menos no baje la técnica.',
    'Afloja los hombros y prepara la próxima serie. 🗿',
    'Ni una repetición fantasma: el hierro no miente.',
    '¿Cansado? Es el precio de salir del modo LTN.',
    'Tiempo justo para un trago de agua y otra ronda.',
    'Controla la respiración. La siguiente va más limpia.',
    'Cada serie hecha cuenta para el recap del año. 💎',
    'No tengas prisa: el descanso también construye fuerza.',
    'Ajusta el agarre y entra con cabeza a la siguiente.',
    'Constancia > motivación. Siguiente serie y a sumar.'
  ];

  var TRANSITION_PHRASES = [
    'Ejercicio tachado. A por el siguiente sin perder ritmo.',
    '¡Bien sacado! Prepara la siguiente máquina o barra.',
    'Uno menos. El Mossad toma nota positiva hoy.',
    'Cambio de ejercicio: recupera el pulso y sigue firme.',
    'Buen bloque completado. Ahora toca rematar el siguiente.',
    'Descansa un momento y visualiza el próximo levantamiento.'
  ];

  var root = null;
  var modalEl = null;
  var modalKeyHandler = null;
  var toastTimer = null;
  var restInterval = null;
  var elapsedInterval = null;
  var audioCtx = null;
  var lastPhrase = '';

  var state = {
    view: 'routines',      // routines | history | form | train | guided
    form: null,
    train: null,
    guided: null,
    confirmDelete: null,
    confirmExit: false,
    soundEnabled: true
  };

  /* ---------- Utilidades ---------- */
  function uid() {
    return Date.now().toString(36) + Math.random().toString(36).slice(2, 9);
  }

  function pad(n) { return String(n).padStart(2, '0'); }

  // Fecha LOCAL del dispositivo (YYYY-MM-DD)
  function localDate(d) {
    d = d || new Date();
    return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
  }

  function formatDate(str) {
    var p = String(str).split('-').map(Number);
    var date = new Date(p[0], p[1] - 1, p[2]);
    if (isNaN(date.getTime())) return String(str);
    var today = new Date();
    var yesterday = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 1);
    if (str === localDate(today)) return 'Hoy';
    if (str === localDate(yesterday)) return 'Ayer';
    return date.toLocaleDateString('es-ES', {
      weekday: 'short', day: 'numeric', month: 'short', year: 'numeric'
    });
  }

  function fmt(n) {
    return Number(n || 0).toLocaleString('es-ES', { maximumFractionDigits: 2 });
  }

  function inputValue(n) {
    return String(n).replace('.', ',');
  }

  function parseNum(value) {
    var n = parseFloat(String(value).trim().replace(',', '.'));
    return isFinite(n) ? n : NaN;
  }

  function clean(field, value) {
    var n = parseNum(value);
    if (field === 'weight') {
      return isNaN(n) ? 0 : Math.round(Math.max(0, n) * 100) / 100;
    }
    if (field === 'rest') {
      return isNaN(n) ? 0 : Math.min(900, Math.max(0, Math.round(n)));
    }
    return isNaN(n) ? 1 : Math.max(1, Math.round(n));
  }

  function plural(n, one, many) { return n + ' ' + (n === 1 ? one : many); }

  function formatClock(sec) {
    var s = Math.max(0, Math.ceil(sec || 0));
    return pad(Math.floor(s / 60)) + ':' + pad(s % 60);
  }

  function formatRestLabel(sec) {
    sec = clean('rest', sec);
    if (!sec) return 'Sin';
    if (sec % 60 === 0) return (sec / 60) + 'm';
    if (sec < 60) return sec + 's';
    return Math.floor(sec / 60) + ':' + pad(sec % 60);
  }

  function pickPhrase(list) {
    if (!list.length) return '';
    if (list.length === 1) return list[0];
    var choice = list[Math.floor(Math.random() * list.length)];
    if (choice === lastPhrase) {
      choice = list[(list.indexOf(choice) + 1) % list.length];
    }
    lastPhrase = choice;
    return choice;
  }

  /* ---------- Compatibilidad series (setList + campos planos) ---------- */
  function normalizeSets(ex) {
    if (ex && Array.isArray(ex.setList) && ex.setList.length) {
      return ex.setList.map(function (s) {
        return {
          weight: clean('weight', s ? s.weight : 0),
          reps: clean('reps', s ? s.reps : 1)
        };
      });
    }
    var count = clean('sets', ex ? ex.sets : 3);
    var w = clean('weight', ex ? ex.weight : 0);
    var r = clean('reps', ex ? ex.reps : 10);
    var arr = [];
    for (var i = 0; i < count; i++) arr.push({ weight: w, reps: r });
    return arr;
  }

  function computeStats(setList) {
    var sets = setList.length;
    if (!sets) {
      return { sets: 0, totalReps: 0, realVolume: 0, maxWeight: 0, compatWeight: 0, compatReps: 1 };
    }
    var totalReps = 0;
    var realVolume = 0;
    var maxWeight = 0;
    for (var i = 0; i < sets; i++) {
      var w = clean('weight', setList[i].weight);
      var r = clean('reps', setList[i].reps);
      totalReps += r;
      realVolume += w * r;
      if (w > maxWeight) maxWeight = w;
    }
    // Mantiene compatibilidad con estadisticas.js y social.js
    var compatReps = maxWeight > 0
      ? Math.max(1, Math.round(realVolume / (maxWeight * sets)))
      : Math.max(1, Math.round(totalReps / sets));
    return {
      sets: sets,
      totalReps: totalReps,
      realVolume: Math.round(realVolume * 100) / 100,
      maxWeight: maxWeight,
      compatWeight: maxWeight,
      compatReps: compatReps
    };
  }

  function areSetsUniform(setList) {
    if (!setList.length) return true;
    var w0 = clean('weight', setList[0].weight);
    var r0 = clean('reps', setList[0].reps);
    for (var i = 1; i < setList.length; i++) {
      if (clean('weight', setList[i].weight) !== w0 || clean('reps', setList[i].reps) !== r0) {
        return false;
      }
    }
    return true;
  }

  function summary(ex) {
    var list = normalizeSets(ex);
    if (!list.length) return '0 kg';
    if (areSetsUniform(list)) {
      return fmt(list[0].weight) + ' kg × ' + list[0].reps + ' × ' + list.length;
    }
    return list.map(function (s) {
      return fmt(s.weight) + '×' + s.reps;
    }).join(' · ') + ' kg';
  }

  function exerciseVolume(ex) {
    return computeStats(normalizeSets(ex)).realVolume;
  }

  function workoutVolume(w) {
    return (w.exercises || []).reduce(function (total, ex) {
      return total + exerciseVolume(ex);
    }, 0);
  }

  function isProgressUp(setList, previous) {
    if (!previous || !setList.length) return false;
    var cur = computeStats(setList);
    var prev = computeStats(normalizeSets(previous));
    if (cur.maxWeight > prev.maxWeight) return true;
    if (cur.realVolume > prev.realVolume) return true;
    if (cur.maxWeight === 0 && prev.maxWeight === 0 && cur.totalReps > prev.totalReps) return true;
    return false;
  }

  function getRestFor(container, ex, kind) {
    if (kind === 'set') {
      if (typeof ex.restBetweenSets === 'number') return clean('rest', ex.restBetweenSets);
      return clean('rest', container.restBetweenSets);
    }
    if (typeof ex.restAfterExercise === 'number') return clean('rest', ex.restAfterExercise);
    return clean('rest', container.restBetweenExercises);
  }

  function restSummary(routine) {
    var s = clean('rest', routine.restBetweenSets);
    var e = clean('rest', routine.restBetweenExercises);
    if (!s && !e) return '';
    var parts = [];
    if (s) parts.push(formatRestLabel(s) + ' entre series');
    if (e) parts.push(formatRestLabel(e) + ' entre ejercicios');
    return parts.join(' · ');
  }

  function getExerciseState(ex) {
    if (ex.status === 'skipped') return 'skipped';
    var totalCount = ex.setList.length;
    var doneCount = ex.setList.filter(function (s) { return s.done; }).length;
    if (totalCount > 0 && doneCount === totalCount) return 'done';
    if (ex.status === 'done' && doneCount > 0) return 'done';
    if (doneCount > 0) return 'partial';
    return 'pending';
  }

  function serializeWorkoutExercise(ex, setsOverride) {
    var list = (setsOverride || normalizeSets(ex)).map(function (s) {
      return {
        weight: clean('weight', s.weight),
        reps: clean('reps', s.reps)
      };
    });
    var st = computeStats(list);
    return {
      exerciseId: ex.exerciseId || ex.id || uid(),
      name: String(ex.name || '').trim(),
      weight: st.compatWeight,
      reps: st.compatReps,
      sets: st.sets,
      setList: list
    };
  }

  function serializeRoutineExercise(ex) {
    var list = normalizeSets(ex);
    var st = computeStats(list);
    return {
      id: ex.id || uid(),
      name: String(ex.name || '').trim(),
      weight: st.compatWeight,
      reps: st.compatReps,
      sets: st.sets,
      setList: list,
      restBetweenSets: typeof ex.restBetweenSets === 'number' ? clean('rest', ex.restBetweenSets) : null,
      restAfterExercise: typeof ex.restAfterExercise === 'number' ? clean('rest', ex.restAfterExercise) : null
    };
  }

  function blankSet(ref) {
    return {
      weight: ref ? clean('weight', ref.weight) : 0,
      reps: ref ? clean('reps', ref.reps) : 10
    };
  }

  function blankExercise() {
    var setList = [blankSet(), blankSet(), blankSet()];
    return {
      id: uid(),
      name: '',
      weight: 0,
      reps: 10,
      sets: 3,
      setList: setList,
      restBetweenSets: null,
      restAfterExercise: null
    };
  }

  /* ---------- Audio y vibración ---------- */
  function unlockAudio() {
    try {
      var Ctx = window.AudioContext || window.webkitAudioContext;
      if (!Ctx) return;
      if (!audioCtx) audioCtx = new Ctx();
      if (audioCtx.state === 'suspended') audioCtx.resume().catch(function () {});
    } catch (e) {}
  }

  function playBeep() {
    if (!state.soundEnabled) return;
    try {
      unlockAudio();
      if (!audioCtx) return;
      var now = audioCtx.currentTime;
      [660, 880].forEach(function (freq, idx) {
        var osc = audioCtx.createOscillator();
        var gain = audioCtx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(freq, now + idx * 0.16);
        gain.gain.setValueAtTime(0.001, now + idx * 0.16);
        gain.gain.exponentialRampToValueAtTime(0.18, now + idx * 0.16 + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.001, now + idx * 0.16 + 0.14);
        osc.connect(gain);
        gain.connect(audioCtx.destination);
        osc.start(now + idx * 0.16);
        osc.stop(now + idx * 0.16 + 0.15);
      });
    } catch (e) {}
  }

  function vibrate(pattern) {
    try {
      if (navigator.vibrate) navigator.vibrate(pattern);
    } catch (e) {}
  }

  /* ---------- DOM seguro (sin innerHTML) ---------- */
  function h(tag, attrs) {
    var el = document.createElement(tag);
    Object.keys(attrs || {}).forEach(function (key) {
      var val = attrs[key];
      if (val === null || val === undefined || val === false) return;
      if (key === 'class') el.className = val;
      else if (key === 'text') el.textContent = val;
      else if (key.indexOf('on') === 0) el.addEventListener(key.slice(2), val);
      else if (key === 'value') el.value = val;
      else if (key === 'checked') el.checked = true;
      else el.setAttribute(key, val === true ? '' : val);
    });
    for (var i = 2; i < arguments.length; i++) {
      [].concat(arguments[i]).forEach(function (child) {
        if (child === null || child === undefined || child === false) return;
        el.appendChild(typeof child === 'string' ? document.createTextNode(child) : child);
      });
    }
    return el;
  }

  function svgEl(tag, attrs, children) {
    var el = document.createElementNS('http://www.w3.org/2000/svg', tag);
    Object.keys(attrs || {}).forEach(function (k) {
      if (attrs[k] !== null && attrs[k] !== undefined) el.setAttribute(k, String(attrs[k]));
    });
    (children || []).forEach(function (c) { if (c) el.appendChild(c); });
    return el;
  }

  function listIconSvg() {
    return svgEl('svg', { class: 'rut-ex-dd-icon', viewBox: '0 0 24 24', fill: 'none', 'aria-hidden': 'true' }, [
      svgEl('path', { d: 'M4 7h16M4 12h16M4 17h10', stroke: 'currentColor', 'stroke-width': 2.2, 'stroke-linecap': 'round' })
    ]);
  }

  function chevronSvg(open) {
    return svgEl('svg', {
      class: 'rut-ex-dd-chevron' + (open ? ' rut-ex-dd-chevron-open' : ''),
      viewBox: '0 0 24 24',
      fill: 'none',
      'aria-hidden': 'true'
    }, [
      svgEl('path', { d: 'M6 9l6 6 6-6', stroke: 'currentColor', 'stroke-width': 2.4, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' })
    ]);
  }

  function button(label, className, onClick, extra) {
    var attrs = { type: 'button', class: 'rut-btn ' + (className || ''), text: label, onclick: onClick };
    Object.keys(extra || {}).forEach(function (k) { attrs[k] = extra[k]; });
    return h('button', attrs);
  }

  /* ---------- Almacenamiento ---------- */
  function readRaw(key) {
    try {
      var raw = localStorage.getItem(key);
      if (raw === null) return [];
      var data = JSON.parse(raw);
      return Array.isArray(data) ? data : null;
    } catch (e) {
      return null;
    }
  }

  function read(key) {
    return (readRaw(key) || []).filter(function (item) {
      return item && typeof item === 'object' && Array.isArray(item.exercises);
    });
  }

  function write(key, data) {
    if (readRaw(key) === null) {
      toast('Los datos guardados están dañados. No se ha sobrescrito nada.', true);
      return false;
    }
    try {
      localStorage.setItem(key, JSON.stringify(data));
    } catch (e) {
      toast('No se pudo guardar. Revisa el espacio del navegador.', true);
      return false;
    }
    window.dispatchEvent(new CustomEvent('app:workouts-updated'));
    return true;
  }

  function newestFirst(a, b) {
    return String(b.date).localeCompare(String(a.date)) ||
      String(b.performedAt).localeCompare(String(a.performedAt));
  }

  function sessionsOf(routineId) {
    return read(KEY_WORKOUTS)
      .filter(function (w) { return w.routineId === routineId; })
      .sort(newestFirst);
  }

  function findRoutine(id) {
    return read(KEY_ROUTINES).filter(function (r) { return r.id === id; })[0];
  }

  function findPreviousExercise(sessions, exerciseId) {
    for (var i = 0; i < sessions.length; i++) {
      var found = sessions[i].exercises.filter(function (e) {
        return e.exerciseId === exerciseId;
      })[0];
      if (found) return found;
    }
    return null;
  }

  /* ---------- Temporizadores ---------- */
  function stopRestTimer() {
    if (restInterval) {
      clearInterval(restInterval);
      restInterval = null;
    }
  }

  function stopElapsedTimer() {
    if (elapsedInterval) {
      clearInterval(elapsedInterval);
      elapsedInterval = null;
    }
  }

  function stopAllTimers() {
    stopRestTimer();
    stopElapsedTimer();
  }

  function startElapsedTimer() {
    stopElapsedTimer();
    elapsedInterval = setInterval(function () {
      if (state.view !== 'guided' || !state.guided) {
        stopElapsedTimer();
        return;
      }
      var el = document.getElementById('rut-elapsed-clock');
      if (el) el.textContent = formatClock((Date.now() - state.guided.startedAt) / 1000);
    }, 1000);
  }

  function updateRestDom() {
    var g = state.guided;
    if (!g || !g.rest) return;
    var r = g.rest;
    var remainingMs = r.paused ? r.remainingMs : Math.max(0, r.endTime - Date.now());
    var totalMs = Math.max(1000, r.totalSeconds * 1000);
    var ratio = Math.max(0, Math.min(1, remainingMs / totalMs));

    var clockEl = document.getElementById('rut-timer-clock');
    if (clockEl) clockEl.textContent = formatClock(remainingMs / 1000);

    var ringEl = document.getElementById('rut-timer-ring');
    if (ringEl) ringEl.setAttribute('stroke-dashoffset', String(TIMER_CIRC * (1 - ratio)));
  }

  function syncRestTimer() {
    var g = state.guided;
    if (state.view !== 'guided' || !g || (g.phase !== 'rest' && g.phase !== 'transition')) return;
    var r = g.rest;
    if (!r || r.paused || !r.endTime) return;
    var left = r.endTime - Date.now();
    if (left <= 0) {
      onRestFinished();
    } else {
      updateRestDom();
    }
  }

  function startRestCountdown(seconds) {
    var g = state.guided;
    if (!g || !g.rest) return;
    stopRestTimer();
    g.rest.totalSeconds = seconds;
    g.rest.remainingMs = seconds * 1000;
    g.rest.endTime = Date.now() + seconds * 1000;
    g.rest.paused = false;
    restInterval = setInterval(syncRestTimer, 200);
  }

  function adjustRest(deltaSec) {
    var g = state.guided;
    if (!g || !g.rest) return;
    var r = g.rest;
    var leftMs = r.paused ? r.remainingMs : Math.max(0, r.endTime - Date.now());
    var nextMs = leftMs + deltaSec * 1000;
    if (nextMs <= 0) {
      onRestFinished();
      return;
    }
    var maxMs = 900 * 1000;
    if (nextMs > maxMs) nextMs = maxMs;
    r.remainingMs = nextMs;
    if (nextMs > r.totalSeconds * 1000) r.totalSeconds = Math.ceil(nextMs / 1000);
    if (!r.paused) r.endTime = Date.now() + nextMs;
    updateRestDom();
  }

  function toggleRestPause() {
    var g = state.guided;
    if (!g || !g.rest) return;
    var r = g.rest;
    if (r.paused) {
      r.paused = false;
      r.endTime = Date.now() + r.remainingMs;
      stopRestTimer();
      restInterval = setInterval(syncRestTimer, 200);
    } else {
      r.remainingMs = Math.max(0, r.endTime - Date.now());
      r.paused = true;
      stopRestTimer();
    }
    render();
  }

  function onRestFinished(skipped) {
    var g = state.guided;
    stopRestTimer();
    if (!g || !g.rest) return;
    var r = g.rest;

    if (!skipped) {
      playBeep();
      vibrate([120, 60, 120]);
    }

    if (r.kind === 'set') {
      g.phase = 'exercise';
      g.rest = null;
      g.listOpen = false;
      render();
      if (!skipped) toast('¡Tiempo! Siguiente serie');
      return;
    }

    var nextIdx = r.nextExerciseIndex;
    g.rest = null;
    g.listOpen = false;
    if (typeof nextIdx === 'number' && g.exercises[nextIdx]) {
      g.currentIndex = nextIdx;
      g.phase = 'exercise';
      render();
      if (root.offsetParent !== null) root.scrollIntoView({ block: 'start' });
      if (!skipped) toast('¡A por ' + (g.exercises[nextIdx].name || 'el siguiente') + '!');
    } else {
      g.phase = 'summary';
      render();
    }
  }

  /* ---------- Navegación y modales ---------- */
  function closeModePicker() {
    if (modalEl) {
      modalEl.remove();
      modalEl = null;
    }
    if (modalKeyHandler) {
      document.removeEventListener('keydown', modalKeyHandler);
      modalKeyHandler = null;
    }
  }

  function go(view) {
    closeModePicker();
    if (view !== 'guided') stopAllTimers();
    state.view = view;
    state.confirmDelete = null;
    state.confirmExit = false;
    render();
    if (root.offsetParent !== null) root.scrollIntoView({ block: 'start' });
  }

  function toast(message, isError) {
    var old = document.querySelector('.rut-toast');
    if (old) old.remove();
    clearTimeout(toastTimer);
    var el = h('div', {
      class: 'rut-toast' + (isError ? ' rut-toast-error' : ''),
      role: isError ? 'alert' : 'status',
      text: message
    });
    document.body.appendChild(el);
    toastTimer = setTimeout(function () { el.remove(); }, 2800);
  }

  function openModePicker(routineId) {
    var routine = findRoutine(routineId);
    if (!routine) return;
    closeModePicker();

    var restInfo = restSummary(routine);
    var meta = plural(routine.exercises.length, 'ejercicio', 'ejercicios') +
      (restInfo ? ' · ' + restInfo : ' · Sin descanso programado');

    function closeOnEsc(e) {
      if (e.key === 'Escape') closeModePicker();
    }
    modalKeyHandler = closeOnEsc;
    document.addEventListener('keydown', closeOnEsc);

    modalEl = h('div', {
      class: 'rut-modal-backdrop',
      onclick: function (e) { if (e.target === modalEl) closeModePicker(); }
    },
      h('div', { class: 'rut-modal', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Elegir modo de entrenamiento' },
        h('div', { class: 'rut-modal-head' },
          h('h3', { class: 'rut-card-title', text: routine.name }),
          h('p', { class: 'rut-muted', text: meta })),
        h('button', {
          type: 'button',
          class: 'rut-mode-btn rut-mode-primary',
          onclick: function () {
            unlockAudio();
            closeModePicker();
            openGuided(routineId);
          }
        },
          h('span', { class: 'rut-mode-title', text: '▶ Modo guiado (ejercicio a ejercicio)' }),
          h('span', { class: 'rut-mode-desc', text: 'Series interactivas, temporizador circular de descanso y lista desplegable para cambiar el orden.' })),
        h('button', {
          type: 'button',
          class: 'rut-mode-btn rut-mode-light',
          onclick: function () {
            closeModePicker();
            openTrain(routineId);
          }
        },
          h('span', { class: 'rut-mode-title', text: '⚡ Registro rápido' }),
          h('span', { class: 'rut-mode-desc', text: 'Rellena todas las series de una vez y guarda el entrenamiento al momento.' })),
        button('Cancelar', 'rut-btn-ghost rut-btn-block', closeModePicker)));

    document.body.appendChild(modalEl);
  }

  function render() {
    var content;
    if (state.view === 'form') content = renderForm();
    else if (state.view === 'train') content = renderTrain();
    else if (state.view === 'guided') content = renderGuided();
    else {
      content = h('div', {},
        h('h2', { class: 'rut-title', text: 'Rutinas' }),
        renderSwitch(),
        state.view === 'history' ? renderHistory() : renderRoutines()
      );
    }
    root.replaceChildren(content);
  }

  function renderSwitch() {
    function pill(view, label) {
      var active = state.view === view;
      return button(label, 'rut-pill' + (active ? ' rut-pill-active' : ''),
        function () { go(view); }, { 'aria-pressed': String(active) });
    }
    return h('div', { class: 'rut-switch' },
      pill('routines', 'Mis rutinas'),
      pill('history', 'Historial'));
  }

  function emptyState(icon, title, text, label, onClick) {
    return h('div', { class: 'rut-card rut-empty' },
      h('div', { class: 'rut-empty-icon', 'aria-hidden': 'true', text: icon }),
      h('h3', { class: 'rut-card-title', text: title }),
      h('p', { class: 'rut-muted', text: text }),
      button(label, 'rut-btn-primary rut-btn-block', onClick));
  }

  function confirmRow(question, onConfirm) {
    return h('div', { class: 'rut-confirm', role: 'group' },
      h('span', { class: 'rut-confirm-text', text: question }),
      h('div', { class: 'rut-actions' },
        button('Cancelar', 'rut-btn-ghost', function () {
          state.confirmDelete = null;
          render();
        }),
        button('Sí, borrar', 'rut-btn-danger', onConfirm)));
  }

  /* ---------- Mis rutinas ---------- */
  function renderRoutines() {
    var routines = read(KEY_ROUTINES);
    if (!routines.length) {
      return emptyState('🏋️', 'Aún no tienes rutinas',
        'Crea la primera y registrar tus entrenos será cuestión de segundos.',
        '+ Crear mi primera rutina', function () { openForm(); });
    }

    return h('div', { class: 'rut-list' },
      button('+ Nueva rutina', 'rut-btn-light rut-btn-block', function () { openForm(); }),
      routines.map(function (routine) {
        var last = sessionsOf(routine.id)[0];
        var rSum = restSummary(routine);
        return h('article', { class: 'rut-card' },
          h('h3', { class: 'rut-card-title', text: routine.name }),
          h('p', {
            class: 'rut-muted',
            text: plural(routine.exercises.length, 'ejercicio', 'ejercicios') + ' · ' +
              (last ? 'Última vez: ' + formatDate(last.date) : 'Sin estrenar')
          }),
          rSum ? h('p', { class: 'rut-rest-meta', text: '⏱ ' + rSum }) : null,
          button('Entrenar', 'rut-btn-primary rut-btn-block rut-btn-big',
            function () { openModePicker(routine.id); }),
          state.confirmDelete === routine.id
            ? confirmRow('¿Borrar esta rutina? El historial se conserva.',
              function () { deleteRoutine(routine.id); })
            : h('div', { class: 'rut-actions' },
              button('Editar', 'rut-btn-ghost', function () { openForm(routine.id); }),
              button('Duplicar', 'rut-btn-ghost', function () { duplicateRoutine(routine.id); }),
              button('Borrar', 'rut-btn-ghost rut-text-danger', function () {
                state.confirmDelete = routine.id;
                render();
              })));
      }));
  }

  function duplicateRoutine(id) {
    var routines = read(KEY_ROUTINES);
    var index = routines.findIndex(function (r) { return r.id === id; });
    if (index < 0) return;
    var copy = JSON.parse(JSON.stringify(routines[index]));
    copy.id = uid();
    copy.name = copy.name + ' (copia)';
    copy.exercises.forEach(function (ex) { ex.id = uid(); });
    routines.splice(index + 1, 0, copy);
    if (write(KEY_ROUTINES, routines)) {
      state.confirmDelete = null;
      render();
      toast('Rutina duplicada');
    }
  }

  function deleteRoutine(id) {
    var routines = read(KEY_ROUTINES).filter(function (r) { return r.id !== id; });
    if (write(KEY_ROUTINES, routines)) {
      state.confirmDelete = null;
      render();
      toast('Rutina borrada');
    }
  }

  /* ---------- Controles compartidos ---------- */
  function nameInput(target, placeholder, label, onChange) {
    return h('input', {
      class: 'rut-input',
      type: 'text',
      maxlength: '60',
      placeholder: placeholder,
      'aria-label': label,
      value: target.name,
      oninput: function (e) {
        target.name = e.target.value;
        if (onChange) onChange();
      }
    });
  }

  function showError(el, message) {
    el.textContent = message;
    el.hidden = false;
    el.scrollIntoView({ block: 'center' });
  }

  function backBar(title, onBack, isDirty, backLabel, rightExtra) {
    var label = backLabel || '← Volver';
    var btn = button(label, 'rut-btn-ghost rut-btn-small rut-back', function () {
      if (isDirty() && !state.confirmExit) {
        state.confirmExit = true;
        btn.textContent = '¿Salir sin guardar?';
        btn.classList.add('rut-text-danger');
        setTimeout(function () {
          state.confirmExit = false;
          btn.textContent = label;
          btn.classList.remove('rut-text-danger');
        }, 3000);
        return;
      }
      onBack();
    });
    return h('div', { class: 'rut-header' },
      h('div', { class: 'rut-row rut-header-top' },
        btn,
        rightExtra || null),
      h('h2', { class: 'rut-title', text: title }));
  }

  function restPicker(label, value, onChange, allowInherit) {
    var isInherit = allowInherit && (value === null || value === undefined);
    var currentVal = isInherit ? null : clean('rest', value);

    var wrap = h('div', { class: 'rut-rest-picker' });
    var chipRow = h('div', { class: 'rut-chip-row' });
    var customInput = h('input', {
      class: 'rut-rest-input',
      type: 'text',
      inputmode: 'numeric',
      autocomplete: 'off',
      placeholder: 'seg',
      'aria-label': label + ' en segundos',
      value: isInherit ? '' : String(currentVal)
    });

    function syncChips() {
      var btns = chipRow.querySelectorAll('.rut-chip');
      btns.forEach(function (b) {
        var tag = b.getAttribute('data-val');
        var active = (tag === 'inherit' && currentVal === null) ||
          (tag !== 'inherit' && currentVal !== null && Number(tag) === currentVal);
        b.classList.toggle('rut-chip-active', active);
        b.setAttribute('aria-pressed', String(active));
      });
      customInput.value = currentVal === null ? '' : String(currentVal);
    }

    function selectVal(v) {
      currentVal = v;
      onChange(v);
      syncChips();
    }

    if (allowInherit) {
      chipRow.appendChild(h('button', {
        type: 'button',
        class: 'rut-chip',
        'data-val': 'inherit',
        text: 'Rutina',
        onclick: function () { selectVal(null); }
      }));
    }

    REST_PRESETS.forEach(function (sec) {
      chipRow.appendChild(h('button', {
        type: 'button',
        class: 'rut-chip',
        'data-val': String(sec),
        text: formatRestLabel(sec),
        onclick: function () { selectVal(sec); }
      }));
    });

    customInput.addEventListener('focus', function () { customInput.select(); });
    customInput.addEventListener('input', function () {
      var raw = customInput.value.trim();
      if (allowInherit && raw === '') {
        currentVal = null;
        onChange(null);
      } else {
        currentVal = clean('rest', raw);
        onChange(currentVal);
      }
      var btns = chipRow.querySelectorAll('.rut-chip');
      btns.forEach(function (b) {
        var tag = b.getAttribute('data-val');
        var active = (tag === 'inherit' && currentVal === null) ||
          (tag !== 'inherit' && currentVal !== null && Number(tag) === currentVal);
        b.classList.toggle('rut-chip-active', active);
      });
    });
    customInput.addEventListener('blur', syncChips);

    syncChips();

    wrap.appendChild(h('div', { class: 'rut-rest-label-row' },
      h('span', { class: 'rut-label', text: label }),
      h('div', { class: 'rut-rest-custom' },
        customInput,
        h('span', { class: 'rut-rest-unit', text: 'seg' }))));
    wrap.appendChild(chipRow);
    return wrap;
  }

  function miniStepper(setObj, key, label, step, mode, onChange) {
    var input = h('input', {
      class: 'rut-mini-input',
      type: 'text',
      inputmode: mode,
      autocomplete: 'off',
      'aria-label': label,
      value: inputValue(setObj[key]),
      onfocus: function () { input.select(); },
      oninput: function () {
        setObj[key] = clean(key, input.value);
        onChange();
      },
      onblur: function () {
        input.value = inputValue(setObj[key]);
      }
    });

    function bump(dir) {
      setObj[key] = clean(key, setObj[key] + dir * step);
      input.value = inputValue(setObj[key]);
      onChange();
    }

    return h('div', { class: 'rut-mini-field' },
      h('span', { class: 'rut-mini-label', text: label }),
      h('div', { class: 'rut-mini-controls' },
        button('−', 'rut-mini-btn', function () { bump(-1); },
          { 'aria-label': 'Restar ' + label }),
        input,
        button('+', 'rut-mini-btn rut-mini-btn-plus', function () { bump(1); },
          { 'aria-label': 'Sumar ' + label })));
  }

  function renderSetsEditor(ex, opts) {
    opts = opts || {};
    var prevSets = opts.previousSets || [];
    var isGuided = opts.mode === 'guided';
    var nextUndoneIdx = -1;
    if (isGuided) {
      for (var k = 0; k < ex.setList.length; k++) {
        if (!ex.setList[k].done) { nextUndoneIdx = k; break; }
      }
    }

    var listEl = h('div', { class: 'rut-sets' });

    ex.setList.forEach(function (setObj, idx) {
      var prevS = prevSets[idx] || null;
      var cardClass = 'rut-set-card';
      if (isGuided && setObj.done) cardClass += ' rut-set-done';
      else if (isGuided && idx === nextUndoneIdx) cardClass += ' rut-set-active';

      var headRight = h('div', { class: 'rut-set-head-right' });
      if (prevS) {
        headRight.appendChild(h('span', {
          class: 'rut-set-prev',
          text: 'Antes: ' + fmt(prevS.weight) + '×' + prevS.reps
        }));
      }
      if (ex.setList.length > 1) {
        headRight.appendChild(h('button', {
          type: 'button',
          class: 'rut-set-del',
          'aria-label': 'Quitar serie ' + (idx + 1),
          text: '×',
          onclick: function () {
            ex.setList.splice(idx, 1);
            if (opts.onStructChange) opts.onStructChange();
          }
        }));
      }

      var card = h('div', { class: cardClass },
        h('div', { class: 'rut-set-head' },
          h('span', { class: 'rut-set-num', text: 'Serie ' + (idx + 1) }),
          headRight),
        h('div', { class: 'rut-set-grid' },
          miniStepper(setObj, 'weight', 'Peso (kg)', 2.5, 'decimal', function () {
            if (opts.onChange) opts.onChange();
          }),
          miniStepper(setObj, 'reps', 'Reps', 1, 'numeric', function () {
            if (opts.onChange) opts.onChange();
          })));

      if (isGuided) {
        card.appendChild(button(
          setObj.done ? '✓ Serie hecha' : 'Marcar serie hecha',
          'rut-btn-block rut-set-check' + (setObj.done ? ' rut-set-check-done' : (idx === nextUndoneIdx ? ' rut-btn-primary' : ' rut-btn-ghost')),
          function () { if (opts.onToggleSet) opts.onToggleSet(idx); },
          { 'aria-pressed': String(!!setObj.done) }
        ));
      }

      listEl.appendChild(card);
    });

    var tools = h('div', { class: 'rut-set-tools' },
      button('+ Añadir serie', 'rut-btn-ghost rut-btn-small', function () {
        var last = ex.setList[ex.setList.length - 1];
        var next = blankSet(last);
        if (isGuided) next.done = false;
        ex.setList.push(next);
        if (opts.onStructChange) opts.onStructChange();
      }));

    if (ex.setList.length > 1) {
      tools.appendChild(button('Igualar a S1', 'rut-btn-ghost rut-btn-small', function () {
        var first = ex.setList[0];
        for (var j = 1; j < ex.setList.length; j++) {
          ex.setList[j].weight = clean('weight', first.weight);
          ex.setList[j].reps = clean('reps', first.reps);
        }
        if (opts.onStructChange) opts.onStructChange();
      }));
    }

    return h('div', { class: 'rut-sets-wrap' }, listEl, tools);
  }

  /* ---------- Formulario de rutina ---------- */
  function openForm(id) {
    var routine = id ? findRoutine(id) : null;
    var form = routine
      ? {
        id: routine.id,
        name: routine.name,
        restBetweenSets: clean('rest', routine.restBetweenSets),
        restBetweenExercises: clean('rest', routine.restBetweenExercises),
        exercises: routine.exercises.map(function (ex) {
          return {
            id: ex.id || uid(),
            name: ex.name || '',
            setList: normalizeSets(ex),
            restBetweenSets: typeof ex.restBetweenSets === 'number' ? clean('rest', ex.restBetweenSets) : null,
            restAfterExercise: typeof ex.restAfterExercise === 'number' ? clean('rest', ex.restAfterExercise) : null,
            _showRest: typeof ex.restBetweenSets === 'number' || typeof ex.restAfterExercise === 'number'
          };
        })
      }
      : {
        id: null,
        name: '',
        restBetweenSets: 0,
        restBetweenExercises: 0,
        exercises: [blankExercise()]
      };

    state.form = { data: form, original: JSON.stringify(form) };
    go('form');
  }

  function renderForm() {
    var form = state.form.data;
    var error = h('p', { class: 'rut-error', role: 'alert', hidden: true });

    return h('div', { class: 'rut-list' },
      backBar(form.id ? 'Editar rutina' : 'Nueva rutina',
        function () { go('routines'); },
        function () { return JSON.stringify(form) !== state.form.original; }),
      h('div', { class: 'rut-card' },
        h('label', { class: 'rut-field' },
          h('span', { class: 'rut-label', text: 'Nombre de la rutina' }),
          nameInput(form, 'Ej. Pierna, Empuje…', 'Nombre de la rutina')),
        restPicker('Descanso entre series (opcional)', form.restBetweenSets, function (v) {
          form.restBetweenSets = clean('rest', v);
        }, false),
        restPicker('Descanso entre ejercicios (opcional)', form.restBetweenExercises, function (v) {
          form.restBetweenExercises = clean('rest', v);
        }, false)),
      form.exercises.map(function (ex, i) {
        var customLabel = 'Descanso propio' +
          ((typeof ex.restBetweenSets === 'number' || typeof ex.restAfterExercise === 'number')
            ? ' (' + (typeof ex.restBetweenSets === 'number' ? formatRestLabel(ex.restBetweenSets) : 'rut.') +
              ' / ' + (typeof ex.restAfterExercise === 'number' ? formatRestLabel(ex.restAfterExercise) : 'rut.') + ')'
            : ' (opcional)');

        return h('div', { class: 'rut-card' },
          h('div', { class: 'rut-row' },
            h('span', { class: 'rut-label', text: 'Ejercicio ' + (i + 1) }),
            button('Quitar', 'rut-btn-ghost rut-btn-small rut-text-danger', function () {
              form.exercises.splice(i, 1);
              render();
            })),
          nameInput(ex, 'Ej. Sentadilla', 'Nombre del ejercicio'),
          renderSetsEditor(ex, {
            mode: 'form',
            onStructChange: render
          }),
          button(ex._showRest ? '▾ ' + customLabel : '▸ ' + customLabel,
            'rut-btn-ghost rut-btn-small rut-rest-toggle', function () {
              ex._showRest = !ex._showRest;
              render();
            }),
          ex._showRest
            ? h('div', { class: 'rut-custom-rest-box' },
              restPicker('Entre series de este ejercicio', ex.restBetweenSets, function (v) {
                ex.restBetweenSets = v;
              }, true),
              restPicker('Al terminar este ejercicio', ex.restAfterExercise, function (v) {
                ex.restAfterExercise = v;
              }, true))
            : null);
      }),
      button('+ Añadir ejercicio', 'rut-btn-outline rut-btn-block', function () {
        form.exercises.push(blankExercise());
        render();
        var inputs = root.querySelectorAll('input[aria-label="Nombre del ejercicio"]');
        inputs[inputs.length - 1].focus();
      }),
      error,
      button('Guardar rutina', 'rut-btn-primary rut-btn-block rut-btn-big', function () {
        saveRoutine(error);
      }));
  }

  function saveRoutine(error) {
    var form = state.form.data;
    if (!form.name.trim()) return showError(error, 'Ponle un nombre a la rutina.');
    if (!form.exercises.length) return showError(error, 'Añade al menos un ejercicio.');
    if (form.exercises.some(function (ex) { return !ex.name.trim(); })) {
      return showError(error, 'Todos los ejercicios necesitan un nombre.');
    }

    var routine = {
      id: form.id || uid(),
      name: form.name.trim(),
      restBetweenSets: clean('rest', form.restBetweenSets),
      restBetweenExercises: clean('rest', form.restBetweenExercises),
      exercises: form.exercises.map(serializeRoutineExercise)
    };

    var routines = read(KEY_ROUTINES);
    var index = routines.findIndex(function (r) { return r.id === routine.id; });
    if (index >= 0) routines[index] = routine;
    else routines.push(routine);

    if (write(KEY_ROUTINES, routines)) {
      go('routines');
      toast('Rutina guardada');
    }
  }

  /* ---------- Preparación compartida de sesión ---------- */
  function buildSessionExercises(routine, includeDoneFlag) {
    var sessions = sessionsOf(routine.id);
    return routine.exercises.map(function (base) {
      var previous = findPreviousExercise(sessions, base.id);
      var source = previous || base;
      var setList = normalizeSets(source).map(function (s) {
        return includeDoneFlag
          ? { weight: s.weight, reps: s.reps, done: false }
          : { weight: s.weight, reps: s.reps };
      });
      return {
        exerciseId: base.id,
        name: base.name,
        setList: setList,
        previous: previous,
        restBetweenSets: typeof base.restBetweenSets === 'number' ? clean('rest', base.restBetweenSets) : null,
        restAfterExercise: typeof base.restAfterExercise === 'number' ? clean('rest', base.restAfterExercise) : null,
        extra: false,
        status: 'pending'
      };
    });
  }

  // Los ejercicios extra no se añaden a la rutina: solo se actualizan los existentes
  function updateBaseValues(workout) {
    var routines = read(KEY_ROUTINES);
    var routine = routines.filter(function (r) { return r.id === workout.routineId; })[0];
    if (!routine) return;
    routine.exercises.forEach(function (base) {
      var done = workout.exercises.filter(function (e) { return e.exerciseId === base.id; })[0];
      if (!done) return;
      var list = normalizeSets(done);
      var st = computeStats(list);
      base.setList = list;
      base.weight = st.compatWeight;
      base.reps = st.compatReps;
      base.sets = st.sets;
    });
    write(KEY_ROUTINES, routines);
  }

  /* ---------- Registro rápido ---------- */
  function openTrain(routineId) {
    var routine = findRoutine(routineId);
    if (!routine) return;
    state.train = {
      routineId: routine.id,
      routineName: routine.name,
      date: localDate(),
      updateBase: true,
      exercises: buildSessionExercises(routine, false),
      dirty: false,
      saving: false
    };
    go('train');
  }

  function renderTrain() {
    var train = state.train;
    var error = h('p', { class: 'rut-error', role: 'alert', hidden: true });

    return h('div', { class: 'rut-list' },
      backBar('Registro rápido',
        function () { go('routines'); },
        function () { return train.dirty; }),
      h('label', { class: 'rut-card rut-field' },
        h('span', { class: 'rut-card-title', text: train.routineName }),
        h('span', { class: 'rut-label', text: 'Fecha del entrenamiento' }),
        h('input', {
          class: 'rut-input',
          type: 'date',
          max: localDate(),
          value: train.date,
          onchange: function (e) {
            train.date = e.target.value;
            train.dirty = true;
          }
        })),
      train.exercises.map(renderTrainExercise),
      button('+ Ejercicio extra (solo este día)', 'rut-btn-outline rut-btn-block', function () {
        var ex = blankExercise();
        train.exercises.push({
          exerciseId: ex.id,
          name: '',
          setList: normalizeSets(ex),
          previous: null,
          extra: true
        });
        train.dirty = true;
        render();
        var inputs = root.querySelectorAll('input[aria-label="Nombre del ejercicio extra"]');
        inputs[inputs.length - 1].focus();
      }),
      h('label', { class: 'rut-check' },
        h('input', {
          type: 'checkbox',
          checked: train.updateBase,
          onchange: function (e) { train.updateBase = e.target.checked; }
        }),
        h('span', { text: 'Actualizar los valores base de la rutina con este entrenamiento' })),
      error,
      button('Guardar entrenamiento', 'rut-btn-primary rut-btn-block rut-btn-big', function () {
        saveTrainWorkout(error);
      }));
  }

  function renderTrainExercise(ex, index) {
    var train = state.train;
    var badge = h('span', { class: 'rut-badge', text: '¡Subiste!' });
    var card = h('div', { class: 'rut-card' });

    function refresh() {
      var up = isProgressUp(ex.setList, ex.previous);
      badge.hidden = !up;
      card.classList.toggle('rut-card-up', up);
    }

    function changed() {
      train.dirty = true;
      refresh();
    }

    var header = ex.extra
      ? [
        h('div', { class: 'rut-row' },
          h('span', { class: 'rut-label', text: 'Ejercicio extra' }),
          button('Quitar', 'rut-btn-ghost rut-btn-small rut-text-danger', function () {
            train.exercises.splice(index, 1);
            render();
          })),
        nameInput(ex, 'Nombre del ejercicio', 'Nombre del ejercicio extra', changed)
      ]
      : [
        h('div', { class: 'rut-row' },
          h('h3', { class: 'rut-card-title', text: ex.name }),
          badge),
        h('p', {
          class: 'rut-muted',
          text: ex.previous ? 'Última vez: ' + summary(ex.previous) : 'Primera vez: valores base'
        })
      ];

    header.forEach(function (el) { card.appendChild(el); });
    card.appendChild(renderSetsEditor(ex, {
      mode: 'train',
      previousSets: ex.previous ? normalizeSets(ex.previous) : [],
      onChange: changed,
      onStructChange: function () {
        train.dirty = true;
        render();
      }
    }));
    refresh();
    return card;
  }

  function saveTrainWorkout(error) {
    var train = state.train;
    if (train.saving) return;
    if (!train.date) return showError(error, 'Elige la fecha del entrenamiento.');
    if (train.date > localDate()) return showError(error, 'La fecha no puede ser futura.');
    if (!train.exercises.length) return showError(error, 'Añade al menos un ejercicio.');
    if (train.exercises.some(function (ex) { return !ex.name.trim(); })) {
      return showError(error, 'Ponle nombre al ejercicio extra o quítalo.');
    }

    train.saving = true;
    var toSave = {
      id: uid(),
      routineId: train.routineId,
      routineName: train.routineName,
      date: train.date,
      performedAt: new Date().toISOString(),
      exercises: train.exercises.map(function (ex) {
        return serializeWorkoutExercise(ex);
      })
    };

    var isLatest = !sessionsOf(train.routineId).some(function (w) { return w.date > toSave.date; });
    var workouts = read(KEY_WORKOUTS);
    workouts.push(toSave);
    if (!write(KEY_WORKOUTS, workouts)) {
      train.saving = false;
      return;
    }
    if (train.updateBase && isLatest) updateBaseValues(toSave);

    go('routines');
    toast('¡Entrenamiento guardado!');
  }

  /* ---------- Modo guiado (ejercicio por ejercicio) ---------- */
  function openGuided(routineId) {
    var routine = findRoutine(routineId);
    if (!routine) return;
    var exercises = buildSessionExercises(routine, true);
    if (!exercises.length) {
      toast('Añade al menos un ejercicio a la rutina primero.', true);
      return;
    }

    state.guided = {
      routineId: routine.id,
      routineName: routine.name,
      date: localDate(),
      startedAt: Date.now(),
      updateBase: true,
      restBetweenSets: clean('rest', routine.restBetweenSets),
      restBetweenExercises: clean('rest', routine.restBetweenExercises),
      exercises: exercises,
      currentIndex: 0,
      phase: 'exercise', // exercise | rest | transition | summary
      listOpen: false,
      rest: null,
      dirty: false,
      saving: false
    };
    go('guided');
    startElapsedTimer();
  }

  function findNextPendingIndex(g, fromIndex) {
    for (var i = fromIndex + 1; i < g.exercises.length; i++) {
      if (g.exercises[i].status === 'pending') return i;
    }
    for (var j = 0; j < fromIndex; j++) {
      if (g.exercises[j].status === 'pending') return j;
    }
    return -1;
  }

  function guidedProgressCounts(g) {
    var totalSets = 0;
    var doneSets = 0;
    var doneEx = 0;
    var activeEx = 0;
    g.exercises.forEach(function (ex) {
      var st = getExerciseState(ex);
      if (st === 'skipped') return;
      activeEx++;
      if (st === 'done') doneEx++;
      ex.setList.forEach(function (s) {
        totalSets++;
        if (s.done) doneSets++;
      });
    });
    return { totalSets: totalSets, doneSets: doneSets, doneEx: doneEx, activeEx: activeEx };
  }

  function renderGuidedDropdown(prog) {
    var g = state.guided;
    var isOpen = !!g.listOpen;

    var trigger = h('button', {
      type: 'button',
      class: 'rut-ex-dd-trigger',
      'aria-expanded': String(isOpen),
      'aria-controls': 'rut-ex-drawer',
      onclick: function () {
        g.listOpen = !g.listOpen;
        render();
      }
    },
      h('span', { class: 'rut-ex-dd-left' },
        listIconSvg(),
        h('span', { class: 'rut-ex-dd-title', text: 'Lista de ejercicios' })),
      h('span', { class: 'rut-ex-dd-right' },
        h('span', {
          class: 'rut-ex-dd-count' + (prog.doneEx > 0 ? ' rut-ex-dd-count-green' : ''),
          text: prog.doneEx + '/' + prog.activeEx + ' hechos'
        }),
        chevronSvg(isOpen)));

    if (!isOpen) {
      return h('div', { class: 'rut-ex-dd' }, trigger);
    }

    var list = h('div', {
      id: 'rut-ex-drawer',
      class: 'rut-ex-dd-list',
      role: 'navigation',
      'aria-label': 'Elegir ejercicio'
    }, g.exercises.map(function (ex, idx) {
      var exState = getExerciseState(ex);
      var isActive = idx === g.currentIndex && g.phase === 'exercise';
      var isNext = g.phase === 'transition' && g.rest && g.rest.nextExerciseIndex === idx;
      var totalCount = ex.setList.length;
      var doneCount = ex.setList.filter(function (s) { return s.done; }).length;

      var cls = 'rut-ex-item';
      if (exState === 'done') cls += ' rut-ex-item-done';
      else if (exState === 'partial') cls += ' rut-ex-item-partial';
      else if (exState === 'skipped') cls += ' rut-ex-item-skipped';
      if (isActive) cls += ' rut-ex-item-active';

      var badgeText = exState === 'done' ? '✓' : (exState === 'skipped' ? '–' : String(idx + 1));
      var subText;
      if (exState === 'done') {
        subText = doneCount + '/' + totalCount + ' series completadas';
      } else if (exState === 'partial') {
        subText = doneCount + '/' + totalCount + ' series · En curso';
      } else {
        subText = plural(totalCount, 'serie', 'series') + (ex.extra ? ' · Extra' : '');
      }

      var rightEl;
      if (exState === 'done' && isActive) {
        rightEl = h('span', { class: 'rut-ex-tag rut-ex-tag-done', text: 'Hecho · Ahora' });
      } else if (exState === 'done') {
        rightEl = h('span', { class: 'rut-ex-tag rut-ex-tag-done', text: 'Hecho' });
      } else if (exState === 'skipped') {
        rightEl = h('span', { class: 'rut-ex-tag rut-ex-tag-muted', text: 'Saltado' });
      } else if (isActive) {
        rightEl = h('span', { class: 'rut-ex-tag rut-ex-tag-active', text: 'Ahora' });
      } else if (isNext) {
        rightEl = h('span', { class: 'rut-ex-tag rut-ex-tag-active', text: 'Siguiente' });
      } else {
        rightEl = h('span', { class: 'rut-ex-item-arrow', 'aria-hidden': 'true', text: '›' });
      }

      return h('button', {
        type: 'button',
        class: cls,
        'aria-current': isActive ? 'true' : null,
        onclick: function () {
          if (idx === g.currentIndex && g.phase === 'exercise') {
            g.listOpen = false;
            render();
            return;
          }
          stopRestTimer();
          g.rest = null;
          g.currentIndex = idx;
          g.phase = 'exercise';
          g.listOpen = false;
          render();
          if (root.offsetParent !== null) root.scrollIntoView({ block: 'start' });
        }
      },
        h('span', { class: 'rut-ex-item-badge', 'aria-hidden': 'true', text: badgeText }),
        h('span', { class: 'rut-ex-item-info' },
          h('span', {
            class: 'rut-ex-item-name',
            text: (ex.name || '').trim() || (ex.extra ? 'Ejercicio extra (sin nombre)' : 'Ejercicio ' + (idx + 1))
          }),
          h('span', { class: 'rut-ex-item-sub', text: subText })),
        rightEl);
    }));

    return h('div', { class: 'rut-ex-dd rut-ex-dd-open' }, trigger, list);
  }

  function guidedTopBar() {
    var g = state.guided;
    var right = h('div', { class: 'rut-guided-meta' },
      h('span', {
        id: 'rut-elapsed-clock',
        class: 'rut-elapsed',
        text: formatClock((Date.now() - g.startedAt) / 1000)
      }),
      h('button', {
        type: 'button',
        class: 'rut-sound-btn',
        'aria-label': state.soundEnabled ? 'Silenciar aviso' : 'Activar aviso sonoro',
        'aria-pressed': String(state.soundEnabled),
        text: state.soundEnabled ? '🔊' : '🔇',
        onclick: function () {
          state.soundEnabled = !state.soundEnabled;
          if (state.soundEnabled) unlockAudio();
          render();
        }
      }));

    var prog = guidedProgressCounts(g);
    var pct = prog.totalSets ? Math.round((prog.doneSets / prog.totalSets) * 100) : 0;

    return h('div', { class: 'rut-guided-top' },
      backBar(g.routineName,
        function () { go('routines'); },
        function () { return g.dirty; },
        '← Salir',
        right),
      h('div', { class: 'rut-prog-wrap' },
        h('div', { class: 'rut-prog-track' },
          h('div', { class: 'rut-prog-fill', style: 'width:' + pct + '%' })),
        h('span', { class: 'rut-prog-text', text: prog.doneSets + '/' + prog.totalSets + ' series' })),
      g.phase !== 'summary' ? renderGuidedDropdown(prog) : null);
  }

  function renderGuided() {
    var g = state.guided;
    if (!g) return renderRoutines();

    var body;
    if (g.phase === 'rest' || g.phase === 'transition') body = renderGuidedRest();
    else if (g.phase === 'summary') body = renderGuidedSummary();
    else body = renderGuidedExercise();

    return h('div', { class: 'rut-list' }, guidedTopBar(), body);
  }

  function renderGuidedExercise() {
    var g = state.guided;
    var ex = g.exercises[g.currentIndex];
    if (!ex) {
      g.phase = 'summary';
      return renderGuidedSummary();
    }

    var badge = h('span', { class: 'rut-badge', text: '¡Subiste!' });
    var card = h('div', { class: 'rut-card rut-guided-card' });
    var restSetSec = getRestFor(g, ex, 'set');
    var restExSec = getRestFor(g, ex, 'exercise');

    function refresh() {
      var up = isProgressUp(ex.setList, ex.previous);
      badge.hidden = !up;
      card.classList.toggle('rut-card-up', up);
    }

    var headerRow = h('div', { class: 'rut-row' },
      h('span', {
        class: 'rut-label',
        text: ex.extra
          ? 'Ejercicio extra'
          : 'Ejercicio ' + (g.currentIndex + 1) + ' de ' + g.exercises.length
      }),
      badge);

    card.appendChild(headerRow);

    if (ex.extra) {
      card.appendChild(nameInput(ex, 'Nombre del ejercicio extra', 'Nombre del ejercicio extra', function () {
        g.dirty = true;
      }));
    } else {
      card.appendChild(h('h3', { class: 'rut-guided-ex-title', text: ex.name }));
    }

    if (ex.previous) {
      card.appendChild(h('div', { class: 'rut-prev-box' },
        h('span', { class: 'rut-label', text: 'Última vez' }),
        h('span', { class: 'rut-prev-val', text: summary(ex.previous) })));
    } else if (!ex.extra) {
      card.appendChild(h('p', { class: 'rut-muted', text: 'Primera vez: usando valores base de la rutina.' }));
    }

    if (restSetSec || restExSec) {
      var info = [];
      if (restSetSec) info.push(formatRestLabel(restSetSec) + ' entre series');
      if (restExSec) info.push(formatRestLabel(restExSec) + ' al terminar');
      card.appendChild(h('p', { class: 'rut-rest-meta', text: '⏱ ' + info.join(' · ') }));
    }

    card.appendChild(renderSetsEditor(ex, {
      mode: 'guided',
      previousSets: ex.previous ? normalizeSets(ex.previous) : [],
      onChange: function () {
        g.dirty = true;
        refresh();
      },
      onStructChange: function () {
        g.dirty = true;
        if (ex.setList.some(function (s) { return !s.done; }) && ex.status === 'done') {
          ex.status = 'pending';
        }
        render();
      },
      onToggleSet: function (setIdx) {
        unlockAudio();
        handleGuidedToggleSet(setIdx);
      }
    }));

    refresh();

    var hasOtherPending = findNextPendingIndex(g, g.currentIndex) >= 0;

    var flowActions = h('div', { class: 'rut-actions rut-guided-actions' });
    if (hasOtherPending && ex.status === 'pending') {
      flowActions.appendChild(button('Posponer', 'rut-btn-ghost', function () {
        var moved = g.exercises.splice(g.currentIndex, 1)[0];
        g.exercises.push(moved);
        var nextPending = g.exercises.findIndex(function (e) { return e.status === 'pending'; });
        g.currentIndex = nextPending >= 0 ? nextPending : 0;
        g.listOpen = false;
        render();
        toast('Pospuesto: ' + (moved.name || 'ejercicio'));
      }));
    }

    flowActions.appendChild(button(ex.extra ? 'Quitar' : 'Saltar', 'rut-btn-ghost rut-text-danger', function () {
      g.listOpen = false;
      if (ex.extra) {
        g.exercises.splice(g.currentIndex, 1);
        var nextAfterDel = findNextPendingIndex(g, g.currentIndex - 1);
        if (nextAfterDel >= 0) g.currentIndex = nextAfterDel;
        else g.phase = 'summary';
        render();
        return;
      }
      ex.status = 'skipped';
      g.dirty = true;
      var nextIdx = findNextPendingIndex(g, g.currentIndex);
      if (nextIdx >= 0) {
        g.currentIndex = nextIdx;
        toast('Saltado: ' + ex.name);
      } else {
        g.phase = 'summary';
      }
      render();
    }));

    var footerButtons = h('div', { class: 'rut-list rut-guided-foot' });
    if (ex.status === 'done' || ex.setList.every(function (s) { return s.done; })) {
      footerButtons.appendChild(button(
        hasOtherPending ? 'Siguiente ejercicio →' : 'Ir al resumen →',
        'rut-btn-primary rut-btn-block',
        function () { finishCurrentExercise(true); }
      ));
    } else if (ex.status === 'skipped') {
      footerButtons.appendChild(button('Recuperar ejercicio', 'rut-btn-light rut-btn-block', function () {
        ex.status = 'pending';
        render();
      }));
    }

    footerButtons.appendChild(flowActions);
    footerButtons.appendChild(h('div', { class: 'rut-actions' },
      button('+ Ejercicio extra', 'rut-btn-outline', function () {
        var extra = blankExercise();
        g.exercises.push({
          exerciseId: extra.id,
          name: '',
          setList: [
            { weight: 0, reps: 10, done: false },
            { weight: 0, reps: 10, done: false },
            { weight: 0, reps: 10, done: false }
          ],
          previous: null,
          restBetweenSets: null,
          restAfterExercise: null,
          extra: true,
          status: 'pending'
        });
        g.currentIndex = g.exercises.length - 1;
        g.listOpen = false;
        g.dirty = true;
        render();
        var input = root.querySelector('input[aria-label="Nombre del ejercicio extra"]');
        if (input) input.focus();
      }),
      button('Terminar', 'rut-btn-ghost', function () {
        stopRestTimer();
        g.listOpen = false;
        g.phase = 'summary';
        render();
      })));

    return h('div', { class: 'rut-list' }, card, footerButtons);
  }

  function handleGuidedToggleSet(setIdx) {
    var g = state.guided;
    var ex = g.exercises[g.currentIndex];
    var setObj = ex.setList[setIdx];
    if (!setObj) return;

    setObj.done = !setObj.done;
    g.dirty = true;

    if (!setObj.done) {
      ex.status = 'pending';
      render();
      return;
    }

    if (ex.status === 'skipped') ex.status = 'pending';
    vibrate(25);
    var nextUndone = ex.setList.findIndex(function (s) { return !s.done; });

    if (nextUndone === -1) {
      // Última serie del ejercicio completada
      finishCurrentExercise(false);
      return;
    }

    var restSec = getRestFor(g, ex, 'set');
    if (restSec > 0) {
      var nextSet = ex.setList[nextUndone];
      g.phase = 'rest';
      g.listOpen = false;
      g.rest = {
        kind: 'set',
        totalSeconds: restSec,
        remainingMs: restSec * 1000,
        endTime: Date.now() + restSec * 1000,
        paused: false,
        phrase: pickPhrase(REST_PHRASES),
        nextLabel: 'Serie ' + (nextUndone + 1) + ' de ' + ex.setList.length,
        nextSub: fmt(nextSet.weight) + ' kg × ' + nextSet.reps + ' reps',
        completedName: ex.name,
        completedVol: 0,
        wasUp: false,
        nextExerciseIndex: null
      };
      render();
      startRestCountdown(restSec);
    } else {
      render();
    }
  }

  function finishCurrentExercise(skipRest) {
    var g = state.guided;
    var ex = g.exercises[g.currentIndex];
    ex.status = 'done';
    g.listOpen = false;
    var doneSets = ex.setList.filter(function (s) { return s.done; });
    var vol = computeStats(doneSets.length ? doneSets : ex.setList).realVolume;
    var wasUp = isProgressUp(doneSets.length ? doneSets : ex.setList, ex.previous);
    var nextIdx = findNextPendingIndex(g, g.currentIndex);

    if (nextIdx < 0) {
      stopRestTimer();
      playBeep();
      vibrate([120, 60, 120]);
      g.phase = 'summary';
      render();
      toast('¡Rutina completada!');
      return;
    }

    if (skipRest) {
      stopRestTimer();
      g.currentIndex = nextIdx;
      g.phase = 'exercise';
      render();
      return;
    }

    var restSec = getRestFor(g, ex, 'exercise');
    var nextEx = g.exercises[nextIdx];
    g.phase = 'transition';
    g.rest = {
      kind: 'exercise',
      totalSeconds: restSec,
      remainingMs: restSec * 1000,
      endTime: restSec > 0 ? Date.now() + restSec * 1000 : 0,
      paused: false,
      phrase: pickPhrase(TRANSITION_PHRASES),
      nextLabel: nextEx.name || 'Siguiente ejercicio',
      nextSub: plural(nextEx.setList.length, 'serie', 'series') +
        (nextEx.previous ? ' · Antes: ' + summary(nextEx.previous) : ''),
      completedName: ex.name || 'Ejercicio',
      completedVol: vol,
      wasUp: wasUp,
      nextExerciseIndex: nextIdx
    };
    render();
    if (restSec > 0) startRestCountdown(restSec);
  }

  function buildTimerSvg(remainingMs, totalSeconds) {
    var ratio = totalSeconds > 0 ? Math.max(0, Math.min(1, remainingMs / (totalSeconds * 1000))) : 0;
    var grad = svgEl('linearGradient', { id: 'rutGradTimer', x1: '0%', y1: '0%', x2: '100%', y2: '100%' }, [
      svgEl('stop', { offset: '0%', 'stop-color': '#8ff5cf' }),
      svgEl('stop', { offset: '100%', 'stop-color': '#c9c2ff' })
    ]);
    var defs = svgEl('defs', {}, [grad]);
    var bg = svgEl('circle', {
      cx: 100, cy: 100, r: TIMER_RADIUS,
      fill: 'none',
      stroke: 'rgba(255,255,255,0.09)',
      'stroke-width': 12
    });
    var ring = svgEl('circle', {
      id: 'rut-timer-ring',
      cx: 100, cy: 100, r: TIMER_RADIUS,
      fill: 'none',
      stroke: 'url(#rutGradTimer)',
      'stroke-width': 12,
      'stroke-linecap': 'round',
      'stroke-dasharray': TIMER_CIRC,
      'stroke-dashoffset': TIMER_CIRC * (1 - ratio),
      transform: 'rotate(-90 100 100)'
    });
    return svgEl('svg', { class: 'rut-timer-svg', viewBox: '0 0 200 200', 'aria-hidden': 'true' }, [defs, bg, ring]);
  }

  function renderGuidedRest() {
    var g = state.guided;
    var r = g.rest;
    if (!r) return renderGuidedExercise();

    var isTransition = r.kind === 'exercise';
    var hasTimer = r.totalSeconds > 0;
    var leftMs = r.paused ? r.remainingMs : Math.max(0, r.endTime - Date.now());

    var card = h('div', { class: 'rut-card rut-rest-card' });

    if (isTransition) {
      card.appendChild(h('div', { class: 'rut-done-banner' },
        h('span', { class: 'rut-done-icon', text: '✓' }),
        h('div', { class: 'rut-done-info' },
          h('strong', { text: r.completedName + ' completado' }),
          h('span', {
            text: fmt(r.completedVol) + ' kg movidos' + (r.wasUp ? ' · ¡Subiste!' : '')
          }))));
    } else {
      card.appendChild(h('span', { class: 'rut-label rut-center-text', text: 'Descanso entre series' }));
    }

    card.appendChild(h('p', { class: 'rut-phrase', text: r.phrase }));

    if (hasTimer) {
      card.appendChild(h('div', { class: 'rut-timer-box' },
        buildTimerSvg(leftMs, r.totalSeconds),
        h('div', { class: 'rut-timer-center' },
          h('span', { id: 'rut-timer-clock', class: 'rut-timer-clock', text: formatClock(leftMs / 1000) }),
          h('span', { class: 'rut-muted', text: r.paused ? 'En pausa' : 'Recuperando' }))));

      card.appendChild(h('div', { class: 'rut-actions' },
        button('−15s', 'rut-btn-ghost', function () { adjustRest(-15); }),
        button(r.paused ? 'Reanudar' : 'Pausar', 'rut-btn-light', toggleRestPause),
        button('+15s', 'rut-btn-ghost', function () { adjustRest(15); })));
    } else {
      card.appendChild(h('div', { class: 'rut-quick-rest' },
        h('span', { class: 'rut-label', text: '¿Quieres descansar antes del siguiente?' }),
        h('div', { class: 'rut-actions' },
          [60, 90, 120].map(function (sec) {
            return button(formatRestLabel(sec), 'rut-btn-ghost', function () {
              unlockAudio();
              startRestCountdown(sec);
              render();
            });
          }))));
    }

    card.appendChild(h('div', { class: 'rut-next-box' },
      h('span', { class: 'rut-label', text: isTransition ? 'Siguiente ejercicio' : 'A continuación' }),
      h('strong', { class: 'rut-next-title', text: r.nextLabel }),
      r.nextSub ? h('span', { class: 'rut-muted', text: r.nextSub }) : null));

    card.appendChild(button(
      isTransition ? 'Empezar ' + r.nextLabel + ' →' : 'Saltar descanso',
      'rut-btn-primary rut-btn-block rut-btn-big',
      function () { onRestFinished(true); }
    ));

    if (isTransition) {
      card.appendChild(button('← Volver al ejercicio anterior', 'rut-btn-ghost rut-btn-small', function () {
        stopRestTimer();
        g.rest = null;
        g.listOpen = false;
        g.phase = 'exercise';
        render();
      }));
    }

    return card;
  }

  function renderGuidedSummary() {
    var g = state.guided;
    var error = h('p', { class: 'rut-error', role: 'alert', hidden: true });
    var durationSec = Math.max(1, Math.round((Date.now() - g.startedAt) / 1000));

    var completed = [];
    var skipped = [];
    var pending = [];
    var totalVol = 0;
    var totalSets = 0;

    g.exercises.forEach(function (ex, idx) {
      var doneSets = ex.setList.filter(function (s) { return s.done; });
      if (ex.status === 'skipped') {
        skipped.push({ ex: ex, idx: idx });
      } else if (doneSets.length) {
        var st = computeStats(doneSets);
        totalVol += st.realVolume;
        totalSets += st.sets;
        completed.push({ ex: ex, idx: idx, doneSets: doneSets, vol: st.realVolume });
      } else {
        pending.push({ ex: ex, idx: idx });
      }
    });

    return h('div', { class: 'rut-list' },
      h('div', { class: 'rut-card rut-summary-hero' },
        h('div', { class: 'rut-empty-icon', 'aria-hidden': 'true', text: '🏁' }),
        h('h3', { class: 'rut-title', text: '¡Resumen del entreno!' }),
        h('p', { class: 'rut-muted', text: g.routineName }),
        h('div', { class: 'rut-kpi-grid' },
          h('div', { class: 'rut-kpi' },
            h('span', { class: 'rut-kpi-val', text: formatClock(durationSec) }),
            h('span', { class: 'rut-label', text: 'Duración' })),
          h('div', { class: 'rut-kpi' },
            h('span', { class: 'rut-kpi-val', text: fmt(totalVol) + ' kg' }),
            h('span', { class: 'rut-label', text: 'Volumen' })),
          h('div', { class: 'rut-kpi' },
            h('span', { class: 'rut-kpi-val', text: String(totalSets) }),
            h('span', { class: 'rut-label', text: 'Series' })))),
      h('label', { class: 'rut-card rut-field' },
        h('span', { class: 'rut-label', text: 'Fecha del entrenamiento' }),
        h('input', {
          class: 'rut-input',
          type: 'date',
          max: localDate(),
          value: g.date,
          onchange: function (e) { g.date = e.target.value; }
        })),
      completed.length
        ? h('div', { class: 'rut-card' },
          h('span', { class: 'rut-label', text: 'Completados (' + completed.length + ')' }),
          h('ul', { class: 'rut-summary' }, completed.map(function (item) {
            return h('li', { class: 'rut-summary-item' },
              h('span', { class: 'rut-summary-name', text: item.ex.name || 'Ejercicio sin nombre' }),
              h('span', { class: 'rut-summary-data', text: summary({ setList: item.doneSets }) }));
          })))
        : null,
      (skipped.length || pending.length)
        ? h('div', { class: 'rut-card' },
          h('span', { class: 'rut-label', text: 'No realizados (no se guardarán)' }),
          h('div', { class: 'rut-list rut-list-tight' },
            skipped.concat(pending).map(function (item) {
              return h('div', { class: 'rut-row' },
                h('span', { class: 'rut-muted', text: item.ex.name || 'Ejercicio ' + (item.idx + 1) }),
                button('Hacer ahora', 'rut-btn-ghost rut-btn-small', function () {
                  item.ex.status = 'pending';
                  g.currentIndex = item.idx;
                  g.phase = 'exercise';
                  render();
                }));
            })))
        : null,
      h('label', { class: 'rut-check' },
        h('input', {
          type: 'checkbox',
          checked: g.updateBase,
          onchange: function (e) { g.updateBase = e.target.checked; }
        }),
        h('span', { text: 'Actualizar los valores base de la rutina con este entrenamiento' })),
      error,
      button('Guardar entrenamiento', 'rut-btn-primary rut-btn-block rut-btn-big', function () {
        saveGuidedWorkout(error);
      }),
      button('Volver a los ejercicios', 'rut-btn-ghost rut-btn-block', function () {
        g.phase = 'exercise';
        render();
      }));
  }

  function saveGuidedWorkout(error) {
    var g = state.guided;
    if (g.saving) return;
    if (!g.date) return showError(error, 'Elige la fecha del entrenamiento.');
    if (g.date > localDate()) return showError(error, 'La fecha no puede ser futura.');

    var savedExercises = [];
    for (var i = 0; i < g.exercises.length; i++) {
      var ex = g.exercises[i];
      if (ex.status === 'skipped') continue;
      var doneSets = ex.setList.filter(function (s) { return s.done; });
      if (!doneSets.length) continue;
      if (!ex.name.trim()) {
        return showError(error, 'Ponle nombre al ejercicio extra antes de guardar.');
      }
      savedExercises.push(serializeWorkoutExercise(ex, doneSets));
    }

    if (!savedExercises.length) {
      return showError(error, 'Marca al menos una serie como hecha antes de guardar.');
    }

    var durationSec = Math.max(1, Math.round((Date.now() - g.startedAt) / 1000));
    var toSave = {
      id: uid(),
      routineId: g.routineId,
      routineName: g.routineName,
      date: g.date,
      performedAt: new Date().toISOString(),
      durationSeconds: durationSec,
      exercises: savedExercises
    };

    g.saving = true;
    var isLatest = !sessionsOf(g.routineId).some(function (w) { return w.date > toSave.date; });
    var workouts = read(KEY_WORKOUTS);
    workouts.push(toSave);
    if (!write(KEY_WORKOUTS, workouts)) {
      g.saving = false;
      return;
    }

    if (g.updateBase && isLatest) updateBaseValues(toSave);

    stopAllTimers();
    state.guided = null;
    go('routines');
    toast('¡Entrenamiento guardado!');
  }

  /* ---------- Historial ---------- */
  function renderHistory() {
    var workouts = read(KEY_WORKOUTS).sort(newestFirst);
    if (!workouts.length) {
      var hasRoutines = read(KEY_ROUTINES).length > 0;
      return emptyState('📒', 'Todavía no hay entrenamientos',
        hasRoutines ? 'Elige una rutina, entrena y aquí verás tu progreso.'
          : 'Primero crea una rutina y después registra tu primer entreno.',
        hasRoutines ? 'Ir a mis rutinas' : '+ Crear mi primera rutina',
        function () { if (hasRoutines) go('routines'); else openForm(); });
    }

    return h('div', { class: 'rut-list' }, workouts.map(function (w) {
      var volume = workoutVolume(w);
      var dur = w.durationSeconds ? ' · ' + Math.max(1, Math.round(w.durationSeconds / 60)) + ' min' : '';

      return h('article', { class: 'rut-card' },
        h('div', { class: 'rut-row' },
          h('h3', { class: 'rut-card-title', text: w.routineName }),
          h('span', { class: 'rut-date', text: formatDate(w.date) + dur })),
        h('ul', { class: 'rut-summary' }, w.exercises.map(function (ex) {
          return h('li', { class: 'rut-summary-item' },
            h('span', { class: 'rut-summary-name', text: ex.name }),
            h('span', { class: 'rut-summary-data', text: summary(ex) }));
        })),
        h('p', { class: 'rut-volume', text: 'Volumen total: ' + fmt(volume) + ' kg' }),
        state.confirmDelete === w.id
          ? confirmRow('¿Borrar este registro?', function () { deleteWorkout(w.id); })
          : button('Borrar registro', 'rut-btn-ghost rut-text-danger', function () {
            state.confirmDelete = w.id;
            render();
          }));
    }));
  }

  function deleteWorkout(id) {
    var workouts = read(KEY_WORKOUTS).filter(function (w) { return w.id !== id; });
    if (write(KEY_WORKOUTS, workouts)) {
      state.confirmDelete = null;
      render();
      toast('Registro borrado');
    }
  }

  /* ---------- Inicio ---------- */
  function init() {
    var panel = document.getElementById('tab-rutinas');
    if (!panel) return;
    root = h('div', { class: 'rut-root' });
    panel.replaceChildren(root);
    render();

    document.addEventListener('visibilitychange', function () {
      if (!document.hidden) syncRestTimer();
    });

    window.addEventListener('storage', function () {
      if (state.view === 'routines' || state.view === 'history') render();
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
