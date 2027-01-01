/* Estadísticas: solo lee localStorage, no modifica los datos de la app */
(function () {
  'use strict';

  var SVG_NS = 'http://www.w3.org/2000/svg';
  var UI_KEY = 'est_ui_tab'; // sessionStorage: solo recuerda la subpestaña
  var TABS = [['rutinas', 'Rutinas'], ['meditacion', 'Meditación'], ['constancia', 'Constancia']];
  var METRICS = { weight: ['Peso (kg)', 'kg'], volume: ['Volumen (kg)', 'kg'], reps: ['Reps', 'reps'] };

  var state = {
    tab: 'rutinas', threshold: 3, routine: null, exercise: null, metric: null,
    point: null, range: 7, medDay: null, month: null, calDay: null
  };
  var root, view, pills;

  /* ---------- Utilidades ---------- */

  function read(key) {
    try {
      var data = JSON.parse(localStorage.getItem(key));
      return Array.isArray(data) ? data.filter(function (x) { return x && typeof x === 'object'; }) : [];
    } catch (e) { return []; }
  }

  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function toKey(d) { return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }
  function fromKey(k) { var p = k.split('-'); return new Date(+p[0], +p[1] - 1, +p[2]); }
  function addDays(d, n) { return new Date(d.getFullYear(), d.getMonth(), d.getDate() + n); }
  function today() { return addDays(new Date(), 0); }
  function monday(d) { return addDays(d, -((d.getDay() + 6) % 7)); }
  function validDate(x) { return typeof x.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(x.date); }
  function num(v) { var n = Number(v); return isFinite(n) && n > 0 ? n : 0; }
  function fmt(n) { return n.toLocaleString('es-ES', { maximumFractionDigits: 1 }); }
  function longDate(k) {
    return fromKey(k).toLocaleDateString('es-ES', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
  }
  function shortDate(k) { var d = fromKey(k); return d.getDate() + '/' + (d.getMonth() + 1); }
  function plural(n, one, many) { return fmt(n) + ' ' + (n === 1 ? one : many); }
  function norm(s) { return String(s || '').trim().replace(/\s+/g, ' ').toLowerCase(); }
  function time(w) { var t = new Date(w.performedAt).getTime(); return isNaN(t) ? 0 : t; }
  function exercisesOf(w) { return Array.isArray(w.exercises) ? w.exercises.filter(Boolean) : []; }
  function volume(e) { return num(e.weight) * num(e.reps) * num(e.sets); }

  function workouts() {
    return read('app_workouts').filter(validDate).sort(function (a, b) {
      return a.date === b.date ? time(a) - time(b) : (a.date < b.date ? -1 : 1);
    });
  }

  /* Map fecha -> { minutes, count } */
  function meditationByDay() {
    var map = new Map();
    read('app_meditation_sessions').filter(validDate).forEach(function (s) {
      var day = map.get(s.date) || { minutes: 0, count: 0 };
      day.minutes += num(s.minutes);
      day.count += 1;
      map.set(s.date, day);
    });
    return map;
  }

  function currentStreak(days) {
    var d = today();
    if (!days.has(toKey(d))) d = addDays(d, -1);
    var n = 0;
    while (days.has(toKey(d))) { n++; d = addDays(d, -1); }
    return n;
  }

  function bestStreak(days) {
    var best = 0, run = 0, prev = null;
    Array.from(days).sort().forEach(function (k) {
      run = prev && toKey(addDays(fromKey(prev), 1)) === k ? run + 1 : 1;
      best = Math.max(best, run);
      prev = k;
    });
    return best;
  }

  /* ---------- DOM (textContent: nada de HTML del usuario) ---------- */

  function el(tag, cls, content) {
    var node = document.createElement(tag);
    if (cls) node.className = cls;
    if (Array.isArray(content)) content.forEach(function (c) { if (c) node.appendChild(c); });
    else if (content !== undefined) node.textContent = content;
    return node;
  }

  function svg(tag, attrs, text) {
    var node = document.createElementNS(SVG_NS, tag);
    Object.keys(attrs || {}).forEach(function (k) { node.setAttribute(k, attrs[k]); });
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function button(cls, label, active, onClick) {
    var b = el('button', cls + (active ? ' est-active' : ''), label);
    b.type = 'button';
    b.setAttribute('aria-pressed', String(!!active));
    b.addEventListener('click', onClick);
    return b;
  }

  function segmented(options, selected, onPick, small) {
    return el('div', 'est-seg' + (small ? ' est-seg-sm' : ''), options.map(function (o) {
      return button('est-seg-btn', o[1], o[0] === selected, function () { onPick(o[0]); });
    }));
  }

  function kpis(items, extra) {
    return el('div', 'est-grid' + (extra ? ' ' + extra : ''), items.map(function (i) {
      return el('div', 'est-kpi', [el('span', 'est-kpi-value', i[0]), el('span', 'est-kpi-label', i[1])]);
    }));
  }

  function empty(icon, title, message) {
    return el('div', 'est-card est-empty', [
      el('span', 'est-empty-icon', icon), el('strong', '', title), el('p', '', message)
    ]);
  }

  function detailBox() {
    var box = el('div', 'est-detail');
    box.setAttribute('aria-live', 'polite');
    return box;
  }

  function fillDetail(box, title, lines) {
    box.textContent = '';
    box.appendChild(el('strong', '', title));
    lines.forEach(function (line) { box.appendChild(el('p', '', line)); });
  }

  /* ---------- Gráficas ---------- */

  function chart(height, label) {
    return svg('svg', {
      'class': 'est-svg', viewBox: '0 0 320 ' + height, width: '100%',
      role: 'img', 'aria-label': label
    });
  }

  function gradient(node, id, coords, stops) {
    var g = svg('linearGradient', {
      id: id, gradientUnits: 'userSpaceOnUse',
      x1: coords[0], y1: coords[1], x2: coords[2], y2: coords[3]
    });
    stops.forEach(function (s, i) {
      g.appendChild(svg('stop', { offset: i, 'stop-color': s[0], 'stop-opacity': s[1] }));
    });
    var defs = svg('defs');
    defs.appendChild(g);
    node.appendChild(defs);
  }

  function gridline(node, y, value) {
    node.appendChild(svg('line', { 'class': 'est-gridline', x1: 38, x2: 312, y1: y, y2: y }));
    node.appendChild(svg('text', { x: 33, y: y + 3, 'text-anchor': 'end' }, fmt(value)));
  }

  /* Toque, arrastre, ratón y flechas del teclado */
  function interact(node, count, indexAt, start, onSelect) {
    var current = start;
    function select(i) {
      current = Math.max(0, Math.min(count - 1, i));
      onSelect(current);
    }
    function fromEvent(ev) {
      var r = node.getBoundingClientRect();
      if (r.width) select(indexAt((ev.clientX - r.left) / r.width * 320));
    }
    node.addEventListener('pointerdown', fromEvent);
    node.addEventListener('pointermove', fromEvent);
    node.addEventListener('click', fromEvent);
    node.setAttribute('tabindex', '0');
    node.addEventListener('keydown', function (ev) {
      if (ev.key !== 'ArrowLeft' && ev.key !== 'ArrowRight') return;
      ev.preventDefault();
      select(current + (ev.key === 'ArrowLeft' ? -1 : 1));
    });
    select(start);
  }

  function lineChart(points, metric, box) {
    var node = chart(180, 'Evolución de ' + METRICS[metric][0]);
    var values = points.map(function (p) { return p[metric]; });
    var lo = Math.min.apply(null, values), hi = Math.max.apply(null, values);
    var margin = (hi - lo) * 0.2 || hi * 0.1 || 1;
    var min = Math.max(0, lo - margin), max = hi + margin;
    var n = points.length;
    function x(i) { return n === 1 ? 175 : 44 + i * 262 / (n - 1); }
    function y(v) { return 150 - (v - min) / (max - min) * 138; }

    gradient(node, 'est-area-fill', [0, 12, 0, 150], [['#8ff5cf', 0.4], ['#c9c2ff', 0]]);
    [min, (min + max) / 2, max].forEach(function (v) { gridline(node, y(v), v); });

    var path = points.map(function (p, i) { return (i ? 'L' : 'M') + x(i) + ' ' + y(p[metric]); }).join(' ');
    if (n > 1) {
      node.appendChild(svg('path', { d: path + ' L' + x(n - 1) + ' 150 L' + x(0) + ' 150 Z', fill: 'url(#est-area-fill)' }));
      node.appendChild(svg('path', { d: path, 'class': 'est-line' }));
    }
    var guide = svg('line', { 'class': 'est-guide', y1: 12, y2: 150 });
    node.appendChild(guide);
    var dots = points.map(function (p, i) {
      var dot = svg('circle', { 'class': 'est-dot', cx: x(i), cy: y(p[metric]), r: n > 30 ? 2.5 : 4.5 });
      node.appendChild(dot);
      return dot;
    });
    node.appendChild(svg('text', { x: x(0), y: 170, 'text-anchor': n === 1 ? 'middle' : 'start' }, shortDate(points[0].date)));
    if (n > 1) node.appendChild(svg('text', { x: x(n - 1), y: 170, 'text-anchor': 'end' }, shortDate(points[n - 1].date)));
    node.appendChild(svg('rect', { 'class': 'est-hit', x: 0, y: 0, width: 320, height: 180 }));

    var start = points.findIndex(function (p) { return p.id === state.point; });
    interact(node, n, function (px) {
      return n === 1 ? 0 : Math.round((px - 44) / 262 * (n - 1));
    }, start < 0 ? n - 1 : start, function (i) {
      var p = points[i];
      state.point = p.id;
      dots.forEach(function (d, j) { d.classList.toggle('est-selected', i === j); });
      guide.setAttribute('x1', x(i));
      guide.setAttribute('x2', x(i));
      fillDetail(box, longDate(p.date), p.entries.map(function (e) {
        return 'Peso ' + fmt(num(e.weight)) + ' kg · ' + fmt(num(e.reps)) + ' reps · ' +
          plural(num(e.sets), 'serie', 'series') + ' · Volumen ' + fmt(volume(e)) + ' kg';
      }));
    });
    return node;
  }

  /* bars: [{ value, label }] */
  function barChart(bars, label, showValues, selected, onSelect) {
    var node = chart(170, label);
    var max = Math.max.apply(null, bars.map(function (b) { return b.value; })) || 1;
    var slot = 274 / bars.length;
    gradient(node, 'est-bar-fill', [0, 14, 0, 142], [['#8ff5cf', 1], ['#c9c2ff', 1]]);
    [0, max].forEach(function (v) { gridline(node, 142 - v / max * 126, v); });

    var rects = bars.map(function (b, i) {
      var h = b.value ? Math.max(3, b.value / max * 126) : 2;
      var width = Math.min(22, slot * 0.7);
      var cx = 38 + slot * (i + 0.5);
      var rect = svg('rect', {
        'class': 'est-bar', x: cx - width / 2, y: 142 - h, width: width, height: h,
        rx: Math.min(4, width / 2), fill: b.value ? 'url(#est-bar-fill)' : '#343a41'
      });
      node.appendChild(rect);
      if (showValues && b.value) {
        node.appendChild(svg('text', { x: cx, y: 138 - h, 'text-anchor': 'middle' }, fmt(b.value)));
      }
      if (b.label) node.appendChild(svg('text', { x: cx, y: 158, 'text-anchor': 'middle' }, b.label));
      return rect;
    });

    if (onSelect) {
      node.appendChild(svg('rect', { 'class': 'est-hit', x: 0, y: 0, width: 320, height: 170 }));
      interact(node, bars.length, function (px) { return Math.floor((px - 38) / slot); }, selected, function (i) {
        rects.forEach(function (r, j) { r.classList.toggle('est-selected', i === j); });
        onSelect(i);
      });
    }
    return node;
  }

  /* ---------- Rutinas ---------- */

  function routineGroups() {
    var saved = new Map(read('app_routines').map(function (r) { return [String(r.id), r.name]; }));
    var groups = new Map();
    workouts().forEach(function (w) {
      var key = w.routineId != null && w.routineId !== '' ? String(w.routineId) : 'nombre:' + norm(w.routineName);
      var g = groups.get(key) || { key: key, sessions: [] };
      g.sessions.push(w);
      g.name = saved.get(key) || w.routineName || g.name || 'Rutina sin nombre';
      groups.set(key, g);
    });
    return Array.from(groups.values()).sort(function (a, b) { return b.sessions.length - a.sessions.length; });
  }

  function exerciseGroups(sessions) {
    var idByName = new Map();
    sessions.forEach(function (w) {
      exercisesOf(w).forEach(function (e) { if (e.exerciseId) idByName.set(norm(e.name), String(e.exerciseId)); });
    });
    var groups = new Map();
    sessions.forEach(function (w, index) {
      exercisesOf(w).forEach(function (e) {
        var id = e.exerciseId ? String(e.exerciseId) : idByName.get(norm(e.name));
        var key = id ? 'id:' + id : 'nombre:' + norm(e.name);
        var g = groups.get(key) || { key: key, points: [] };
        g.name = e.name || g.name || 'Ejercicio sin nombre';
        var pid = String(w.id != null ? w.id : index);
        var p = g.points[g.points.length - 1];
        if (!p || p.index !== index) {
          p = { id: pid, index: index, date: w.date, entries: [], weight: 0, volume: 0, reps: 0 };
          g.points.push(p);
        }
        p.entries.push(e);
        p.weight = Math.max(p.weight, num(e.weight));
        p.reps = Math.max(p.reps, num(e.reps));
        p.volume += volume(e);
        groups.set(key, g);
      });
    });
    return Array.from(groups.values());
  }

  function sessionTotal(w, fn) {
    return exercisesOf(w).reduce(function (sum, e) { return sum + fn(e); }, 0);
  }

  function routineKpis(sessions) {
    var first = sessions[0], last = sessions[sessions.length - 1];
    var volumes = sessions.map(function (w) { return sessionTotal(w, volume); });
    var best = Math.max.apply(null, volumes);
    var reps = function (e) { return num(e.reps) * num(e.sets); };
    var byReps = best === 0; // sin peso: comparamos repeticiones
    var a = byReps ? sessionTotal(first, reps) : volumes[0];
    var b = byReps ? sessionTotal(last, reps) : volumes[volumes.length - 1];
    var unit = byReps ? 'reps' : 'kg';
    var sign = b - a > 0 ? '+' : '';
    var change = '—', note = 'Cambio desde la 1.ª sesión';
    if (sessions.length > 1) {
      change = a ? sign + fmt((b - a) / a * 100) + ' %' : sign + fmt(b - a) + ' ' + unit;
      note = (byReps ? 'Reps totales' : 'Volumen') + ': ' + sign + fmt(b - a) + ' ' + unit + ' vs. la 1.ª';
    }
    return kpis([
      [fmt(sessions.length), 'Sesiones totales'],
      [fromKey(last.date).toLocaleDateString('es-ES', { day: 'numeric', month: 'short', year: '2-digit' }), 'Última vez'],
      [fmt(best) + ' kg', 'Mejor volumen de sesión'],
      [change, note]
    ]);
  }

  function renderRoutines() {
    view.appendChild(el('div', 'est-row', [
      el('span', 'est-label', 'Rutina recurrente a partir de'),
      segmented([[2, '2+'], [3, '3+'], [5, '5+']], state.threshold, function (v) {
        state.threshold = v;
        render();
      }, true)
    ]));

    var all = routineGroups();
    var groups = all.filter(function (g) { return g.sessions.length >= state.threshold; });
    if (!groups.length) {
      var top = all[0];
      var missing = top ? state.threshold - top.sessions.length : 0;
      view.appendChild(empty('🏋️', 'Todavía no hay rutinas recurrentes', top
        ? 'Tu rutina más frecuente, «' + top.name + '», lleva ' + plural(top.sessions.length, 'sesión', 'sesiones') +
          '. Te ' + (missing === 1 ? 'falta ' : 'faltan ') + missing + ' para llegar a ' + state.threshold + '.'
        : 'Registra ' + state.threshold + ' entrenamientos de una misma rutina y aquí verás tu progreso.'));
      return;
    }

    var group = groups.find(function (g) { return g.key === state.routine; }) || groups[0];
    state.routine = group.key;
    view.appendChild(el('div', 'est-chips', groups.map(function (g) {
      var chip = button('est-chip', undefined, g === group, function () {
        state.routine = g.key;
        state.exercise = state.metric = state.point = null;
        render();
      });
      chip.appendChild(el('strong', '', g.name));
      chip.appendChild(el('small', '', plural(g.sessions.length, 'sesión', 'sesiones')));
      return chip;
    })));
    view.appendChild(routineKpis(group.sessions));

    var exercises = exerciseGroups(group.sessions);
    if (!exercises.length) {
      view.appendChild(empty('📈', 'Sin ejercicios registrados', 'Añade ejercicios a tus entrenamientos para ver su evolución.'));
      return;
    }
    var exercise = exercises.find(function (e) { return e.key === state.exercise; }) || exercises[0];
    state.exercise = exercise.key;

    var select = el('select', 'est-select', exercises.map(function (e) {
      var option = el('option', '', e.name);
      option.value = e.key;
      return option;
    }));
    select.value = exercise.key;
    select.setAttribute('aria-label', 'Ejercicio');
    select.addEventListener('change', function () {
      state.exercise = select.value;
      state.metric = state.point = null;
      render();
    });

    var noWeight = exercise.points.every(function (p) { return p.weight === 0; });
    var metric = state.metric || (noWeight ? 'reps' : 'weight');
    var box = detailBox();
    view.appendChild(el('div', 'est-card', [
      el('h3', 'est-subtitle', 'Evolución por ejercicio'),
      select,
      segmented(Object.keys(METRICS).map(function (k) { return [k, METRICS[k][0]]; }), metric, function (v) {
        state.metric = v;
        render();
      }),
      noWeight ? el('p', 'est-hint', 'Este ejercicio no tiene peso registrado: la métrica Reps muestra mejor tu progreso.') : null,
      lineChart(exercise.points, metric, box),
      box
    ]));
  }

  /* ---------- Meditación ---------- */

  function renderMeditation() {
    var days = meditationByDay();
    if (!days.size) {
      view.appendChild(empty('🧘', 'Aún no hay meditaciones', 'Completa tu primera sesión y aquí aparecerán tus rachas y minutos.'));
      return;
    }
    var keys = new Set(days.keys());
    var total = 0;
    days.forEach(function (d) { total += d.minutes; });

    view.appendChild(segmented([[7, '7 días'], [30, '30 días']], state.range, function (v) {
      state.range = v;
      render();
    }));
    view.appendChild(kpis([
      [plural(currentStreak(keys), 'día', 'días'), 'Racha actual'],
      [plural(bestStreak(keys), 'día', 'días'), 'Racha máxima'],
      [fmt(total) + ' min', 'Total acumulado'],
      [fmt(days.size), 'Días meditados']
    ]));

    var dates = [];
    for (var i = state.range - 1; i >= 0; i--) dates.push(toKey(addDays(today(), -i)));
    var bars = dates.map(function (k, i) {
      var show = state.range === 7 || (dates.length - 1 - i) % 7 === 0;
      return { value: days.has(k) ? days.get(k).minutes : 0, label: show ? shortDate(k) : '' };
    });
    var start = dates.indexOf(state.medDay);
    var box = detailBox();
    var graph = barChart(bars, 'Minutos meditados por día', false, start < 0 ? dates.length - 1 : start, function (idx) {
      state.medDay = dates[idx];
      var d = days.get(dates[idx]) || { minutes: 0, count: 0 };
      fillDetail(box, longDate(dates[idx]), [fmt(d.minutes) + ' min · ' + plural(d.count, 'sesión', 'sesiones')]);
    });
    view.appendChild(el('div', 'est-card', [el('h3', 'est-subtitle', 'Minutos por día'), graph, box]));
  }

  /* ---------- Constancia ---------- */

  function renderConsistency() {
    var list = workouts();
    var med = meditationByDay();
    var gym = new Map();
    list.forEach(function (w) {
      if (!gym.has(w.date)) gym.set(w.date, []);
      gym.get(w.date).push(w);
    });

    var now = today(), todayKey = toKey(now);
    var month = state.month || new Date(now.getFullYear(), now.getMonth(), 1);
    var year = month.getFullYear(), m = month.getMonth();
    var length = new Date(year, m + 1, 0).getDate();
    var dates = [], gymDays = 0, activeDays = 0;
    for (var d = 1; d <= length; d++) {
      var key = toKey(new Date(year, m, d));
      dates.push(key);
      if (gym.has(key)) gymDays++;
      if (gym.has(key) || med.has(key)) activeDays++;
    }

    if (!list.length && !med.size) {
      view.appendChild(empty('🗓️', 'Tu constancia empieza hoy', 'Registra un entreno o una meditación y verás cómo se llena el calendario.'));
    }
    view.appendChild(kpis([
      [fmt(gymDays), 'Días entrenados (mes)'],
      [fmt(activeDays), 'Días activos (mes)'],
      [plural(currentStreak(new Set(gym.keys())), 'día', 'días'), 'Racha de entreno']
    ], 'est-grid-3'));

    function move(step) {
      state.month = new Date(year, m + step, 1);
      state.calDay = null;
      render();
    }
    var prev = button('est-arrow', '‹', false, function () { move(-1); });
    var next = button('est-arrow', '›', false, function () { move(1); });
    prev.setAttribute('aria-label', 'Mes anterior');
    next.setAttribute('aria-label', 'Mes siguiente');
    next.disabled = year === now.getFullYear() && m === now.getMonth();

    var selected = dates.indexOf(state.calDay) >= 0 ? state.calDay
      : (dates.indexOf(todayKey) >= 0 ? todayKey : dates[0]);
    var box = detailBox();
    var cells = [];

    function showDay(k) {
      state.calDay = k;
      cells.forEach(function (c) {
        c.classList.toggle('est-selected', c.dataset.date === k);
        c.setAttribute('aria-pressed', String(c.dataset.date === k));
      });
      var lines = (gym.get(k) || []).map(function (w) {
        return '🏋️ ' + (w.routineName || 'Entreno') + ' · ' + plural(exercisesOf(w).length, 'ejercicio', 'ejercicios');
      });
      var session = med.get(k);
      if (session) lines.push('🧘 ' + fmt(session.minutes) + ' min en ' + plural(session.count, 'sesión', 'sesiones'));
      fillDetail(box, longDate(k), lines.length ? lines : ['Sin registro este día.']);
    }

    var grid = el('div', 'est-cal', ['L', 'M', 'X', 'J', 'V', 'S', 'D'].map(function (w) {
      return el('span', 'est-weekday', w);
    }));
    for (var i = 0; i < (month.getDay() + 6) % 7; i++) grid.appendChild(el('span'));
    dates.forEach(function (k, idx) {
      var type = gym.has(k) && med.has(k) ? 'est-both' : gym.has(k) ? 'est-gym' : med.has(k) ? 'est-med' : '';
      var cls = 'est-day ' + type + (k === todayKey ? ' est-today' : '') + (k > todayKey ? ' est-future' : '');
      var cell = button(cls, String(idx + 1), false, function () { showDay(k); });
      cell.dataset.date = k;
      var what = { 'est-both': 'entreno y meditación', 'est-gym': 'entreno', 'est-med': 'meditación' }[type] || 'sin registro';
      cell.setAttribute('aria-label', longDate(k) + ': ' + what);
      cells.push(cell);
      grid.appendChild(cell);
    });
    showDay(selected);

    var legend = el('div', 'est-legend', [
      ['est-gym', 'Solo entreno'], ['est-med', 'Solo meditación'], ['est-both', 'Ambos'], ['est-none', 'Sin registro']
    ].map(function (l) {
      return el('span', '', [el('i', 'est-swatch ' + l[0]), document.createTextNode(l[1])]);
    }));

    view.appendChild(el('div', 'est-card', [
      el('div', 'est-cal-head', [
        prev,
        el('span', 'est-month', month.toLocaleDateString('es-ES', { month: 'long', year: 'numeric' })),
        next
      ]),
      grid, legend, box
    ]));

    var thisWeek = monday(now);
    var weeks = [];
    for (var w = 7; w >= 0; w--) {
      var from = addDays(thisWeek, -7 * w);
      var lo = toKey(from), hi = toKey(addDays(from, 6));
      weeks.push({
        label: shortDate(lo),
        value: list.filter(function (x) { return x.date >= lo && x.date <= hi; }).length
      });
    }
    var any = weeks.some(function (x) { return x.value; });
    view.appendChild(el('div', 'est-card', [
      el('h3', 'est-subtitle', 'Entrenos por semana'),
      el('span', 'est-label', 'Últimas 8 semanas (fecha del lunes)'),
      any ? barChart(weeks, 'Entrenos en las últimas 8 semanas: ' + weeks.map(function (x) {
        return 'semana del ' + x.label + ', ' + x.value;
      }).join('; '), true, 0, null) : el('p', 'est-hint', 'Sin entrenos en este periodo. ¡El próximo cuenta!')
    ]));
  }

  /* ---------- Arranque ---------- */

  function render() {
    pills.forEach(function (p) {
      var active = p.dataset.tab === state.tab;
      p.classList.toggle('est-active', active);
      p.setAttribute('aria-pressed', String(active));
    });
    view.textContent = '';
    if (state.tab === 'meditacion') renderMeditation();
    else if (state.tab === 'constancia') renderConsistency();
    else renderRoutines();
  }

  var pending = null;
  function refresh() {
    clearTimeout(pending);
    pending = setTimeout(render, 0);
  }

  function init() {
    var section = document.getElementById('tab-estadisticas');
    if (!section) return;
    try {
      var stored = sessionStorage.getItem(UI_KEY);
      if (TABS.some(function (t) { return t[0] === stored; })) state.tab = stored;
    } catch (e) { /* almacenamiento no disponible */ }

    pills = TABS.map(function (t) {
      var pill = button('est-pill', t[1], false, function () {
        state.tab = t[0];
        try { sessionStorage.setItem(UI_KEY, t[0]); } catch (e) { /* opcional */ }
        render();
      });
      pill.dataset.tab = t[0];
      return pill;
    });
    view = el('div', 'est-view');
    root = el('div', 'est-root', [el('h2', 'est-title', 'Estadísticas'), el('div', 'est-pills', pills), view]);
    section.textContent = '';
    section.appendChild(root);
    render();

    ['app:meditation-updated', 'app:workouts-updated'].forEach(function (name) {
      window.addEventListener(name, refresh);
      document.addEventListener(name, refresh);
    });
    window.addEventListener('storage', refresh);
    // Recalcula al volver a la app (p. ej. si ha cambiado el día) o al abrir la pestaña
    document.addEventListener('visibilitychange', function () { if (!document.hidden) refresh(); });
    new MutationObserver(refresh).observe(section, { attributes: true, attributeFilter: ['class', 'hidden', 'style'] });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
