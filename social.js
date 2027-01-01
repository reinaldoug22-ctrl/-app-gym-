/* ==========================================================================
   social.js — Módulo Social (grupo cerrado) sobre Supabase
   ========================================================================== */
(function () {
  'use strict';

  const SUPABASE_URL = 'https://vwzdgfqhvzhpfyllollr.supabase.co';
  const SUPABASE_KEY = 'sb_publishable_xWI7ubb5jGHJdDTW6VRsYA_oJu_4R6F';

  /* ---------------------------------------------------------------- Constantes */
  const BUCKET = 'posts-photos';
  const TZ = 'Europe/Madrid';
  const SEEN_KEY = 'app_social_seen_workouts';
  const TAG_MONTH_KEY = 'app_social_last_seen_tag_month';
  const EMOJIS = ['🗿', '💎', '🔑', '✡️', '💩'];
  const TAGS = ['sub-5', 'sub-3', 'LTN', 'MTN', 'HTN', 'Chad-little', 'Chad', 'True Adam'];
  const CATEGORIES = [
    ['entreno', 'Entreno'],
    ['meditacion', 'Meditación'],
    ['comida', 'Comida'],
    ['otro', 'Otro'],
  ];
  const LOCK_TEXT = 'Sube una foto para que el mossad te vigile un día más';

  /* ---------------------------------------------------------------- Estado */
  let sb = null;
  let root = null;
  let generation = 0; // invalida respuestas antiguas al cambiar de sesión
  const urlCache = new Map(); // ruta -> { url, exp }
  const workoutQueue = [];
  let workoutModalOpen = null; // id del entreno que se está preguntando
  const openModals = new Set();

  function freshState() {
    return {
      user: null,
      profile: null,
      members: new Map(),
      tags: [],
      roasts: [],
      phrases: [],
      tab: 'feed',
      filter: 'all',
      posts: [],
      reactions: new Map(),
      comments: new Map(),
      unlocked: false,
      day: todayStr(),
      drafts: {},
      openComments: new Set(),
      busy: new Set(),
      archive: null,
      archiveMonth: 'all',
      archivePerson: 'all',
      month: monthNow(),
      newTagCard: false,
      phrasesOpen: false,
      loading: false,
    };
  }

  /* ---------------------------------------------------------------- Fechas (Madrid) */
  function madridParts(date) {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit',
    }).formatToParts(date || new Date());
    const get = (t) => parts.find((p) => p.type === t).value;
    return { y: get('year'), m: get('month'), d: get('day') };
  }
  function todayStr() {
    const p = madridParts();
    return `${p.y}-${p.m}-${p.d}`;
  }
  function monthNow() {
    return todayStr().slice(0, 7);
  }
  function addDays(ymd, n) {
    const [y, m, d] = ymd.split('-').map(Number);
    return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
  }
  function monthLabel(key) {
    const [y, m] = key.split('-').map(Number);
    const s = new Intl.DateTimeFormat('es-ES', { month: 'long', year: 'numeric', timeZone: 'UTC' })
      .format(new Date(Date.UTC(y, m - 1, 15)));
    return s.charAt(0).toUpperCase() + s.slice(1);
  }
  function dayLabel(ymd) {
    if (!ymd) return '';
    const [y, m, d] = ymd.split('-').map(Number);
    return new Intl.DateTimeFormat('es-ES', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })
      .format(new Date(Date.UTC(y, m - 1, d)));
  }
  function timeLabel(iso) {
    if (!iso) return '';
    return new Intl.DateTimeFormat('es-ES', {
      timeZone: TZ, day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit',
    }).format(new Date(iso));
  }

  /* ---------------------------------------------------------------- DOM seguro
     Todo el texto entra como nodo de texto: nunca se usa innerHTML.            */
  function h(tag, attrs, ...children) {
    const el = document.createElement(tag);
    let value;
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v === null || v === undefined || v === false) continue;
      if (k === 'class') el.className = v;
      else if (k === 'value') value = v;
      else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
      else if (v === true) el.setAttribute(k, '');
      else el.setAttribute(k, v);
    }
    for (const c of children.flat(Infinity)) {
      if (c === null || c === undefined || c === false) continue;
      el.append(c instanceof Node ? c : document.createTextNode(String(c)));
    }
    if (value !== undefined) el.value = value;
    return el;
  }
  function btn(label, onclick, cls, extra) {
    return h('button', Object.assign({ type: 'button', class: 'soc-btn ' + (cls || ''), onclick }, extra), label);
  }
  function spinner(text) {
    return h('div', { class: 'soc-loading' }, h('span', { class: 'soc-spinner' }), text || 'Cargando…');
  }
  function empty(text) {
    return h('div', { class: 'soc-card soc-empty' }, text);
  }

  function toast(message, isError) {
    document.querySelectorAll('.soc-toast').forEach((old) => old.remove());
    const t = h('div', { class: 'soc-toast' + (isError ? ' soc-toast-error' : ''), role: 'status' }, message);
    document.body.append(t);
    setTimeout(() => t.remove(), isError ? 5000 : 2500);
  }

  function openModal(content, options) {
    const opts = options || {};
    const overlay = h('div', { class: 'soc-overlay ' + (opts.cls || ''), role: 'dialog', 'aria-modal': 'true' }, content);
    const modal = {
      el: overlay,
      close() {
        if (!openModals.has(modal)) return;
        openModals.delete(modal);
        overlay.remove();
        document.removeEventListener('keydown', onKey);
        if (!openModals.size) document.body.classList.remove('soc-noscroll');
        if (opts.onClose) opts.onClose();
      },
    };
    function onKey(e) {
      if (e.key === 'Escape' && opts.dismissable !== false) modal.close();
      if (opts.onKey) opts.onKey(e);
    }
    if (opts.dismissable !== false) {
      overlay.addEventListener('click', (e) => { if (e.target === overlay) modal.close(); });
    }
    document.addEventListener('keydown', onKey);
    openModals.add(modal);
    document.body.append(overlay);
    document.body.classList.add('soc-noscroll');
    return modal;
  }
  function closeAllModals() {
    [...openModals].forEach((m) => m.close());
  }

  /* ---------------------------------------------------------------- Utilidades */
  function readLocal(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      return raw === null ? fallback : JSON.parse(raw);
    } catch (e) {
      return fallback;
    }
  }
  function writeLocal(key, value) {
    try { localStorage.setItem(key, JSON.stringify(value)); } catch (e) { /* almacenamiento no disponible */ }
  }

  function errorES(err) {
    const msg = String((err && (err.message || err.error_description)) || err || '');
    const map = [
      [/invalid login credentials/i, 'Email o contraseña incorrectos.'],
      [/user already registered/i, 'Ya existe una cuenta con ese email. Pulsa "Entrar".'],
      [/email not confirmed/i, 'Confirma tu email (revisa el correo) antes de entrar.'],
      [/password should be at least/i, 'La contraseña es demasiado corta (mínimo 6 caracteres).'],
      [/weak|pwned/i, 'Contraseña demasiado débil. Prueba con otra.'],
      [/invalid email|unable to validate email|email address .* invalid/i, 'El email no es válido.'],
      [/signups? not allowed|signup is disabled/i, 'El registro de cuentas está desactivado.'],
      [/rate limit|too many/i, 'Demasiados intentos. Espera un momento y vuelve a probar.'],
      [/failed to fetch|networkerror|load failed/i, 'Sin conexión. Revisa tu internet e inténtalo otra vez.'],
      [/row-level security|permission denied/i, 'No tienes permiso para hacer eso.'],
      [/jwt expired/i, 'La sesión ha caducado. Vuelve a entrar.'],
    ];
    const hit = map.find(([re]) => re.test(msg));
    return hit ? hit[1] : 'Algo ha fallado' + (msg ? ': ' + msg : '.');
  }

  async function run(query) {
    const { data, error } = await query;
    if (error) throw error;
    return data;
  }
  // Supabase devuelve como máximo 1000 filas por petición
  async function fetchAll(build) {
    const size = 1000;
    const rows = [];
    for (let from = 0; ; from += size) {
      const data = await run(build().range(from, from + size - 1));
      rows.push(...data);
      if (data.length < size) return rows;
    }
  }
  function chunks(arr, n) {
    const out = [];
    for (let i = 0; i < arr.length; i += n) out.push(arr.slice(i, i + n));
    return out;
  }

  /* ---------------------------------------------------------------- Storage */
  async function signPaths(paths) {
    const now = Date.now();
    const need = [...new Set(paths.filter(Boolean))]
      .filter((p) => !(urlCache.get(p) && urlCache.get(p).exp > now));
    for (const group of chunks(need, 100)) {
      const { data, error } = await sb.storage.from(BUCKET).createSignedUrls(group, 3600);
      if (error) { console.warn('[social] URLs firmadas', error); continue; }
      data.forEach((item, i) => {
        if (item.signedUrl) urlCache.set(item.path || group[i], { url: item.signedUrl, exp: now + 50 * 60 * 1000 });
      });
    }
  }
  const signed = (path) => (path && urlCache.get(path) ? urlCache.get(path).url : '');

  function compressImage(file, maxSide, quality) {
    return new Promise((resolve, reject) => {
      const objectUrl = URL.createObjectURL(file);
      const img = new Image();
      const fail = () => {
        URL.revokeObjectURL(objectUrl);
        reject(new Error('No se ha podido leer la imagen. Prueba con una foto JPG o PNG.'));
      };
      img.onload = () => {
        const scale = Math.min(1, maxSide / Math.max(img.naturalWidth, img.naturalHeight));
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
        canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = '#000';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        URL.revokeObjectURL(objectUrl);
        canvas.toBlob((blob) => (blob ? resolve(blob) : fail()), 'image/jpeg', quality);
      };
      img.onerror = fail;
      img.src = objectUrl;
    });
  }

  async function uploadImage(path, file, maxSide, upsert) {
    const blob = await compressImage(file, maxSide, 0.72);
    await run(sb.storage.from(BUCKET).upload(path, blob, { contentType: 'image/jpeg', upsert: !!upsert }));
    urlCache.delete(path);
    return path;
  }
  async function removeFile(path) {
    const { error } = await sb.storage.from(BUCKET).remove([path]);
    if (error) console.warn('[social] no se pudo borrar el archivo', error);
    urlCache.delete(path);
  }

  /* Selector de imagen con botones Cámara / Galería y previsualización */
  function imagePicker() {
    let file = null;
    let previewUrl = '';
    const preview = h('div', { class: 'soc-preview' });
    function onPick(e) {
      const picked = e.target.files && e.target.files[0];
      e.target.value = '';
      if (!picked) return;
      release();
      file = picked;
      previewUrl = URL.createObjectURL(picked);
      preview.replaceChildren(h('img', { src: previewUrl, alt: 'Previsualización' }));
    }
    function release() {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
      previewUrl = '';
    }
    const source = (label, capture) => h('label', { class: 'soc-btn soc-btn-ghost soc-filebtn' },
      label,
      h('input', { type: 'file', accept: 'image/*', capture, class: 'soc-file', onchange: onPick }));
    const el = h('div', { class: 'soc-picker' },
      h('div', { class: 'soc-row soc-row-equal' }, source('📷 Cámara', 'environment'), source('🖼️ Galería')),
      preview);
    return { el, getFile: () => file, release };
  }

  /* ---------------------------------------------------------------- Arranque */
  function card(title, ...body) {
    return h('div', { class: 'soc-card soc-center' }, h('h2', { class: 'soc-title' }, title), body);
  }
  function screen(...nodes) {
    root.replaceChildren(h('div', { class: 'soc-root' }, nodes));
  }

  function init() {
    root = document.getElementById('tab-social');
    if (!root) return;

    const missing = [];
    if (SUPABASE_URL.startsWith('PEGA_AQUI')) missing.push('Rellena SUPABASE_URL al principio de social.js.');
    if (SUPABASE_KEY.startsWith('PEGA_AQUI')) missing.push('Rellena SUPABASE_KEY (publishable key) al principio de social.js.');
    if (!window.supabase || !window.supabase.createClient) {
      missing.push('No se ha cargado Supabase: añade el script de @supabase/supabase-js@2 ANTES de social.js y revisa tu conexión.');
    }
    if (missing.length) {
      screen(card('Falta configurar Social',
        h('ul', { class: 'soc-list' }, missing.map((m) => h('li', null, m)))));
      return;
    }

    try {
      sb = window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY);
    } catch (e) {
      screen(card('Configuración no válida', h('p', { class: 'soc-muted' }, 'Revisa la URL y la clave de Supabase.')));
      return;
    }

    window.addEventListener('app:workouts-updated', () => setTimeout(checkWorkouts, 0));
    document.addEventListener('visibilitychange', () => {
      // Si ha cambiado el día en Madrid, refresca el muro y el bloqueo
      if (!document.hidden && isMember() && S.day !== todayStr()) reload();
    });

    screen(spinner());
    sb.auth.onAuthStateChange((event, session) => {
      // Fuera del callback para no bloquear el cliente de Supabase
      setTimeout(() => handleSession(session), 0);
    });
  }

  let S = null;
  const isMember = () => !!(S && S.user && S.profile && S.profile.is_member);
  let currentUserId; // undefined hasta la primera respuesta de auth

  function handleSession(session) {
    const id = session && session.user ? session.user.id : null;
    if (id === currentUserId) return; // refresco de token o vuelta a la pestaña
    currentUserId = id;
    generation++;
    workoutQueue.length = 0;
    closeAllModals();
    urlCache.clear();
    S = freshState();
    if (!id) return renderAuth();
    S.user = session.user;
    enter();
  }

  async function enter() {
    const gen = generation;
    screen(spinner('Entrando…'));
    try {
      const profile = await run(sb.from('profiles').select('*').eq('id', S.user.id).maybeSingle());
      if (gen !== generation) return;
      S.profile = profile;
      if (!profile || !profile.is_member) return renderJoin();
      await startMember();
    } catch (e) {
      if (gen !== generation) return;
      screen(card('No se ha podido cargar',
        h('p', { class: 'soc-muted' }, errorES(e)),
        btn('Reintentar', enter, 'soc-btn-primary'),
        btn('Cerrar sesión', signOut, 'soc-btn-ghost')));
    }
  }

  async function startMember() {
    const gen = generation;
    const { error } = await sb.rpc('ensure_monthly_draw');
    if (error) console.warn('[social] ensure_monthly_draw', error);
    if (gen !== generation) return;
    await loadAll();
    if (gen !== generation) return;
    renderShell();
    initSeenWorkouts();
    checkWorkouts();
  }

  async function signOut() {
    const { error } = await sb.auth.signOut();
    if (error) toast(errorES(error), true);
  }

  /* ---------------------------------------------------------------- Acceso */
  function renderAuth() {
    let mode = 'in';
    const msg = h('p', { class: 'soc-msg', role: 'alert' });
    const email = h('input', { class: 'soc-input', type: 'email', required: true, autocomplete: 'email', placeholder: 'Email' });
    const pass = h('input', { class: 'soc-input', type: 'password', required: true, minlength: '6', autocomplete: 'current-password', placeholder: 'Contraseña' });
    const submit = h('button', { type: 'submit', class: 'soc-btn soc-btn-primary' }, 'Entrar');
    const tabIn = btn('Entrar', () => setMode('in'), 'soc-pill soc-active');
    const tabUp = btn('Crear cuenta', () => setMode('up'), 'soc-pill');

    function setMode(m) {
      mode = m;
      tabIn.classList.toggle('soc-active', m === 'in');
      tabUp.classList.toggle('soc-active', m === 'up');
      submit.textContent = m === 'in' ? 'Entrar' : 'Crear cuenta';
      pass.setAttribute('autocomplete', m === 'in' ? 'current-password' : 'new-password');
      msg.textContent = '';
    }

    async function onSubmit(e) {
      e.preventDefault();
      msg.className = 'soc-msg';
      msg.textContent = '';
      submit.disabled = true;
      try {
        const creds = { email: email.value.trim(), password: pass.value };
        const { data, error } = mode === 'in'
          ? await sb.auth.signInWithPassword(creds)
          : await sb.auth.signUp(creds);
        if (error) throw error;
        if (mode === 'up' && !data.session) {
          setMode('in');
          msg.className = 'soc-msg soc-msg-ok';
          msg.textContent = 'Revisa tu correo para confirmar la cuenta y después entra. Si ya tenías cuenta, entra directamente.';
        }
      } catch (err) {
        msg.textContent = errorES(err);
      } finally {
        submit.disabled = false;
      }
    }

    screen(card('Social',
      h('p', { class: 'soc-muted' }, 'Grupo cerrado. Identifícate para entrar.'),
      h('div', { class: 'soc-pills soc-pills-2' }, tabIn, tabUp),
      h('form', { class: 'soc-form', onsubmit: onSubmit }, email, pass, submit, msg)));
  }

  function renderJoin() {
    const local = readLocal('app_user', {}) || {};
    const p = S.profile || {};
    const msg = h('p', { class: 'soc-msg', role: 'alert' });
    const code = h('input', { class: 'soc-input', type: 'password', required: true, autocomplete: 'off', placeholder: 'Código secreto del grupo' });
    const name = h('input', { class: 'soc-input', required: true, maxlength: '40', placeholder: 'Nombre', value: p.display_name || local.name || '' });
    const nick = h('input', { class: 'soc-input', maxlength: '30', placeholder: 'Mote', value: p.nickname || '' });
    const submit = h('button', { type: 'submit', class: 'soc-btn soc-btn-primary' }, 'Unirme al grupo');

    async function onSubmit(e) {
      e.preventDefault();
      const gen = generation;
      msg.textContent = '';
      submit.disabled = true;
      try {
        await run(sb.rpc('join_group', {
          p_code: code.value.trim(),
          p_display_name: name.value.trim(),
          p_nickname: nick.value.trim(),
        }));
        const profile = await run(sb.from('profiles').select('*').eq('id', S.user.id).maybeSingle());
        if (gen !== generation) return;
        if (!profile || !profile.is_member) throw new Error('Código incorrecto.');
        S.profile = profile;
        screen(spinner('Entrando…'));
        await startMember();
      } catch (err) {
        if (gen !== generation) return;
        if (isMember()) return enter();
        msg.textContent = /c[oó]digo|invalid.*code/i.test(err.message || '') ? 'Código incorrecto.' : errorES(err);
        submit.disabled = false;
      }
    }

    screen(card('Bienvenido al grupo',
      h('p', { class: 'soc-muted' }, 'Introduce el código secreto para activar tu acceso.'),
      h('form', { class: 'soc-form', onsubmit: onSubmit }, code, name, nick, submit, msg),
      btn('Cerrar sesión', signOut, 'soc-btn-link')));
  }

  /* ---------------------------------------------------------------- Carga de datos */
  async function loadAll() {
    const gen = generation;
    S.day = todayStr();
    const [profiles, tags, roasts, phrases] = await Promise.all([
      fetchAll(() => sb.from('profiles').select('*').eq('is_member', true).order('id')),
      fetchAll(() => sb.from('monthly_tags').select('*').order('month_key').order('user_id')),
      fetchAll(() => sb.from('monthly_roasts').select('*').order('month_key').order('user_id')),
      fetchAll(() => sb.from('roast_phrases').select('*').order('created_at', { ascending: false }).order('id')),
    ]);
    if (gen !== generation) return;
    S.members = new Map(profiles.map((p) => [p.id, p]));
    S.profile = S.members.get(S.user.id) || S.profile;
    S.tags = tags;
    S.roasts = roasts;
    S.phrases = phrases;
    S.archive = null;
    await loadFeed();
    await signPaths(profiles.map((p) => p.avatar_url));
  }

  async function loadSocialRows(ids) {
    const reactions = new Map();
    const comments = new Map();
    for (const group of chunks(ids, 100)) {
      const [r, c] = await Promise.all([
        fetchAll(() => sb.from('post_reactions').select('*').in('post_id', group).order('created_at').order('id')),
        fetchAll(() => sb.from('post_comments').select('*').in('post_id', group).order('created_at').order('id')),
      ]);
      r.forEach((x) => (reactions.get(x.post_id) || reactions.set(x.post_id, []).get(x.post_id)).push(x));
      c.forEach((x) => (comments.get(x.post_id) || comments.set(x.post_id, []).get(x.post_id)).push(x));
    }
    return { reactions, comments };
  }

  function mergeSocial(ids, rows) {
    ids.forEach((id) => {
      S.reactions.set(id, rows.reactions.get(id) || []);
      S.comments.set(id, rows.comments.get(id) || []);
    });
  }

  async function loadFeed() {
    const gen = generation;
    const uid = S.user.id;
    const today = todayStr();
    const [posts, mine] = await Promise.all([
      fetchAll(() => sb.from('posts').select('*')
        .gte('post_date', addDays(today, -13))
        .or(`is_private.eq.false,user_id.eq.${uid}`)
        .order('created_at', { ascending: false }).order('id')),
      run(sb.from('posts').select('id')
        .eq('user_id', uid).eq('post_date', today)
        .eq('post_type', 'photo').eq('is_private', false).limit(1)),
    ]);
    const ids = posts.map((p) => p.id);
    const rows = await loadSocialRows(ids);
    await signPaths(posts.map((p) => p.image_path));
    if (gen !== generation) return;
    S.posts = posts;
    S.unlocked = mine.length > 0;
    mergeSocial(ids, rows);
  }

  async function reload() {
    if (S.loading) return;
    const gen = generation;
    S.loading = true;
    const button = root.querySelector('.soc-reload');
    if (button) button.classList.add('soc-spinning');
    try {
      const { error } = await sb.rpc('ensure_monthly_draw');
      if (error) console.warn('[social] ensure_monthly_draw', error);
      await loadAll();
      if (gen === generation) renderShell();
    } catch (e) {
      if (gen === generation) toast(errorES(e), true);
    } finally {
      S.loading = false;
      const b = root.querySelector('.soc-reload');
      if (b) b.classList.remove('soc-spinning');
    }
  }

  // Tras publicar, borrar o cambiar privacidad
  async function refreshPosts() {
    const gen = generation;
    S.archive = null;
    await loadFeed();
    if (gen === generation && S.tab !== 'profile') renderTab();
  }

  /* ---------------------------------------------------------------- Estructura */
  let body = null;

  function renderShell() {
    const tabs = [['feed', 'Feed'], ['archive', 'Archivo'], ['month', 'Mes'], ['profile', 'Perfil']];
    const pills = h('nav', { class: 'soc-pills' }, tabs.map(([key, label]) =>
      btn(label, (e) => {
        S.tab = key;
        if (key !== 'month') S.newTagCard = false;
        pills.querySelectorAll('button').forEach((b) => b.classList.remove('soc-active'));
        e.currentTarget.classList.add('soc-active');
        renderTab();
      }, 'soc-pill' + (S.tab === key ? ' soc-active' : ''))));
    body = h('div', { class: 'soc-body' });
    screen(
      h('header', { class: 'soc-header' },
        h('h1', { class: 'soc-heading' }, 'Social'),
        btn('⟳', reload, 'soc-reload', { 'aria-label': 'Recargar', title: 'Recargar' })),
      pills,
      body);
    renderTab();
  }

  function renderTab() {
    if (!body || !isMember()) return;
    if (S.tab === 'feed') renderFeed();
    else if (S.tab === 'archive') renderArchive();
    else if (S.tab === 'month') renderMonth();
    else renderProfile();
  }

  /* ---------------------------------------------------------------- Piezas comunes */
  const member = (id) => S.members.get(id) || { id, display_name: 'Miembro', nickname: '' };
  const nameOf = (id) => member(id).display_name || 'Sin nombre';

  function avatar(id, cls) {
    const url = signed(member(id).avatar_url);
    const box = h('span', { class: 'soc-avatar ' + (cls || '') });
    if (url) box.append(h('img', { src: url, alt: '' }));
    else box.append((nameOf(id).trim().charAt(0) || '?').toUpperCase());
    return box;
  }

  function tagRow(userId, month) {
    return S.tags.find((t) => t.user_id === userId && t.month_key === month);
  }
  function tagBadge(row) {
    if (!row) return null;
    const rank = Math.min(8, Math.max(1, Number(row.tag_rank) || 1));
    return h('span', { class: `soc-tag soc-tag-${rank}` }, row.tag || TAGS[rank - 1]);
  }

  function identity(userId, sub, extra) {
    const p = member(userId);
    return h('div', { class: 'soc-identity' },
      avatar(userId),
      h('div', { class: 'soc-identity-text' },
        h('div', { class: 'soc-identity-line' },
          h('strong', null, nameOf(userId)),
          p.nickname ? h('span', { class: 'soc-nick' }, `“${p.nickname}”`) : null,
          tagBadge(tagRow(userId, monthNow()))),
        h('div', { class: 'soc-identity-line soc-muted soc-small' }, sub, extra)));
  }

  function isLocked(post) {
    return !!post.image_path && post.user_id !== S.user.id && post.post_date === todayStr() && !S.unlocked;
  }

  function photoBox(post, cls) {
    const locked = isLocked(post);
    const url = signed(post.image_path);
    return h('div', { class: 'soc-photo ' + (cls || '') + (locked ? ' soc-locked' : '') },
      url ? h('img', { src: url, alt: locked ? 'Foto bloqueada' : 'Foto de ' + nameOf(post.user_id), loading: 'lazy' })
        : h('div', { class: 'soc-muted soc-photo-missing' }, 'Foto no disponible'),
      locked ? h('div', { class: 'soc-lock' },
        h('p', null, LOCK_TEXT),
        btn('Subir foto de hoy', (e) => { e.stopPropagation(); openUpload(); }, 'soc-btn-primary')) : null);
  }

  /* ---------------------------------------------------------------- Entrenos */
  const num = (v) => {
    const n = Number(String(v === undefined || v === null ? '' : v).replace(',', '.'));
    return Number.isFinite(n) ? n : 0;
  };
  function totalVolume(exercises) {
    const total = (exercises || []).reduce((sum, e) => sum + num(e.weight) * num(e.reps) * num(e.sets), 0);
    return Math.round(total * 10) / 10;
  }
  function workoutCard(data) {
    const d = data || {};
    const list = Array.isArray(d.exercises) ? d.exercises : [];
    const volume = d.totalVolume !== undefined ? num(d.totalVolume) : totalVolume(list);
    return h('div', { class: 'soc-workout' },
      h('div', { class: 'soc-workout-head' },
        h('strong', { class: 'soc-workout-name' }, d.routineName || 'Entreno'),
        d.date ? h('span', { class: 'soc-muted soc-small' }, dayLabel(d.date)) : null),
      h('div', { class: 'soc-stats' },
        h('div', { class: 'soc-stat' }, h('b', null, volume.toLocaleString('es-ES')), h('span', null, 'kg totales')),
        h('div', { class: 'soc-stat' }, h('b', null, list.length), h('span', null, list.length === 1 ? 'ejercicio' : 'ejercicios'))),
      h('ul', { class: 'soc-exercises' }, list.map((e) =>
        h('li', null,
          h('span', null, e.name || 'Ejercicio'),
          h('span', { class: 'soc-muted' }, `${num(e.weight).toLocaleString('es-ES')} kg × ${num(e.reps)} × ${num(e.sets)}`)))));
  }

  /* ---------------------------------------------------------------- Reacciones y comentarios */
  function reactionBar(postId) {
    const list = S.reactions.get(postId) || [];
    return h('div', { class: 'soc-reactions', 'data-soc-reactions': postId }, EMOJIS.map((emoji) => {
      const all = list.filter((r) => r.emoji === emoji);
      const mine = all.some((r) => r.user_id === S.user.id);
      return h('button', {
        type: 'button',
        class: 'soc-reaction' + (mine ? ' soc-active' : ''),
        'aria-pressed': String(mine),
        onclick: () => toggleReaction(postId, emoji),
      }, h('span', null, emoji), h('span', { class: 'soc-count' }, all.length));
    }));
  }

  async function toggleReaction(postId, emoji) {
    const key = postId + emoji;
    if (S.busy.has(key)) return;
    S.busy.add(key);
    const state = S;
    const mine = (S.reactions.get(postId) || []).find((r) => r.user_id === S.user.id && r.emoji === emoji);
    try {
      if (mine) {
        await run(sb.from('post_reactions').delete()
          .eq('post_id', postId).eq('user_id', state.user.id).eq('emoji', emoji));
      } else {
        const { error } = await sb.from('post_reactions').insert({ post_id: postId, user_id: state.user.id, emoji });
        if (error && error.code !== '23505') throw error;
      }
      const rows = await run(sb.from('post_reactions').select('*').eq('post_id', postId));
      if (state !== S) return;
      S.reactions.set(postId, rows);
      document.querySelectorAll('[data-soc-reactions]').forEach((el) => {
        if (el.dataset.socReactions === String(postId)) el.replaceWith(reactionBar(postId));
      });
    } catch (e) {
      toast(errorES(e), true);
    } finally {
      state.busy.delete(key);
    }
  }

  function commentBlock(postId) {
    const list = S.comments.get(postId) || [];
    const open = S.openComments.has(postId);
    const wrap = h('div', { class: 'soc-comments', 'data-soc-comments': postId });
    const redraw = () => {
      if (wrap.isConnected) wrap.replaceWith(commentBlock(postId));
    };
    const toggle = btn(`💬 ${list.length} ${list.length === 1 ? 'comentario' : 'comentarios'} ${open ? '▴' : '▾'}`, () => {
      if (open) S.openComments.delete(postId);
      else S.openComments.add(postId);
      redraw();
    }, 'soc-btn-link', { 'aria-expanded': String(open) });
    wrap.append(toggle);

    // Cerrado: se muestra solo el último
    const visible = open ? list : list.slice(-1);
    if (visible.length) {
      wrap.append(h('ul', { class: 'soc-comment-list' }, visible.map((c) =>
        h('li', null,
          h('div', { class: 'soc-comment-text' }, h('strong', null, nameOf(c.user_id)), ' ', c.body),
          c.user_id === S.user.id
            ? btn('✕', () => deleteComment(c, redraw), 'soc-btn-icon', { 'aria-label': 'Borrar comentario' })
            : null))));
    }

    const input = h('input', {
      class: 'soc-input', maxlength: '500', placeholder: 'Escribe un comentario…', 'aria-label': 'Comentario',
      value: S.drafts[postId] || '',
      oninput: (e) => { S.drafts[postId] = e.target.value; },
    });
    const send = h('button', { type: 'submit', class: 'soc-btn soc-btn-primary soc-send' }, 'Enviar');
    wrap.append(h('form', {
      class: 'soc-row',
      onsubmit: async (e) => {
        e.preventDefault();
        const text = input.value.trim();
        if (!text || send.disabled) return;
        send.disabled = true;
        const state = S;
        try {
          const row = await run(sb.from('post_comments')
            .insert({ post_id: postId, user_id: state.user.id, body: text }).select().single());
          if (state !== S) return;
          S.comments.set(postId, [...(S.comments.get(postId) || []), row]);
          delete S.drafts[postId];
          S.openComments.add(postId);
          redraw();
        } catch (err) {
          toast(errorES(err), true);
          send.disabled = false;
        }
      },
    }, input, send));
    return wrap;
  }

  async function deleteComment(comment, redraw) {
    if (!window.confirm('¿Borrar este comentario?')) return;
    const state = S;
    try {
      await run(sb.from('post_comments').delete().eq('id', comment.id).eq('user_id', state.user.id));
      if (state !== S) return;
      S.comments.set(comment.post_id, (S.comments.get(comment.post_id) || []).filter((c) => c.id !== comment.id));
      redraw();
    } catch (e) {
      toast(errorES(e), true);
    }
  }

  /* ---------------------------------------------------------------- Feed */
  function renderFeed() {
    const filters = [['all', 'Todo'], ['photo', 'Fotos'], ['workout', 'Entrenos']];
    const posts = S.posts.filter((p) => S.filter === 'all' || p.post_type === S.filter);
    body.replaceChildren(
      btn('+ Subir foto', openUpload, 'soc-btn-primary soc-btn-big'),
      h('div', { class: 'soc-chips' }, filters.map(([key, label]) =>
        btn(label, () => { S.filter = key; renderFeed(); }, 'soc-chip' + (S.filter === key ? ' soc-active' : '')))),
      posts.length ? h('div', { class: 'soc-stack' }, posts.map(postCard))
        : empty('No hay publicaciones en los últimos 14 días. ¡Estrena el muro!'));
  }

  function postCard(post) {
    const own = post.user_id === S.user.id;
    const category = (CATEGORIES.find(([k]) => k === post.category) || [null, 'Otro'])[1];
    return h('article', { class: 'soc-card soc-post' },
      identity(post.user_id, `${timeLabel(post.created_at)} · ${category}`,
        post.is_private ? h('span', { class: 'soc-private' }, 'Privado') : null),
      post.post_type === 'workout' ? workoutCard(post.workout_data) : null,
      post.image_path ? photoBox(post) : null,
      post.caption ? h('p', { class: 'soc-caption' }, post.caption) : null,
      own ? h('div', { class: 'soc-row soc-own-actions' },
        btn(post.is_private ? 'Hacer público' : 'Mantener privado', (e) => togglePrivacy(post, e.currentTarget), 'soc-btn-ghost soc-btn-small'),
        btn('Borrar', (e) => deletePost(post, e.currentTarget), 'soc-btn-danger soc-btn-small')) : null,
      reactionBar(post.id),
      commentBlock(post.id));
  }

  async function togglePrivacy(post, button) {
    button.disabled = true;
    try {
      const rows = await run(sb.from('posts').update({ is_private: !post.is_private })
        .eq('id', post.id).eq('user_id', S.user.id).select('id'));
      if (!rows.length) throw new Error('permission denied');
      await refreshPosts();
    } catch (e) {
      toast(errorES(e), true);
      button.disabled = false;
    }
  }

  async function deletePost(post, button) {
    if (!window.confirm('¿Borrar esta publicación? No se puede deshacer.')) return;
    button.disabled = true;
    try {
      const rows = await run(sb.from('posts').delete().eq('id', post.id).eq('user_id', S.user.id).select('id'));
      if (!rows.length) throw new Error('permission denied');
      if (post.image_path) await removeFile(post.image_path);
      toast('Publicación borrada');
      await refreshPosts();
    } catch (e) {
      toast(errorES(e), true);
      button.disabled = false;
    }
  }

  /* ---------------------------------------------------------------- Subir foto */
  function openUpload() {
    const picker = imagePicker();
    const category = h('select', { class: 'soc-input' }, CATEGORIES.map(([k, label]) => h('option', { value: k }, label)));
    const caption = h('textarea', { class: 'soc-input', rows: '2', maxlength: '300', placeholder: 'Pie de foto (opcional)' });
    const priv = h('input', { type: 'checkbox', class: 'soc-switch' });
    const msg = h('p', { class: 'soc-msg', role: 'alert' });
    let modal = null;

    const submit = btn('Publicar', async () => {
      const file = picker.getFile();
      if (!file) { msg.textContent = 'Elige primero una foto.'; return; }
      submit.disabled = true;
      submit.textContent = 'Subiendo…';
      msg.textContent = '';
      const uid = S.user.id;
      let path = '';
      try {
        path = await uploadImage(`${uid}/post-${Date.now()}.jpg`, file, 1080);
        await run(sb.from('posts').insert({
          user_id: uid,
          post_type: 'photo',
          category: category.value,
          caption: caption.value.trim() || null,
          image_path: path,
          is_private: priv.checked,
          post_date: todayStr(),
        }));
      } catch (e) {
        if (path) await removeFile(path);
        msg.textContent = errorES(e);
        submit.disabled = false;
        submit.textContent = 'Publicar';
        return;
      }
      modal.close();
      toast(priv.checked ? 'Foto guardada en privado' : '¡Foto publicada!');
      refreshPosts().catch((e) => toast(errorES(e), true));
    }, 'soc-btn-primary');

    modal = openModal(h('div', { class: 'soc-modal' },
      h('div', { class: 'soc-modal-head' },
        h('h2', { class: 'soc-title' }, 'Subir foto'),
        btn('✕', () => modal.close(), 'soc-btn-icon', { 'aria-label': 'Cerrar' })),
      picker.el,
      h('label', { class: 'soc-label' }, 'Categoría', category),
      caption,
      h('label', { class: 'soc-toggle' }, h('span', null, 'Mantener en privado'), priv),
      msg,
      submit), { onClose: picker.release });
  }

  /* ---------------------------------------------------------------- Auto-publicación */
  function localWorkouts() {
    const list = readLocal('app_workouts', []);
    return Array.isArray(list) ? list.filter((w) => w && w.id !== undefined && w.id !== null) : [];
  }
  function seenIds() {
    const list = readLocal(SEEN_KEY, null);
    return Array.isArray(list) ? list.map(String) : null;
  }
  function markSeen(ids) {
    writeLocal(SEEN_KEY, [...new Set([...(seenIds() || []), ...ids.map(String)])]);
  }
  function initSeenWorkouts() {
    if (seenIds() === null) writeLocal(SEEN_KEY, localWorkouts().map((w) => String(w.id)));
  }

  function checkWorkouts() {
    if (!isMember()) return;
    const seen = seenIds();
    if (seen === null) return initSeenWorkouts();
    const fresh = localWorkouts().filter((w) => !seen.includes(String(w.id)));
    if (S.profile.auto_publish_workouts === false) {
      markSeen(fresh.map((w) => w.id));
      return;
    }
    fresh.forEach((w) => {
      const id = String(w.id);
      if (id !== workoutModalOpen && !workoutQueue.some((q) => String(q.id) === id)) workoutQueue.push(w);
    });
    nextWorkoutModal();
  }

  function nextWorkoutModal() {
    if (workoutModalOpen !== null || !isMember()) return;
    let workout = null;
    while (workoutQueue.length && !workout) {
      const queued = workoutQueue.shift();
      // Se relee por si se ha editado o borrado mientras esperaba
      workout = localWorkouts().find((w) => String(w.id) === String(queued.id)) || null;
    }
    if (workout) openWorkoutModal(workout);
  }

  function openWorkoutModal(workout) {
    const id = String(workout.id);
    workoutModalOpen = id;
    const uid = S.user.id;
    const picker = imagePicker();
    const note = h('textarea', { class: 'soc-input', rows: '2', maxlength: '300', placeholder: 'Nota (opcional)' });
    const msg = h('p', { class: 'soc-msg', role: 'alert' });
    const exercises = (Array.isArray(workout.exercises) ? workout.exercises : []).map((e) => ({
      exerciseId: e.exerciseId, name: e.name, weight: e.weight, reps: e.reps, sets: e.sets,
    }));
    const data = {
      routineName: workout.routineName || 'Entreno',
      date: workout.date || todayStr(),
      totalVolume: totalVolume(exercises),
      exercises,
    };
    let modal = null;
    const buttons = [];
    const busy = (on) => buttons.forEach((b) => { b.disabled = on; });

    async function publish(isPrivate) {
      busy(true);
      msg.textContent = '';
      let path = '';
      try {
        const file = picker.getFile();
        if (file) path = await uploadImage(`${uid}/post-${Date.now()}.jpg`, file, 1080);
        const { error } = await sb.from('posts').insert({
          user_id: uid,
          post_type: 'workout',
          category: 'entreno',
          caption: note.value.trim() || null,
          image_path: path || null,
          workout_local_id: id,
          workout_data: data,
          is_private: isPrivate,
          post_date: todayStr(),
        });
        if (error) {
          if (error.code !== '23505') throw error; // 23505: ya estaba publicado
          if (path) await removeFile(path);
        }
      } catch (e) {
        if (path) await removeFile(path);
        msg.textContent = errorES(e);
        busy(false);
        return;
      }
      markSeen([id]);
      modal.close();
      toast(isPrivate ? 'Entreno guardado en privado' : '¡Entreno publicado en Social!');
      refreshPosts().catch((e) => toast(errorES(e), true));
    }

    buttons.push(
      btn('Publicar en Social', () => publish(false), 'soc-btn-primary'),
      btn('Mantener en privado', () => publish(true), 'soc-btn-ghost'));
    const closeButton = btn('✕', () => { markSeen([id]); modal.close(); }, 'soc-btn-icon',
      { 'aria-label': 'Cerrar sin publicar', title: 'Cerrar sin publicar' });
    buttons.push(closeButton);

    modal = openModal(h('div', { class: 'soc-modal' },
      h('div', { class: 'soc-modal-head' },
        h('h2', { class: 'soc-title' }, '¡Entreno guardado! 💪'),
        closeButton),
      workoutCard(data),
      note,
      h('details', { class: 'soc-details' },
        h('summary', null, 'Añadir foto post-entreno (opcional)'),
        picker.el),
      msg,
      buttons[0],
      buttons[1]), {
      dismissable: false,
      onClose() {
        picker.release();
        workoutModalOpen = null;
        setTimeout(nextWorkoutModal, 0);
      },
    });
  }

  /* ---------------------------------------------------------------- Archivo */
  async function loadArchive() {
    const gen = generation;
    const uid = S.user.id;
    const posts = await fetchAll(() => sb.from('posts').select('*')
      .not('image_path', 'is', null)
      .gte('post_date', addDays(todayStr(), -364))
      .or(`is_private.eq.false,user_id.eq.${uid}`)
      .order('created_at', { ascending: false }).order('id'));
    await signPaths(posts.map((p) => p.image_path));
    if (gen === generation) S.archive = posts;
  }

  function archiveFiltered() {
    return (S.archive || []).filter((p) =>
      (S.archiveMonth === 'all' || p.post_date.startsWith(S.archiveMonth)) &&
      (S.archivePerson === 'all' || p.user_id === S.archivePerson));
  }

  async function renderArchive() {
    if (!S.archive) {
      body.replaceChildren(spinner('Cargando el archivo…'));
      const state = S;
      try {
        await loadArchive();
      } catch (e) {
        if (state === S && S.tab === 'archive') {
          body.replaceChildren(empty(errorES(e)), btn('Reintentar', renderArchive, 'soc-btn-primary'));
        }
        return;
      }
      if (state !== S || S.tab !== 'archive' || !S.archive) return;
    }

    const months = [...new Set(S.archive.map((p) => p.post_date.slice(0, 7)))].sort().reverse();
    const people = [...new Set(S.archive.map((p) => p.user_id))].sort((a, b) => nameOf(a).localeCompare(nameOf(b), 'es'));
    if (!months.includes(S.archiveMonth)) S.archiveMonth = 'all';
    if (!people.includes(S.archivePerson)) S.archivePerson = 'all';
    const posts = archiveFiltered();

    const select = (label, current, options, onchange) => h('label', { class: 'soc-label' }, label,
      h('select', { class: 'soc-input', value: current, onchange: (e) => { onchange(e.target.value); renderArchive(); } },
        options.map(([v, text]) => h('option', { value: v }, text))));

    body.replaceChildren(
      h('div', { class: 'soc-row soc-row-equal' },
        select('Mes', S.archiveMonth, [['all', 'Todos'], ...months.map((m) => [m, monthLabel(m)])], (v) => { S.archiveMonth = v; }),
        select('Persona', S.archivePerson, [['all', 'Todos'], ...people.map((id) => [id, nameOf(id)])], (v) => { S.archivePerson = v; })),
      btn(`▶ Ver Recap (${posts.length})`, () => openRecap([...posts].reverse(), 0), 'soc-btn-primary soc-btn-big', { disabled: !posts.length }),
      posts.length ? h('div', { class: 'soc-grid' }, posts.map((p, i) => {
        const locked = isLocked(p);
        return h('button', {
          type: 'button',
          class: 'soc-thumb' + (locked ? ' soc-locked' : ''),
          'aria-label': `${nameOf(p.user_id)}, ${dayLabel(p.post_date)}`,
          onclick: () => openRecap([...posts].reverse(), posts.length - 1 - i),
        },
          h('img', { src: signed(p.image_path), alt: '', loading: 'lazy' }),
          locked ? h('span', { class: 'soc-thumb-lock' }, '🔒') : null,
          p.is_private ? h('span', { class: 'soc-thumb-private' }, 'Privado') : null);
      })) : empty('No hay fotos con estos filtros.'));
  }

  async function openRecap(posts, start) {
    if (!posts.length) return;
    const state = S;
    let index = start;
    let touchX = null;
    const stage = h('div', { class: 'soc-recap-stage' }, spinner());
    const counter = h('span', { class: 'soc-recap-counter' });
    const prev = btn('‹ Anterior', () => go(-1), 'soc-btn-ghost');
    const next = btn('Siguiente ›', () => go(1), 'soc-btn-ghost');
    let ready = false;
    let modal = null;

    function go(step) {
      const target = index + step;
      if (!ready || target < 0 || target >= posts.length) return;
      index = target;
      draw();
    }
    async function draw() {
      const post = posts[index];
      counter.textContent = `${index + 1}/${posts.length}`;
      prev.disabled = index === 0;
      next.disabled = index === posts.length - 1;
      await signPaths([post.image_path]); // renueva la URL si ha caducado
      if (posts[index] !== post) return;
      stage.replaceChildren(
        identity(post.user_id, dayLabel(post.post_date),
          post.is_private ? h('span', { class: 'soc-private' }, 'Privado') : null),
        photoBox(post, 'soc-recap-photo'),
        post.caption ? h('p', { class: 'soc-caption' }, post.caption) : h('span'),
        reactionBar(post.id));
      stage.scrollTop = 0;
    }

    modal = openModal(h('div', { class: 'soc-recap' },
      h('div', { class: 'soc-modal-head' },
        h('h2', { class: 'soc-title' }, 'Recap'),
        counter,
        btn('✕', () => modal.close(), 'soc-btn-icon', { 'aria-label': 'Cerrar' })),
      stage,
      h('div', { class: 'soc-row soc-row-equal' }, prev, next)), {
      cls: 'soc-overlay-full',
      onKey(e) {
        if (e.key === 'ArrowLeft') go(-1);
        if (e.key === 'ArrowRight') go(1);
      },
    });
    stage.addEventListener('touchstart', (e) => { touchX = e.touches[0].clientX; }, { passive: true });
    stage.addEventListener('touchend', (e) => {
      if (touchX === null) return;
      const dx = e.changedTouches[0].clientX - touchX;
      touchX = null;
      if (Math.abs(dx) > 60) go(dx < 0 ? 1 : -1);
    }, { passive: true });

    try {
      const rows = await loadSocialRows(posts.map((p) => p.id));
      if (state !== S) return;
      mergeSocial(posts.map((p) => p.id), rows);
    } catch (e) {
      toast(errorES(e), true);
    }
    ready = true;
    draw();
  }

  /* ---------------------------------------------------------------- Mes */
  function renderMonth() {
    const current = monthNow();
    const months = [...new Set([current, ...S.tags.map((t) => t.month_key), ...S.roasts.map((r) => r.month_key)])]
      .sort().reverse();
    if (!months.includes(S.month)) S.month = current;
    const month = S.month;

    const myTag = tagRow(S.user.id, current);
    if (month === current && myTag && readLocal(TAG_MONTH_KEY, null) !== current) {
      S.newTagCard = true;
      writeLocal(TAG_MONTH_KEY, current);
    }

    const [y, m, d] = todayStr().split('-').map(Number);
    const closing = month === current && d >= new Date(Date.UTC(y, m, 0)).getUTCDate() - 2;

    const people = [...S.members.keys()].sort((a, b) => nameOf(a).localeCompare(nameOf(b), 'es'));

    body.replaceChildren(...[
      h('label', { class: 'soc-label' }, 'Mes',
        h('select', { class: 'soc-input', value: month, onchange: (e) => { S.month = e.target.value; renderMonth(); } },
          months.map((k) => h('option', { value: k }, monthLabel(k))))),
      S.newTagCard && month === current && myTag
        ? h('div', { class: 'soc-card soc-newtag' },
          h('h3', { class: 'soc-title' }, 'Nuevo mes, nueva etiqueta'),
          tagBadge(myTag)) : null,
      closing ? h('div', { class: 'soc-banner' }, 'Cierre de mes — lista oficial') : null,
      h('div', { class: 'soc-stack' }, people.map((id) => {
        const p = member(id);
        const roast = S.roasts.find((r) => r.user_id === id && r.month_key === month);
        const tag = tagRow(id, month);
        return h('div', { class: 'soc-card soc-member' },
          h('div', { class: 'soc-identity' },
            avatar(id),
            h('div', { class: 'soc-identity-text' },
              h('div', { class: 'soc-identity-line' },
                h('strong', null, nameOf(id)),
                p.nickname ? h('span', { class: 'soc-nick' }, `“${p.nickname}”`) : null),
              h('div', { class: 'soc-identity-line' }, tagBadge(tag) || h('span', { class: 'soc-muted soc-small' }, 'Sin etiqueta')))),
          roast ? h('p', { class: 'soc-roast' }, roast.phrase_text)
            : h('p', { class: 'soc-muted soc-small' }, 'Sin frase este mes'));
      })),
      phraseBlock(),
    ].filter(Boolean));
  }

  function phraseBlock() {
    const input = h('input', { class: 'soc-input', maxlength: '200', placeholder: 'Nueva frase de broma…', 'aria-label': 'Nueva frase' });
    const add = h('button', { type: 'submit', class: 'soc-btn soc-btn-primary soc-send' }, 'Añadir');

    async function onSubmit(e) {
      e.preventDefault();
      const text = input.value.trim();
      if (!text || add.disabled) return;
      add.disabled = true;
      const state = S;
      try {
        const row = await run(sb.from('roast_phrases').insert({ text, added_by: state.user.id }).select().single());
        if (state !== S) return;
        S.phrases.unshift(row);
        toast('Frase añadida al bote');
        if (S.tab === 'month') renderMonth();
      } catch (err) {
        toast(errorES(err), true);
        add.disabled = false;
      }
    }

    async function remove(phrase) {
      if (!window.confirm('¿Borrar esta frase del bote?')) return;
      const state = S;
      try {
        const rows = await run(sb.from('roast_phrases').delete()
          .eq('id', phrase.id).eq('added_by', state.user.id).select('id'));
        if (!rows.length) throw new Error('permission denied');
        if (state !== S) return;
        S.phrases = S.phrases.filter((p) => p.id !== phrase.id);
        if (S.tab === 'month') renderMonth();
      } catch (err) {
        toast(errorES(err), true);
      }
    }

    return h('details', {
      class: 'soc-card soc-details',
      open: S.phrasesOpen,
      ontoggle: (e) => { S.phrasesOpen = e.target.open; },
    },
      h('summary', null, 'Añadir frases de broma al bote'),
      h('p', { class: 'soc-muted soc-small' }, 'Entrarán en los sorteos de los próximos meses.'),
      h('form', { class: 'soc-row', onsubmit: onSubmit }, input, add),
      h('ul', { class: 'soc-phrases' }, S.phrases.map((p) =>
        h('li', null,
          h('span', null, p.text),
          p.added_by === S.user.id
            ? btn('✕', () => remove(p), 'soc-btn-icon', { 'aria-label': 'Borrar frase' }) : null))));
  }

  /* ---------------------------------------------------------------- Perfil */
  async function updateProfile(changes) {
    const state = S;
    const row = await run(sb.from('profiles')
      .update(Object.assign({}, changes, { updated_at: new Date().toISOString() }))
      .eq('id', state.user.id).select().single());
    if (state !== S) return;
    S.profile = row;
    S.members.set(row.id, row);
  }

  function renderProfile() {
    const p = S.profile;
    const current = tagRow(S.user.id, monthNow());
    const history = S.tags
      .filter((t) => t.user_id === S.user.id && t.month_key < monthNow())
      .sort((a, b) => b.month_key.localeCompare(a.month_key))
      .slice(0, 12);

    const name = h('input', { class: 'soc-input', required: true, maxlength: '40', value: p.display_name || '' });
    const nick = h('input', { class: 'soc-input', maxlength: '30', value: p.nickname || '' });
    const save = h('button', { type: 'submit', class: 'soc-btn soc-btn-primary' }, 'Guardar');

    const file = h('input', {
      type: 'file', accept: 'image/*', class: 'soc-file',
      onchange: async (e) => {
        const picked = e.target.files && e.target.files[0];
        e.target.value = '';
        if (!picked) return;
        const state = S;
        toast('Subiendo foto de perfil…');
        try {
          const path = await uploadImage(`${state.user.id}/avatar.jpg`, picked, 320, true);
          await updateProfile({ avatar_url: path });
          await signPaths([path]);
          if (state === S && S.tab === 'profile') renderProfile();
        } catch (err) {
          toast(errorES(err), true);
        }
      },
    });

    const auto = h('input', {
      type: 'checkbox', class: 'soc-switch',
      onchange: async (e) => {
        const box = e.target;
        box.disabled = true;
        try {
          // Los entrenos guardados hasta ahora no se preguntan al reactivar
          if (box.checked) markSeen(localWorkouts().map((w) => w.id));
          await updateProfile({ auto_publish_workouts: box.checked });
        } catch (err) {
          box.checked = !box.checked;
          toast(errorES(err), true);
        }
        box.disabled = false;
      },
    });
    auto.checked = p.auto_publish_workouts !== false;

    body.replaceChildren(
      h('div', { class: 'soc-card soc-center' },
        avatar(S.user.id, 'soc-avatar-big'),
        h('label', { class: 'soc-btn soc-btn-ghost soc-filebtn' }, 'Cambiar foto', file),
        h('div', null, tagBadge(current) || h('span', { class: 'soc-muted' }, 'Sin etiqueta este mes'))),
      h('form', {
        class: 'soc-card soc-form',
        onsubmit: async (e) => {
          e.preventDefault();
          if (!name.value.trim()) return;
          save.disabled = true;
          try {
            await updateProfile({ display_name: name.value.trim(), nickname: nick.value.trim() });
            toast('Perfil guardado');
          } catch (err) {
            toast(errorES(err), true);
          }
          save.disabled = false;
        },
      },
        h('label', { class: 'soc-label' }, 'Nombre', name),
        h('label', { class: 'soc-label' }, 'Mote', nick),
        save),
      h('div', { class: 'soc-card' },
        h('h3', { class: 'soc-title' }, 'Etiquetas anteriores'),
        history.length
          ? h('ul', { class: 'soc-history' }, history.map((t) => h('li', null, h('span', null, monthLabel(t.month_key)), tagBadge(t))))
          : h('p', { class: 'soc-muted soc-small' }, 'Aún no hay historial.')),
      h('div', { class: 'soc-card' },
        h('label', { class: 'soc-toggle' }, h('span', null, 'Preguntar para publicar entrenos al guardar'), auto)),
      btn('Cerrar sesión', signOut, 'soc-btn-danger'));
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
