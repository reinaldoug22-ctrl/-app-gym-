/* Módulo de Rutinas y registro rápido de entrenamientos */
(function () {
  'use strict';

  var KEY_ROUTINES = 'app_routines';
  var KEY_WORKOUTS = 'app_workouts';

  var root = null;
  var state = {
    view: 'routines',      // routines | history | form | train
    form: null,
    train: null,
    confirmDelete: null,   // id de la tarjeta pendiente de confirmar
    confirmExit: false
  };
  var toastTimer = null;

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
    return isNaN(n) ? 1 : Math.max(1, Math.round(n));
  }

  function plural(n, one, many) { return n + ' ' + (n === 1 ? one : many); }

  function summary(ex) {
    return fmt(ex.weight) + ' kg × ' + ex.reps + ' × ' + ex.sets;
  }

  /* Crea elementos. El texto siempre entra como textContent: sin innerHTML. */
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
      return Array.isArray(data) ? data : null; // null = datos dañados
    } catch (e) {
      return null;
    }
  }

  function read(key) {
    return (readRaw(key) || []).filter(function (item) {
      return item && typeof item === 'object' && Array.isArray(item.exercises);
    });
  }

  // Nunca sobrescribe datos que no se han podido leer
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

  /* ---------- Navegación ---------- */
  function go(view) {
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

  function render() {
    var content;
    if (state.view === 'form') content = renderForm();
    else if (state.view === 'train') content = renderTrain();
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
        return h('article', { class: 'rut-card' },
          h('h3', { class: 'rut-card-title', text: routine.name }),
          h('p', {
            class: 'rut-muted',
            text: plural(routine.exercises.length, 'ejercicio', 'ejercicios') + ' · ' +
              (last ? 'Última vez: ' + formatDate(last.date) : 'Sin estrenar')
          }),
          button('Entrenar', 'rut-btn-primary rut-btn-block rut-btn-big',
            function () { openTrain(routine.id); }),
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

  function findRoutine(id) {
    return read(KEY_ROUTINES).filter(function (r) { return r.id === id; })[0];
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
  var FIELDS = [
    { key: 'weight', label: 'Peso (kg)', step: 2.5, mode: 'decimal' },
    { key: 'reps', label: 'Repeticiones', step: 1, mode: 'numeric' },
    { key: 'sets', label: 'Series', step: 1, mode: 'numeric' }
  ];

  function stepper(exercise, field, onChange) {
    var input = h('input', {
      class: 'rut-step-input',
      type: 'text',
      inputmode: field.mode,
      autocomplete: 'off',
      'aria-label': field.label,
      value: inputValue(exercise[field.key]),
      onfocus: function () { input.select(); },
      oninput: function () {
        exercise[field.key] = clean(field.key, input.value);
        onChange();
      },
      onblur: function () { input.value = inputValue(exercise[field.key]); }
    });

    function bump(direction) {
      exercise[field.key] = clean(field.key, exercise[field.key] + direction * field.step);
      input.value = inputValue(exercise[field.key]);
      onChange();
    }

    return h('div', { class: 'rut-stepper' },
      h('span', { class: 'rut-label', text: field.label }),
      h('div', { class: 'rut-step-controls' },
        button('−', 'rut-step-btn', function () { bump(-1); },
          { 'aria-label': 'Restar ' + field.label }),
        input,
        button('+', 'rut-step-btn', function () { bump(1); },
          { 'aria-label': 'Sumar ' + field.label })));
  }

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

  function blankExercise() {
    return { id: uid(), name: '', weight: 0, reps: 10, sets: 3 };
  }

  function showError(el, message) {
    el.textContent = message;
    el.hidden = false;
    el.scrollIntoView({ block: 'center' });
  }

  function backBar(title, onBack, isDirty) {
    var btn = button('← Volver', 'rut-btn-ghost rut-back', function () {
      if (isDirty() && !state.confirmExit) {
        state.confirmExit = true;
        btn.textContent = '¿Salir sin guardar?';
        btn.classList.add('rut-text-danger');
        setTimeout(function () {
          state.confirmExit = false;
          btn.textContent = '← Volver';
          btn.classList.remove('rut-text-danger');
        }, 3000);
        return;
      }
      onBack();
    });
    return h('div', { class: 'rut-header' },
      btn,
      h('h2', { class: 'rut-title', text: title }));
  }

  /* ---------- Formulario de rutina ---------- */
  function openForm(id) {
    var routine = id ? findRoutine(id) : null;
    var form = routine
      ? JSON.parse(JSON.stringify(routine))
      : { id: null, name: '', exercises: [blankExercise()] };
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
      h('label', { class: 'rut-card rut-field' },
        h('span', { class: 'rut-label', text: 'Nombre de la rutina' }),
        nameInput(form, 'Ej. Pierna, Empuje…', 'Nombre de la rutina')),
      form.exercises.map(function (ex, i) {
        return h('div', { class: 'rut-card' },
          h('div', { class: 'rut-row' },
            h('span', { class: 'rut-label', text: 'Ejercicio ' + (i + 1) }),
            button('Quitar', 'rut-btn-ghost rut-btn-small rut-text-danger', function () {
              form.exercises.splice(i, 1);
              render();
            })),
          nameInput(ex, 'Ej. Sentadilla', 'Nombre del ejercicio'),
          FIELDS.map(function (f) { return stepper(ex, f, function () {}); }));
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
      exercises: form.exercises.map(function (ex) {
        return {
          id: ex.id || uid(),
          name: ex.name.trim(),
          weight: clean('weight', ex.weight),
          reps: clean('reps', ex.reps),
          sets: clean('sets', ex.sets)
        };
      })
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

  /* ---------- Entrenar ahora ---------- */
  function openTrain(routineId) {
    var routine = findRoutine(routineId);
    if (!routine) return;
    var sessions = sessionsOf(routineId);

    var exercises = routine.exercises.map(function (base) {
      // Aparición más reciente de este ejercicio en esta rutina
      var previous = null;
      for (var i = 0; i < sessions.length && !previous; i++) {
        previous = sessions[i].exercises.filter(function (e) {
          return e.exerciseId === base.id;
        })[0] || null;
      }
      var source = previous || base;
      return {
        exerciseId: base.id,
        name: base.name,
        weight: clean('weight', source.weight),
        reps: clean('reps', source.reps),
        sets: clean('sets', source.sets),
        previous: previous,
        extra: false
      };
    });

    state.train = {
      routineId: routine.id,
      routineName: routine.name,
      date: localDate(),
      updateBase: true,
      exercises: exercises,
      dirty: false,
      saving: false
    };
    go('train');
  }

  function renderTrain() {
    var train = state.train;
    var error = h('p', { class: 'rut-error', role: 'alert', hidden: true });

    return h('div', { class: 'rut-list' },
      backBar('Entrenar ahora',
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
          exerciseId: ex.id, name: '', weight: 0, reps: 10, sets: 3,
          previous: null, extra: true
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
        saveWorkout(error);
      }));
  }

  function renderTrainExercise(ex, index) {
    var train = state.train;
    var badge = h('span', { class: 'rut-badge', text: '¡Subiste!' });
    var card = h('div', { class: 'rut-card' });

    function refresh() {
      var up = !!ex.previous &&
        (ex.weight > Number(ex.previous.weight) || ex.reps > Number(ex.previous.reps));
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
    FIELDS.forEach(function (f) { card.appendChild(stepper(ex, f, changed)); });
    refresh();
    return card;
  }

  function saveWorkout(error) {
    var train = state.train;
    if (train.saving) return;
    if (!train.date) return showError(error, 'Elige la fecha del entrenamiento.');
    if (train.date > localDate()) return showError(error, 'La fecha no puede ser futura.');
    if (!train.exercises.length) return showError(error, 'Añade al menos un ejercicio.');
    if (train.exercises.some(function (ex) { return !ex.name.trim(); })) {
      return showError(error, 'Ponle nombre al ejercicio extra o quítalo.');
    }

    var workout = {
      id: uid(),
      routineId: train.routineId,
      routineName: train.routineName,
      date: train.date,
      performedAt: new Date().toISOString(),
      exercises: train.exercises.map(function (ex) {
        return {
          exerciseId: ex.exerciseId,
          name: ex.name.trim(),
          weight: clean('weight', ex.weight),
          reps: clean('reps', ex.reps),
          sets: clean('sets', ex.sets)
        };
      })
    };

    // Un entreno antiguo no pisa los valores base si ya hay uno más reciente
    var isLatest = !sessionsOf(train.routineId).some(function (w) { return w.date > workout.date; });

    train.saving = true;
    var workouts = read(KEY_WORKOUTS);
    workouts.push(workout);
    if (!write(KEY_WORKOUTS, workouts)) {
      train.saving = false;
      return;
    }

    if (train.updateBase && isLatest) updateBaseValues(workout);

    go('routines');
    toast('¡Entrenamiento guardado!');
  }

  // Los ejercicios extra no se añaden: solo se actualizan los que ya están
  function updateBaseValues(workout) {
    var routines = read(KEY_ROUTINES);
    var routine = routines.filter(function (r) { return r.id === workout.routineId; })[0];
    if (!routine) return;
    routine.exercises.forEach(function (base) {
      var done = workout.exercises.filter(function (e) { return e.exerciseId === base.id; })[0];
      if (!done) return;
      base.weight = done.weight;
      base.reps = done.reps;
      base.sets = done.sets;
    });
    write(KEY_ROUTINES, routines);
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
      var volume = w.exercises.reduce(function (total, ex) {
        return total + (Number(ex.weight) || 0) * (Number(ex.reps) || 0) * (Number(ex.sets) || 0);
      }, 0);

      return h('article', { class: 'rut-card' },
        h('div', { class: 'rut-row' },
          h('h3', { class: 'rut-card-title', text: w.routineName }),
          h('span', { class: 'rut-date', text: formatDate(w.date) })),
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

    // Sincroniza si los datos cambian en otra pestaña del navegador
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
