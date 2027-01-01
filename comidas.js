(function () {
  'use strict';

  /* ========== Constantes ========== */
  const KEYS = { meals: 'app_meals', plans: 'app_meal_plans', goals: 'app_macro_goals', profile: 'app_macro_profile' };
  const DAYS = ['Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado', 'Domingo'];
  const SHORT = ['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom'];
  const MACROS = [
    { key: 'calories', label: 'Calorías', unit: 'kcal' },
    { key: 'protein', label: 'Proteína', unit: 'g' },
    { key: 'carbs', label: 'Carbohidratos', unit: 'g' },
    { key: 'fat', label: 'Grasas', unit: 'g' }
  ];
  const ACTIVITY = [
    ['1.2', 'Sedentario (oficina, poco ejercicio) × 1.2'],
    ['1.375', 'Actividad ligera (1-3 días/semana) × 1.375'],
    ['1.55', 'Actividad moderada (3-5 días/semana) × 1.55'],
    ['1.725', 'Actividad alta (6-7 días o trabajo físico) × 1.725']
  ];
  const PREFIX = 'GYMCOM:';
  const HASH = '#compartir=';
  const MAX_IMPORT = 1000000;

  const state = {
    tab: 'notas',
    query: '',
    draft: null,          // editor abierto
    draftOriginal: '',
    confirmDelete: null,
    day: DAYS[(new Date().getDay() + 6) % 7],
    panel: null,          // 'picker' | 'copy'
    pickerQuery: ''
  };

  let root = null;
  let view = null;
  let modal = null;
  let toastTimer = null;
  let ownWrite = false;

  /* ========== Utilidades ========== */
  function h(tag, attrs, ...children) {
    const el = document.createElement(tag);
    Object.entries(attrs || {}).forEach(([k, v]) => {
      if (v === null || v === undefined || v === false) return;
      if (k === 'class') el.className = v;
      else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
      else if (k === 'value') el.value = v;
      else if (k === 'checked') el.checked = !!v;
      else el.setAttribute(k, v === true ? '' : v);
    });
    children.flat(Infinity).forEach((c) => {
      if (c === null || c === undefined || c === false) return;
      el.appendChild(c instanceof Node ? c : document.createTextNode(String(c)));
    });
    return el;
  }

  const btn = (text, cls, onclick, extra) =>
    h('button', Object.assign({ type: 'button', class: 'com-btn ' + (cls || ''), onclick }, extra), text);

  const uid = () => 'm' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);

  // Acepta coma decimal (teclados en español)
  function num(value) {
    const n = parseFloat(String(value === undefined || value === null ? '' : value).trim().replace(',', '.'));
    return Number.isFinite(n) ? n : 0;
  }
  const macroNum = (v) => Math.min(100000, Math.max(0, Math.round(num(v) * 10) / 10));
  const fmt = (n) => String(Math.round(n * 10) / 10).replace('.', ',');

  const fold = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  const slug = (s) => fold(s).replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'sin-titulo';

  /* ========== Almacenamiento ========== */
  function read(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      if (raw === null) return fallback;
      const data = JSON.parse(raw);
      return data === null ? fallback : data;
    } catch (e) {
      return fallback;
    }
  }

  function write(key, value) {
    try {
      // No sobrescribir datos que no se pueden leer
      const raw = localStorage.getItem(key);
      if (raw !== null) {
        try { JSON.parse(raw); } catch (e) {
          toast('Los datos guardados en "' + key + '" están dañados. No se han sobrescrito.', true);
          return false;
        }
      }
      localStorage.setItem(key, JSON.stringify(value));
    } catch (e) {
      toast('No se pudo guardar. Puede que el almacenamiento esté lleno o bloqueado.', true);
      return false;
    }
    ownWrite = true;
    try { window.dispatchEvent(new CustomEvent('app:meals-updated')); } finally { ownWrite = false; }
    return true;
  }

  function getMeals() {
    const list = read(KEYS.meals, []);
    return Array.isArray(list) ? list.filter((m) => m && typeof m.id === 'string') : [];
  }
  const mealMap = () => new Map(getMeals().map((m) => [m.id, m]));

  function getPlans() {
    const list = read(KEYS.plans, []);
    return Array.isArray(list) ? list.filter((p) => p && DAYS.includes(p.day) && Array.isArray(p.mealIds)) : [];
  }
  function dayIds(day) {
    const map = mealMap();
    const record = getPlans().find((p) => p.day === day);
    return record ? record.mealIds.filter((id) => map.has(id)) : [];
  }
  function withDay(plans, day, mealIds) {
    const existing = plans.find((p) => p.day === day);
    if (existing) existing.mealIds = mealIds;
    else plans.push({ id: uid(), day, mealIds });
    return plans;
  }
  const setDay = (day, mealIds) => write(KEYS.plans, withDay(getPlans(), day, mealIds));

  function getGoals() {
    const g = read(KEYS.goals, null);
    return g && num(g.calories) > 0 ? g : null;
  }

  function totals(meals) {
    return meals.reduce((t, m) => {
      MACROS.forEach(({ key }) => { t[key] += num(m[key]); });
      return t;
    }, { calories: 0, protein: 0, carbs: 0, fat: 0 });
  }

  /* ========== Avisos, portapapeles y descargas ========== */
  function toast(message, isError) {
    let el = document.querySelector('.com-toast');
    if (!el) {
      el = h('div', { role: 'status', 'aria-live': 'polite' });
      document.body.appendChild(el);
    }
    el.className = 'com-toast com-toast-show' + (isError ? ' com-toast-error' : '');
    el.textContent = message;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove('com-toast-show'), 3800);
  }

  async function copyText(text) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch (e) {
      const area = h('textarea', { class: 'com-offscreen', readonly: true, value: text });
      document.body.appendChild(area);
      area.select();
      let ok = false;
      try { ok = document.execCommand('copy'); } catch (err) { ok = false; }
      area.remove();
      return ok;
    }
  }

  function download(filename, text) {
    const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
    const a = h('a', { href: url, download: filename });
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
  }

  /* ========== Modal ========== */
  function closeModal() {
    if (!modal) return;
    const { el, onClose } = modal;
    modal = null;
    el.remove();
    if (onClose) onClose();
  }

  function openModal(title, body, onClose) {
    closeModal();
    const sheet = h('div', { class: 'com-sheet', role: 'dialog', 'aria-modal': 'true', 'aria-label': title, tabindex: '-1' },
      h('div', { class: 'com-sheet-head' },
        h('h3', { class: 'com-sheet-title' }, title),
        btn('×', 'com-icon-btn', closeModal, { 'aria-label': 'Cerrar' })),
      body);
    const el = h('div', { class: 'com-overlay', onclick: (e) => { if (e.target === el) closeModal(); } }, sheet);
    document.body.appendChild(el);
    modal = { el, onClose };
    sheet.focus();
  }

  /* ========== Codificación ========== */
  function encodePayload(data) {
    const bytes = new TextEncoder().encode(JSON.stringify(data));
    let bin = '';
    for (let i = 0; i < bytes.length; i += 0x8000) {
      bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    }
    return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }

  function decodePayload(text) {
    const b64 = text.replace(/-/g, '+').replace(/_/g, '/');
    const bin = atob(b64 + '='.repeat((4 - (b64.length % 4)) % 4));
    const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  }

  function parseImport(input) {
    const text = String(input || '').replace(/^\uFEFF/, '').trim();
    if (!text) throw new Error('Pega un enlace, un código o un JSON, o elige un archivo.');
    if (text.length > MAX_IMPORT) throw new Error('El contenido es demasiado grande para importarlo.');
    let data;
    try {
      if (text.startsWith('{')) {
        data = JSON.parse(text);
      } else {
        let rest;
        if (text.includes(HASH)) rest = text.slice(text.indexOf(HASH) + HASH.length);
        else if (text.includes(PREFIX)) rest = text.slice(text.indexOf(PREFIX) + PREFIX.length);
        else throw new Error('sin formato');
        rest = rest.trim();
        const joined = rest.replace(/\s+/g, ''); // códigos partidos en varias líneas
        const payload = /^[A-Za-z0-9_-]+$/.test(joined) ? joined : (rest.match(/^[A-Za-z0-9_-]+/) || [''])[0];
        try {
          data = decodePayload(payload);
        } catch (e) {
          data = decodePayload((rest.match(/^[A-Za-z0-9_-]+/) || [''])[0]);
        }
      }
    } catch (e) {
      throw new Error('El enlace, código o archivo está incompleto o no es válido. Pide que te lo envíen de nuevo.');
    }
    return validate(data);
  }

  function validate(data) {
    const fail = () => { throw new Error('El contenido no tiene el formato de comidas esperado.'); };
    if (!data || typeof data !== 'object') fail();
    if (data.v !== 1) throw new Error('Versión no compatible. Actualiza la app y vuelve a intentarlo.');
    if (!['meal', 'day', 'week'].includes(data.type)) fail();
    if (!Array.isArray(data.meals) || !data.meals.length || data.meals.length > 500) fail();

    const ids = new Set();
    const meals = data.meals.map((m) => {
      if (!m || typeof m.id !== 'string' || typeof m.title !== 'string' || ids.has(m.id)) fail();
      ids.add(m.id);
      const clean = {
        id: m.id,
        title: m.title.slice(0, 200),
        notes: typeof m.notes === 'string' ? m.notes.slice(0, 20000) : ''
      };
      MACROS.forEach(({ key }) => {
        const n = Number(m[key] === undefined ? 0 : m[key]);
        if (!Number.isFinite(n) || n < 0) fail();
        clean[key] = macroNum(n);
      });
      return clean;
    });

    let plans = [];
    if (data.type !== 'meal') {
      if (!Array.isArray(data.plans) || !data.plans.length || data.plans.length > 7) fail();
      if (data.type === 'day' && data.plans.length !== 1) fail();
      const seen = new Set();
      plans = data.plans.map((p) => {
        if (!p || !DAYS.includes(p.day) || seen.has(p.day) || !Array.isArray(p.mealIds) || p.mealIds.length > 100) fail();
        if (!p.mealIds.every((id) => ids.has(id))) fail();
        seen.add(p.day);
        return { day: p.day, mealIds: p.mealIds.slice() };
      });
    }
    return { v: 1, type: data.type, meals, plans };
  }

  /* ========== Compartir ========== */
  function buildPackage(type, ref) {
    const map = mealMap();
    const shortIds = new Map();
    const meals = [];
    const add = (id) => {
      if (!shortIds.has(id)) {
        const m = map.get(id);
        const short = 'm' + (meals.length + 1);
        shortIds.set(id, short);
        meals.push({
          id: short, title: String(m.title || ''), notes: String(m.notes || ''),
          calories: num(m.calories), protein: num(m.protein), carbs: num(m.carbs), fat: num(m.fat)
        });
      }
      return shortIds.get(id);
    };
    if (type === 'meal') {
      if (!map.has(ref)) return null;
      add(ref);
      return { v: 1, type, meals };
    }
    const days = type === 'day' ? [ref] : DAYS;
    const plans = days.map((day) => ({ day, mealIds: dayIds(day).map(add) })).filter((p) => p.mealIds.length);
    return plans.length ? { v: 1, type, meals, plans } : null;
  }

  const macroLine = (m) =>
    '🔥 ' + fmt(num(m.calories)) + ' kcal · P ' + fmt(num(m.protein)) + ' g · C ' + fmt(num(m.carbs)) + ' g · G ' + fmt(num(m.fat)) + ' g';

  function summaryText(pack) {
    const block = (m) => ['🍽️ ' + (m.title || 'Sin título'), macroLine(m), m.notes.trim()].filter(Boolean).join('\n');
    if (pack.type === 'meal') return block(pack.meals[0]);
    const map = new Map(pack.meals.map((m) => [m.id, m]));
    const out = [pack.type === 'day' ? '📅 Menú del ' + pack.plans[0].day.toLowerCase() : '📅 Menú semanal'];
    pack.plans.forEach((p) => {
      const meals = p.mealIds.map((id) => map.get(id));
      out.push('', '— ' + p.day.toUpperCase() + ' —');
      meals.forEach((m) => out.push('• ' + (m.title || 'Sin título') + ' (' + fmt(m.calories) + ' kcal)'));
      out.push('Total: ' + macroLine(totals(meals)));
    });
    out.push('', '📝 Recetas e ingredientes');
    pack.meals.forEach((m) => out.push('', block(m)));
    return out.join('\n');
  }

  function openShare(type, ref) {
    const pack = buildPackage(type, ref);
    if (!pack) {
      toast(type === 'week' ? 'Tu semana está vacía: añade alguna comida primero.' : 'No hay comidas que compartir en este día.', true);
      return;
    }
    const payload = encodePayload(pack);
    const link = window.location.origin + window.location.pathname + HASH + payload;
    const filename = type === 'meal' ? 'comida-' + slug(pack.meals[0].title) + '.json'
      : type === 'day' ? 'plan-' + slug(ref) + '.json' : 'plan-semanal.json';
    const manual = h('textarea', { class: 'com-input com-textarea com-manual', readonly: true, hidden: true });

    const copy = async (text, okMessage) => {
      if (await copyText(text)) { toast(okMessage); return; }
      manual.hidden = false;
      manual.value = text;
      manual.select();
      toast('Mantén pulsado el texto para copiarlo.', true);
    };

    const shareLink = async () => {
      if (navigator.share) {
        try {
          await navigator.share({ title: 'Comidas del gimnasio', url: link });
          return;
        } catch (e) {
          if (e && e.name === 'AbortError') return;
        }
      }
      copy(link, 'Enlace copiado');
    };

    const what = type === 'meal' ? '“' + (pack.meals[0].title || 'Sin título') + '”'
      : (type === 'day' ? 'Plan del ' + ref.toLowerCase() : 'Plan semanal') + ' · ' + pack.meals.length + ' comida(s) distinta(s)';

    openModal('Compartir', h('div', { class: 'com-stack' },
      h('p', { class: 'com-muted' }, what),
      link.length > 4000 && h('div', { class: 'com-warn' },
        'El enlace es muy largo y algunas apps pueden cortarlo. Mejor usa “Descargar archivo .json” o “Copiar código”.'),
      btn('🔗 Compartir enlace', 'com-primary com-block', shareLink),
      btn('📋 Copiar código', 'com-block', () => copy(PREFIX + payload, 'Código copiado')),
      btn('💾 Descargar archivo .json', 'com-block', () => { download(filename, JSON.stringify(pack)); toast('Descargando ' + filename); }),
      btn('💬 Copiar resumen legible', 'com-block', () => copy(summaryText(pack), 'Resumen copiado')),
      manual));
  }

  /* ========== Importar ========== */
  function openImport() {
    const error = h('div', { class: 'com-warn', role: 'alert', hidden: true });
    const area = h('textarea', {
      class: 'com-input com-textarea', rows: '5', 'aria-label': 'Enlace, código o JSON',
      placeholder: 'Pega aquí el enlace, el código GYMCOM:… o el JSON'
    });
    const attempt = (text) => {
      try {
        openPreview(parseImport(text));
      } catch (e) {
        error.hidden = false;
        error.textContent = e.message;
      }
    };
    const file = h('input', {
      type: 'file', accept: '.json,application/json,text/plain', class: 'com-offscreen',
      onchange: () => {
        const f = file.files && file.files[0];
        file.value = '';
        if (!f) return;
        if (f.size > MAX_IMPORT) { error.hidden = false; error.textContent = 'El archivo es demasiado grande.'; return; }
        const reader = new FileReader();
        reader.onload = () => attempt(reader.result);
        reader.onerror = () => { error.hidden = false; error.textContent = 'No se pudo leer el archivo.'; };
        reader.readAsText(f);
      }
    });
    openModal('Importar', h('div', { class: 'com-stack' },
      area,
      error,
      btn('Previsualizar', 'com-primary com-block', () => attempt(area.value)),
      h('div', { class: 'com-divider' }, 'o'),
      btn('📂 Elegir archivo .json', 'com-block', () => file.click()),
      file));
  }

  const signature = (m) => {
    const norm = (s) => String(s || '').normalize('NFC').toLowerCase().replace(/\s+/g, ' ').trim();
    return JSON.stringify([norm(m.title), ...MACROS.map(({ key }) => macroNum(m[key])), norm(m.notes)]);
  };

  function openPreview(pack, onClose) {
    const map = new Map(pack.meals.map((m) => [m.id, m]));
    const known = new Set(getMeals().map(signature));
    const repeated = pack.meals.filter((m) => known.has(signature(m))).length;
    const heading = pack.type === 'meal' ? 'Una comida'
      : pack.type === 'day' ? 'Plan del ' + pack.plans[0].day.toLowerCase()
        : 'Plan semanal: ' + pack.plans.map((p) => p.day).join(', ');

    const reuse = h('input', { type: 'checkbox', checked: true });
    let mode = 'add';
    const modeRadio = (value, label) => h('label', { class: 'com-check' },
      h('input', { type: 'radio', name: 'com-mode', checked: value === mode, onchange: () => { mode = value; } }),
      h('span', null, label));

    const planBlocks = pack.plans.map((p) => {
      const meals = p.mealIds.map((id) => map.get(id));
      return h('div', { class: 'com-summary' },
        h('strong', null, p.day),
        meals.length ? h('ul', { class: 'com-list' }, meals.map((m) => h('li', null, m.title || 'Sin título')))
          : h('p', null, 'Sin comidas'),
        h('small', null, macroLine(totals(meals))));
    });

    const mealBlocks = pack.meals.map((m) => h('div', { class: 'com-card' },
      h('div', { class: 'com-card-title' }, m.title || 'Sin título'),
      m.notes && h('div', { class: 'com-card-notes' }, m.notes),
      pills(m)));

    const confirm = () => {
      if (importPackage(pack, reuse.checked, mode)) {
        closeModal();
        render();
      }
    };

    openModal('Vista previa', h('div', { class: 'com-stack' },
      h('p', null, h('strong', null, heading)),
      h('p', { class: 'com-muted' }, 'Incluye ' + pack.meals.length + ' comida(s). ' +
        (repeated ? repeated + ' ya la(s) tienes guardada(s).' : 'Ninguna está repetida.')),
      planBlocks,
      pack.type !== 'meal' && h('h4', { class: 'com-subtitle' }, 'Comidas incluidas'),
      mealBlocks,
      h('label', { class: 'com-check' }, reuse, h('span', null, 'Reutilizar comidas idénticas que ya tengo guardadas')),
      pack.type !== 'meal' && h('div', { class: 'com-box' },
        modeRadio('add', 'Añadir a lo que ya tengo en esos días'),
        modeRadio('replace', 'Reemplazar el contenido de esos días')),
      h('div', { class: 'com-row' },
        btn('Cancelar', '', closeModal),
        btn('Guardar', 'com-primary com-grow', confirm))), onClose);
  }

  function importPackage(pack, reuse, mode) {
    const meals = getMeals();
    const existing = new Map(meals.map((m) => [signature(m), m.id]));
    const remap = new Map();
    const now = new Date().toISOString();
    let added = 0;
    let reused = 0;
    pack.meals.forEach((m) => {
      const sig = signature(m);
      if (reuse && existing.has(sig)) {
        remap.set(m.id, existing.get(sig));
        reused++;
        return;
      }
      const id = uid();
      meals.push({
        id, title: m.title, notes: m.notes, calories: m.calories,
        protein: m.protein, carbs: m.carbs, fat: m.fat, updatedAt: now
      });
      remap.set(m.id, id);
      existing.set(sig, id);
      added++;
    });
    if (added && !write(KEYS.meals, meals)) return false;

    if (pack.plans.length) {
      const plans = getPlans();
      pack.plans.forEach((p) => {
        const ids = p.mealIds.map((id) => remap.get(id));
        const current = mode === 'add' ? dayIds(p.day) : [];
        withDay(plans, p.day, current.concat(ids));
      });
      if (!write(KEYS.plans, plans)) return false;
      state.tab = 'plan';
      state.day = pack.plans[0].day;
    } else {
      state.tab = 'notas';
      state.query = '';
    }
    toast('Importado: ' + added + ' comida(s) nueva(s), ' + reused + ' reutilizada(s)' +
      (pack.plans.length ? ', ' + pack.plans.length + ' día(s) actualizado(s).' : '.'));
    return true;
  }

  function clearHash() {
    if (window.location.hash.startsWith(HASH)) {
      history.replaceState(null, '', window.location.pathname + window.location.search);
    }
  }

  function checkHash() {
    if (!window.location.hash.startsWith(HASH)) return;
    try {
      openPreview(parseImport(window.location.hash), clearHash);
    } catch (e) {
      openModal('No se pudo importar', h('div', { class: 'com-stack' },
        h('div', { class: 'com-warn' }, e.message),
        btn('Entendido', 'com-primary com-block', closeModal)), clearHash);
    }
  }

  /* ========== Estructura ========== */
  function pills(m) {
    return h('div', { class: 'com-pills' },
      h('span', { class: 'com-pill com-pill-kcal' }, fmt(num(m.calories)) + ' kcal'),
      h('span', { class: 'com-pill' }, 'P ' + fmt(num(m.protein))),
      h('span', { class: 'com-pill' }, 'C ' + fmt(num(m.carbs))),
      h('span', { class: 'com-pill' }, 'G ' + fmt(num(m.fat))));
  }

  function render() {
    if (!root) return;
    root.querySelectorAll('.com-tab').forEach((t) => {
      const active = t.dataset.tab === state.tab;
      t.classList.toggle('com-active', active);
      t.setAttribute('aria-selected', String(active));
    });
    view.replaceChildren();
    if (state.tab === 'notas') renderNotes();
    else if (state.tab === 'plan') renderPlan();
    else renderMacros();
  }

  function goTab(tab) {
    state.tab = tab;
    state.panel = null;
    state.confirmDelete = null;
    render();
  }

  /* ========== Subpestaña Comidas ========== */
  function renderNotes() {
    if (state.draft) { renderEditor(); return; }
    const list = h('div', { class: 'com-stack' });
    const fill = () => {
      const q = fold(state.query.trim());
      const all = getMeals().sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
      const found = all.filter((m) => !q || fold(m.title + ' ' + m.notes).includes(q));
      list.replaceChildren(...(found.length ? found.map(mealCard) : [
        h('div', { class: 'com-empty' }, all.length ? 'Ninguna comida coincide con la búsqueda.'
          : 'Aún no tienes comidas. Crea la primera o importa las de un amigo.')
      ]));
    };
    view.append(
      h('input', {
        type: 'search', class: 'com-input com-search', placeholder: '🔍 Buscar comida o ingrediente',
        'aria-label': 'Buscar comidas', value: state.query,
        oninput: (e) => { state.query = e.target.value; fill(); }
      }),
      h('div', { class: 'com-row' },
        btn('+ Nueva comida', 'com-primary com-grow', () => openEditor(null)),
        btn('Importar', '', openImport)),
      list);
    fill();
  }

  function mealCard(m) {
    const confirming = state.confirmDelete === m.id;
    return h('article', { class: 'com-card' },
      h('button', { type: 'button', class: 'com-card-body', onclick: () => openEditor(m) },
        h('span', { class: 'com-card-title' }, m.title || 'Sin título'),
        h('span', { class: 'com-card-notes' }, m.notes || 'Sin notas'),
        pills(m)),
      confirming
        ? h('div', { class: 'com-confirm' },
          h('span', null, '¿Borrar? También se quitará del plan.'),
          btn('Cancelar', 'com-small', () => { state.confirmDelete = null; render(); }),
          btn('Borrar', 'com-small com-danger', () => deleteMeal(m.id)))
        : h('div', { class: 'com-actions' },
          btn('Compartir', 'com-small', () => openShare('meal', m.id)),
          btn('Duplicar', 'com-small', () => duplicateMeal(m)),
          btn('Borrar', 'com-small com-danger-text', () => { state.confirmDelete = m.id; render(); })));
  }

  function duplicateMeal(m) {
    const meals = getMeals();
    meals.push(Object.assign({}, m, { id: uid(), title: (m.title || 'Sin título') + ' (copia)', updatedAt: new Date().toISOString() }));
    if (write(KEYS.meals, meals)) { toast('Comida duplicada'); render(); }
  }

  function deleteMeal(id) {
    const plans = getPlans();
    const used = plans.some((p) => p.mealIds.includes(id));
    if (!write(KEYS.meals, getMeals().filter((m) => m.id !== id))) return;
    if (used) write(KEYS.plans, plans.map((p) => Object.assign({}, p, { mealIds: p.mealIds.filter((x) => x !== id) })));
    state.confirmDelete = null;
    toast('Comida borrada');
    render();
  }

  function openEditor(meal) {
    const value = (k) => (meal && num(meal[k]) ? fmt(num(meal[k])) : '');
    state.draft = {
      id: meal ? meal.id : null,
      title: meal ? meal.title || '' : '',
      notes: meal ? meal.notes || '' : '',
      protein: value('protein'), carbs: value('carbs'), fat: value('fat'), calories: value('calories')
    };
    state.draftOriginal = JSON.stringify(state.draft);
    state.confirmDelete = null;
    render();
    window.scrollTo({ top: 0 });
  }

  function closeEditor() {
    state.draft = null;
    render();
  }

  function renderEditor() {
    const d = state.draft;
    const field = (key, label) => h('label', { class: 'com-field' },
      h('span', null, label),
      h('input', {
        class: 'com-input', type: 'text', inputmode: 'decimal', placeholder: '0', value: d[key], 'data-field': key,
        oninput: (e) => { d[key] = e.target.value; }
      }));

    const kcalField = field('calories', 'Calorías (kcal)');
    const calc = () => {
      const kcal = Math.round(num(d.protein) * 4 + num(d.carbs) * 4 + num(d.fat) * 9);
      d.calories = String(kcal);
      kcalField.querySelector('input').value = d.calories;
    };

    let discardArmed = false;
    const cancel = btn('‹ Volver', 'com-small', () => {
      if (JSON.stringify(d) === state.draftOriginal || discardArmed) { closeEditor(); return; }
      discardArmed = true;
      cancel.textContent = '¿Descartar cambios?';
      cancel.classList.add('com-danger');
    });

    const save = () => {
      const title = d.title.trim();
      if (!title && !d.notes.trim()) { toast('Escribe un título o alguna nota.', true); return; }
      if (d.calories.trim() === '' && (num(d.protein) || num(d.carbs) || num(d.fat))) calc();
      const meal = {
        id: d.id || uid(),
        title: title || d.notes.trim().split('\n')[0].slice(0, 60),
        notes: d.notes,
        calories: macroNum(d.calories), protein: macroNum(d.protein), carbs: macroNum(d.carbs), fat: macroNum(d.fat),
        updatedAt: new Date().toISOString()
      };
      const meals = getMeals();
      const i = meals.findIndex((m) => m.id === meal.id);
      if (i >= 0) meals[i] = meal; else meals.push(meal);
      if (write(KEYS.meals, meals)) { toast('Comida guardada'); closeEditor(); }
    };

    view.append(h('div', { class: 'com-editor' },
      h('div', { class: 'com-row com-between' }, cancel, btn('Guardar', 'com-small com-primary', save)),
      h('input', {
        class: 'com-title-input', type: 'text', maxlength: '200', placeholder: 'Desayuno avena y proteína',
        'aria-label': 'Título de la comida', value: d.title, oninput: (e) => { d.title = e.target.value; }
      }),
      h('textarea', {
        class: 'com-notes-input', rows: '10', maxlength: '20000', 'aria-label': 'Ingredientes y receta',
        placeholder: 'Ingredientes, cantidades o receta…', value: d.notes, oninput: (e) => { d.notes = e.target.value; }
      }),
      h('div', { class: 'com-grid' }, field('protein', 'Proteína (g)'), field('carbs', 'Carbohidratos (g)'),
        field('fat', 'Grasas (g)'), kcalField),
      btn('Calcular kcal', 'com-small', calc),
      btn('Guardar comida', 'com-primary com-block', save)));
  }

  /* ========== Subpestaña Plan semanal ========== */
  function goalsPanel(meals) {
    const goals = getGoals();
    if (!goals) {
      return h('div', { class: 'com-box' },
        h('p', null, 'Calcula tus macros objetivo para ver cuánto te falta cada día.'),
        btn('Ir a Macros', 'com-primary com-block', () => goTab('macros')));
    }
    const done = totals(meals);
    return h('div', { class: 'com-summary' },
      h('strong', null, 'Resumen del ' + state.day.toLowerCase()),
      MACROS.map(({ key, label, unit }) => {
        const goal = num(goals[key]);
        const value = Math.round(done[key]);
        const diff = Math.round(goal) - value;
        const pct = goal > 0 ? Math.min(100, (value / goal) * 100) : (value > 0 ? 100 : 0);
        const over = diff < 0;
        return h('div', { class: 'com-progress' },
          h('div', { class: 'com-progress-head' },
            h('span', null, label),
            h('span', null, value + ' / ' + Math.round(goal) + ' ' + unit)),
          h('div', {
            class: 'com-bar', role: 'progressbar', 'aria-label': label,
            'aria-valuemin': '0', 'aria-valuemax': Math.round(goal), 'aria-valuenow': value
          }, h('div', { class: 'com-bar-fill' + (over ? ' com-over' : ''), style: 'width:' + pct + '%' })),
          h('small', { class: over ? 'com-over-text' : '' },
            diff === 0 ? 'Objetivo cumplido' : over ? 'Te pasas ' + -diff + ' ' + unit : 'Faltan ' + diff + ' ' + unit));
      }));
  }

  function renderPlan() {
    const map = mealMap();
    const ids = dayIds(state.day);
    const meals = ids.map((id) => map.get(id));

    const selector = h('div', { class: 'com-days', role: 'group', 'aria-label': 'Día de la semana' },
      DAYS.map((day, i) => h('button', {
        type: 'button', class: 'com-day' + (day === state.day ? ' com-active' : ''), 'aria-pressed': String(day === state.day),
        onclick: () => { state.day = day; state.panel = null; render(); }
      }, SHORT[i], h('small', null, dayIds(day).length || '·'))));

    const move = (from, to) => {
      const next = ids.slice();
      next.splice(to, 0, next.splice(from, 1)[0]);
      if (setDay(state.day, next)) render();
    };

    const rows = meals.map((m, i) => h('article', { class: 'com-card com-plan-item' },
      h('div', { class: 'com-grow com-min' },
        h('div', { class: 'com-card-title' }, m.title || 'Sin título'),
        pills(m)),
      h('div', { class: 'com-order' },
        btn('↑', 'com-icon-btn', () => move(i, i - 1), { 'aria-label': 'Subir', disabled: i === 0 }),
        btn('↓', 'com-icon-btn', () => move(i, i + 1), { 'aria-label': 'Bajar', disabled: i === meals.length - 1 })),
      btn('×', 'com-icon-btn com-danger-text', () => {
        if (setDay(state.day, ids.filter((_, j) => j !== i))) render();
      }, { 'aria-label': 'Quitar del día' })));

    view.append(
      selector,
      goalsPanel(meals),
      h('h3', { class: 'com-subtitle' }, 'Comidas del ' + state.day.toLowerCase()),
      h('div', { class: 'com-stack' }, rows.length ? rows : h('div', { class: 'com-empty' }, 'Nada planificado todavía.')),
      h('div', { class: 'com-row' },
        btn('+ Añadir comida al día', 'com-primary com-grow', () => { state.panel = state.panel === 'picker' ? null : 'picker'; state.pickerQuery = ''; render(); }),
        btn('Copiar día', '', () => {
          if (!ids.length) { toast('Este día está vacío.', true); return; }
          state.panel = state.panel === 'copy' ? null : 'copy';
          render();
        })));

    if (state.panel === 'picker') view.append(pickerPanel());
    if (state.panel === 'copy' && ids.length) view.append(copyPanel(ids));

    view.append(h('div', { class: 'com-share-row' },
      btn('Compartir día', '', () => openShare('day', state.day)),
      btn('Compartir semana', '', () => openShare('week')),
      btn('Importar', '', openImport)));
  }

  function pickerPanel() {
    const all = getMeals().sort((a, b) => String(a.title).localeCompare(String(b.title), 'es'));
    const list = h('div', { class: 'com-picker-list' });
    const fill = () => {
      const q = fold(state.pickerQuery.trim());
      const found = all.filter((m) => !q || fold(m.title).includes(q));
      list.replaceChildren(...(found.length ? found.map((m) => h('button', {
        type: 'button', class: 'com-pick',
        onclick: () => {
          if (setDay(state.day, dayIds(state.day).concat(m.id))) { toast('Añadida al ' + state.day.toLowerCase()); render(); }
        }
      }, h('span', null, m.title || 'Sin título'), h('small', null, fmt(num(m.calories)) + ' kcal')))
        : [h('div', { class: 'com-empty' }, all.length ? 'Sin resultados.' : 'Primero crea alguna comida.')]));
    };
    fill();
    return h('div', { class: 'com-box com-stack' },
      h('input', {
        type: 'search', class: 'com-input', placeholder: 'Filtrar por nombre', 'aria-label': 'Filtrar por nombre',
        value: state.pickerQuery, oninput: (e) => { state.pickerQuery = e.target.value; fill(); }
      }),
      list,
      !all.length && btn('Crear comida', 'com-primary', () => { state.tab = 'notas'; state.panel = null; openEditor(null); }),
      btn('Listo', 'com-small', () => { state.panel = null; render(); }));
  }

  function copyPanel(ids) {
    const targets = new Set();
    const apply = (replace) => {
      if (!targets.size) { toast('Elige al menos un día de destino.', true); return; }
      const plans = getPlans();
      targets.forEach((day) => withDay(plans, day, replace ? ids.slice() : dayIds(day).concat(ids)));
      if (write(KEYS.plans, plans)) {
        state.panel = null;
        toast('Plan copiado a ' + targets.size + ' día(s)');
        render();
      }
    };
    return h('div', { class: 'com-box com-stack' },
      h('strong', null, 'Copiar el ' + state.day.toLowerCase() + ' a:'),
      h('div', { class: 'com-chips' }, DAYS.filter((d) => d !== state.day).map((day) => {
        const chip = btn(day, 'com-small', () => {
          if (targets.has(day)) targets.delete(day); else targets.add(day);
          chip.classList.toggle('com-selected', targets.has(day));
          chip.setAttribute('aria-pressed', String(targets.has(day)));
        }, { 'aria-pressed': 'false' });
        return chip;
      })),
      h('div', { class: 'com-row' },
        btn('Añadir', 'com-grow', () => apply(false)),
        btn('Reemplazar', 'com-grow com-primary', () => apply(true))));
  }

  /* ========== Subpestaña Macros ========== */
  function defaultProfile() {
    const saved = read(KEYS.profile, {});
    return Object.assign({
      sex: 'hombre', age: '', weight: '', height: '', activity: '1.55', bodyFat: '',
      overweight: false, targetWeight: '', proteinFactor: 2.0, fatFactor: 0.85
    }, saved && typeof saved === 'object' ? saved : {});
  }

  function calculate(p) {
    const age = num(p.age);
    const weight = num(p.weight);
    const height = num(p.height);
    if (!age || !weight || !height) return { error: 'Completa edad, peso y altura para ver el resultado.' };
    if (age < 10 || age > 100 || weight < 30 || weight > 300 || height < 100 || height > 250) {
      return { error: 'Revisa los datos: edad 10-100 años, peso 30-300 kg y altura 100-250 cm.' };
    }
    const activity = num(p.activity) || 1.55;
    const fatPct = num(p.bodyFat);
    const katch = fatPct >= 3 && fatPct <= 60;
    const lean = katch ? weight * (1 - fatPct / 100) : null;
    const bmr = katch ? 370 + 21.6 * lean : 10 * weight + 6.25 * height - 5 * age + (p.sex === 'mujer' ? -161 : 5);
    const tdee = bmr * activity;

    let reference = weight;
    let referenceName = 'peso actual';
    if (p.overweight) {
      const target = num(p.targetWeight);
      if (String(p.targetWeight).trim() && (target < 30 || target > 300)) return { error: 'El peso objetivo debe estar entre 30 y 300 kg.' };
      if (target) { reference = target; referenceName = 'peso objetivo'; }
      else if (katch) { reference = lean; referenceName = 'masa magra'; }
      else return { error: 'Has marcado sobrepeso u obesidad: indica tu peso objetivo o tu % de grasa para calcular la proteína.' };
    }

    const proteinFactor = Math.min(2.2, Math.max(1.6, num(p.proteinFactor) || 2));
    const fatFactor = Math.max(0.6, Math.min(1, num(p.fatFactor) || 0.85));
    const kcalTdee = Math.round(tdee);
    const protein = Math.round(reference * proteinFactor);
    const fat = Math.max(Math.ceil(weight * 0.6), Math.round(weight * fatFactor));
    const rawCarbs = (kcalTdee - (protein * 4 + fat * 9)) / 4;
    const carbs = Math.max(0, Math.round(rawCarbs));

    return {
      age, weight, height, activity, fatPct, katch, lean, bmr, tdee: kcalTdee,
      reference, referenceName, proteinFactor, fatFactor, protein, fat, carbs,
      negative: rawCarbs < 0,
      calories: protein * 4 + carbs * 4 + fat * 9,
      formula: katch ? 'Katch-McArdle' : 'Mifflin-St Jeor'
    };
  }

  // Porcentajes enteros que suman 100
  function percentages(values) {
    const sum = values.reduce((a, b) => a + b, 0) || 1;
    const exact = values.map((v) => (v * 100) / sum);
    const result = exact.map(Math.floor);
    let rest = 100 - result.reduce((a, b) => a + b, 0);
    exact.map((v, i) => [v - result[i], i]).sort((a, b) => b[0] - a[0])
      .forEach(([, i]) => { if (rest > 0) { result[i]++; rest--; } });
    return result;
  }

  function resultBlocks(p, r) {
    const step = (title, text) => h('div', { class: 'com-step' }, h('strong', null, title), h('p', null, text));
    const bmrText = r.katch
      ? 'Masa magra = ' + fmt(r.weight) + ' × (1 − ' + fmt(r.fatPct) + '/100) = ' + fmt(r.lean) + ' kg. TMB = 370 + (21.6 × ' + fmt(r.lean) + ') = ' + Math.round(r.bmr) + ' kcal'
      : 'TMB = (10 × ' + fmt(r.weight) + ') + (6.25 × ' + fmt(r.height) + ') − (5 × ' + fmt(r.age) + ') ' + (p.sex === 'mujer' ? '− 161' : '+ 5') + ' = ' + Math.round(r.bmr) + ' kcal';
    const highFat = r.katch && r.fatPct >= (p.sex === 'mujer' ? 32 : 25);
    const kcals = [r.protein * 4, r.fat * 9, r.carbs * 4];
    const pct = percentages(kcals);
    const rows = [
      ['Proteínas', r.protein, kcals[0], pct[0]],
      ['Grasas', r.fat, kcals[1], pct[1]],
      ['Carbohidratos', r.carbs, kcals[2], pct[2]]
    ];

    return [
      r.age < 18 && h('div', { class: 'com-warn' }, 'Estas fórmulas están pensadas para adultos. Consulta con un profesional antes de seguir estas cifras.'),
      String(p.bodyFat).trim() && !r.katch && h('div', { class: 'com-warn' }, 'El % de grasa debe estar entre 3 y 60. Se está usando Mifflin-St Jeor.'),
      step('Fórmula elegida', r.formula + (r.katch ? ' (has indicado tu % de grasa)' : '')),
      step('Tasa metabólica basal (TMB)', bmrText),
      step('TDEE', 'Factor de actividad × ' + r.activity + ' → ' + Math.round(r.bmr) + ' × ' + r.activity + ' = ' + r.tdee + ' kcal'),
      step('Proteínas', fmt(r.reference) + ' kg (' + r.referenceName + ') × ' + fmt(r.proteinFactor) + ' g/kg = ' + r.protein + ' g → ' + kcals[0] + ' kcal'),
      step('Grasas', fmt(r.weight) + ' kg × ' + r.fatFactor + ' g/kg = ' + r.fat + ' g → ' + kcals[1] + ' kcal'),
      p.overweight && highFat && h('div', { class: 'com-info' },
        'Con un % de grasa alto, calcular la grasa sobre el peso total puede dar una cifra elevada. Puedes bajar el factor hacia 0,7 g/kg.'),
      step('Carbohidratos', '(' + r.tdee + ' − (' + kcals[0] + ' + ' + kcals[1] + ')) / 4 = ' + r.carbs + ' g → ' + kcals[2] + ' kcal'),
      r.negative && h('div', { class: 'com-warn' }, 'Proteína y grasa ya superan tu TDEE, así que los carbohidratos quedan en 0. Baja el factor de proteína o de grasa.'),
      h('div', { class: 'com-summary com-table-wrap' },
        h('table', { class: 'com-table' },
          h('thead', null, h('tr', null, ['Macronutriente', 'Gramos diarios', 'Calorías diarias', 'Porcentaje del total']
            .map((t) => h('th', { scope: 'col' }, t)))),
          h('tbody', null, rows.map(([n, g, k, x]) => h('tr', null,
            h('th', { scope: 'row' }, n), h('td', null, g + ' g'), h('td', null, k + ' kcal'), h('td', null, x + ' %')))),
          h('tfoot', null, h('tr', null,
            h('th', { scope: 'row' }, 'Total'), h('td', null, (r.protein + r.fat + r.carbs) + ' g'),
            h('td', null, r.calories + ' kcal'), h('td', null, '100 %')))),
        !r.negative && r.calories !== r.tdee && h('small', null, 'El total difiere del TDEE en unas pocas kcal por redondear los gramos.'))
    ];
  }

  function adjustGoals(delta) {
    const g = getGoals();
    if (!g) return false;
    let carbs = num(g.carbs);
    let fat = num(g.fat);
    let change = delta / 4;
    if (carbs + change >= 0) {
      carbs += change;
    } else {
      // Lo que no cabe en carbohidratos sale de la grasa, sin bajar de 0.6 g/kg
      const remaining = -(carbs + change) * 4;
      carbs = 0;
      const floor = num(defaultProfile().weight) * 0.6;
      fat = Math.max(Math.min(fat, floor), fat - remaining / 9);
    }
    carbs = Math.round(carbs);
    fat = Math.round(fat);
    const real = (carbs - num(g.carbs)) * 4 + (fat - num(g.fat)) * 9;
    if (!real) { toast('No se puede bajar más sin reducir la proteína o la grasa mínima.', true); return false; }
    return write(KEYS.goals, Object.assign({}, g, {
      carbs, fat, calories: Math.round(num(g.calories) + real), updatedAt: new Date().toISOString()
    }));
  }

  function renderMacros() {
    const p = defaultProfile();
    const result = h('div', { class: 'com-stack' });
    const saveArea = h('div', { class: 'com-stack' });
    const savedArea = h('div');

    const persist = () => write(KEYS.profile, p);

    const renderSaved = (open) => {
      const g = getGoals();
      if (!g) { savedArea.replaceChildren(); return; }
      savedArea.replaceChildren(h('details', { class: 'com-box', open: !!open },
        h('summary', null, 'Ajuste rápido de tu objetivo guardado'),
        h('div', { class: 'com-stack' },
          h('div', { class: 'com-summary' },
            h('strong', null, Math.round(num(g.calories)) + ' kcal al día'),
            h('p', null, 'P ' + fmt(num(g.protein)) + ' g · C ' + fmt(num(g.carbs)) + ' g · G ' + fmt(num(g.fat)) + ' g')),
          h('p', { class: 'com-muted' }, 'Úsalo cuando hayas terminado la validación. Se ajustan sobre todo los carbohidratos.'),
          h('div', { class: 'com-adjust' }, [-200, -150, 150, 200].map((d) =>
            btn((d > 0 ? '+' : '') + d + ' kcal', 'com-small', () => {
              if (adjustGoals(d)) { toast('Objetivo actualizado'); renderSaved(true); }
            }))))));
    };

    const update = () => {
      const r = calculate(p);
      if (r.error) {
        result.replaceChildren(h('div', { class: 'com-info' }, r.error));
        saveArea.replaceChildren();
        return;
      }
      result.replaceChildren(...resultBlocks(p, r).filter(Boolean));
      const done = h('div', { class: 'com-success', role: 'status', hidden: true },
        h('p', null, '✓ Guardados. Ya puedes usarlos en tu Plan semanal.'),
        btn('Ir al Plan semanal', 'com-small', () => goTab('plan')));
      saveArea.replaceChildren(
        btn('Guardar como mis macros objetivo', 'com-primary com-block com-big', () => {
          persist();
          const ok = write(KEYS.goals, {
            calories: r.calories, protein: r.protein, carbs: r.carbs, fat: r.fat,
            formula: r.formula, updatedAt: new Date().toISOString()
          });
          if (ok) { done.hidden = false; renderSaved(false); toast('Macros objetivo guardados'); }
        }),
        done);
    };

    const set = (key, value) => { p[key] = value; update(); };

    const numberField = (key, label, placeholder) => h('label', { class: 'com-field' },
      h('span', null, label),
      h('input', {
        class: 'com-input', type: 'text', inputmode: 'decimal', value: p[key], placeholder: placeholder || '', 'data-field': key,
        oninput: (e) => set(key, e.target.value), onchange: persist
      }));

    const slider = (key, label, min, max, step, note) => {
      const out = h('strong', null, fmtFactor(p[key]) + ' g/kg');
      return h('label', { class: 'com-field' },
        h('span', { class: 'com-row com-between' }, h('span', null, label), out),
        h('input', {
          class: 'com-range', type: 'range', min, max, step, value: p[key], 'data-field': key,
          oninput: (e) => { out.textContent = fmtFactor(e.target.value) + ' g/kg'; set(key, Number(e.target.value)); },
          onchange: persist
        }),
        h('small', { class: 'com-muted' }, note));
    };

    const targetField = h('div', { hidden: !p.overweight }, numberField('targetWeight', 'Peso objetivo (kg) — opcional'));

    const activity = h('select', { class: 'com-input', onchange: (e) => { set('activity', e.target.value); persist(); } },
      ACTIVITY.map(([value, label]) => h('option', { value }, label)));
    activity.value = String(p.activity);

    const sex = h('div', { class: 'com-segment', role: 'group', 'aria-label': 'Sexo biológico' },
      [['hombre', 'Hombre'], ['mujer', 'Mujer']].map(([value, label]) => {
        const b = h('button', {
          type: 'button', 'data-sex': value, class: p.sex === value ? 'com-active' : '', 'aria-pressed': String(p.sex === value),
          onclick: () => {
            sex.querySelectorAll('button').forEach((x) => {
              x.classList.toggle('com-active', x === b);
              x.setAttribute('aria-pressed', String(x === b));
            });
            set('sex', value);
            persist();
          }
        }, label);
        return b;
      }));

    view.append(
      h('div', { class: 'com-box com-stack' },
        h('h3', { class: 'com-subtitle' }, 'Tus datos'),
        h('div', { class: 'com-field' }, h('span', null, 'Sexo biológico'), sex),
        h('div', { class: 'com-grid' },
          numberField('age', 'Edad (años)'), numberField('weight', 'Peso actual (kg)'),
          numberField('height', 'Altura (cm)'), numberField('bodyFat', '% grasa (opcional)')),
        h('small', { class: 'com-muted' }, 'Si conoces tu % de grasa con buena precisión, se usará Katch-McArdle.'),
        h('label', { class: 'com-field' }, h('span', null, 'Actividad física semanal'), activity),
        h('label', { class: 'com-check' },
          h('input', {
            type: 'checkbox', checked: p.overweight, 'data-field': 'overweight',
            onchange: (e) => { targetField.hidden = !e.target.checked; set('overweight', e.target.checked); persist(); }
          }),
          h('span', null, 'Tengo sobrepeso u obesidad')),
        targetField,
        slider('proteinFactor', 'Factor de proteína', '1.6', '2.2', '0.1', 'Usa el rango alto si entrenas fuerza.'),
        slider('fatFactor', 'Factor de grasa', '0.7', '1.0', '0.05', 'Aprox. 20%-30% de las kcal. Mínimo absoluto: 0,6 g/kg.')),
      h('h3', { class: 'com-subtitle' }, 'Resultado'),
      result,
      saveArea,
      savedArea,
      h('div', { class: 'com-box com-protocol' },
        h('h3', { class: 'com-subtitle' }, 'Protocolo de validación real'),
        h('ul', { class: 'com-list' },
          h('li', null, 'Cualquier fórmula tiene un margen de error del 10%-15%.'),
          h('li', null, 'Pésate cada día en ayunas (tras ir al baño) durante 2 a 3 semanas y calcula el promedio semanal.'),
          h('li', null, 'Si el promedio semanal se mantiene estable, ese es tu mantenimiento real.'),
          h('li', null, 'Si sube o baja de forma constante, ajusta entre 150 y 250 kcal diarias (principalmente en carbohidratos o grasas) y reevalúa en 2 semanas.'))));

    update();
    renderSaved(false);
  }

  function fmtFactor(v) {
    return String(Number(v)).replace('.', ',');
  }

  /* ========== Inicio ========== */
  function init() {
    const panel = document.getElementById('tab-comidas');
    if (panel) {
      view = h('div', { class: 'com-view' });
      root = h('div', { class: 'com-root' },
        h('div', { class: 'com-tabs', role: 'tablist' },
          [['notas', 'Comidas'], ['plan', 'Plan semanal'], ['macros', 'Macros']].map(([id, label]) =>
            h('button', { type: 'button', role: 'tab', class: 'com-tab', 'data-tab': id, onclick: () => goTab(id) }, label))),
        view);
      panel.replaceChildren(root);
      render();
    }

    // Cambios hechos desde otro módulo u otra pestaña del navegador
    const external = () => { if (!ownWrite && !state.draft && state.tab !== 'macros') render(); };
    window.addEventListener('app:meals-updated', external);
    window.addEventListener('storage', (e) => { if (Object.values(KEYS).includes(e.key)) external(); });
    window.addEventListener('hashchange', checkHash);
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeModal(); });
    checkHash();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
