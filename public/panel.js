'use strict';
const $ = (id) => document.getElementById(id);

// ---------- ícones ----------
const ICONS = {
  logo: '<rect x="2" y="3" width="20" height="18" rx="3" stroke-width="2.2"/><path d="M9.5 8.5v7l6-3.500z" fill="currentColor"/>',
  home: '<path d="M3 11l9-8 9 8M5 9.500V21h14V9.500M10 21v-6h4v6"/>',
  layers: '<path d="M12 3l9 5-9 5-9-5zM3 12.500l9 5 9-5M3 17l9 5 9-5"/>',
  monitor: '<rect x="3" y="4" width="18" height="13" rx="2"/><path d="M8 21h8M12 17v4"/>',
  single: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M12 4v16"/>',
  image: '<rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="8.500" cy="9.500" r="1.500"/><path d="M21 16l-5-5L5 20"/>',
  video: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M10 9v6l5-3z"/>',
  calendar: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M16 3v4M8 3v4M3 10h18"/>',
  chart: '<path d="M5 20v-6M12 20V4M19 20v-9"/>',
  gear: '<circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M4.900 4.900L7 7M17 17l2.100 2.100M19.100 4.900L17 7M7 17l-2.100 2.100"/><circle cx="12" cy="12" r="7"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="M20 20l-4-4"/>',
  down: '<path d="M6 9l6 6 6-6"/>',
  plus: '<rect x="3" y="4" width="18" height="13" rx="2"/><path d="M12 7.500v6M9 10.500h6M8 21h8M12 17v4"/>',
  pencil: '<path d="M4 20l1-4L16 5l3 3L8 19zM14 7l3 3"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  arrow: '<path d="M4 12h15M13 6l6 6-6 6"/>',
  play: '<path d="M7 4v16l13-8z" fill="currentColor"/>',
  pause: '<path d="M8 4v16M16 4v16" stroke-width="3.500"/>',
  prev: '<path d="M6 5v14M19 5l-10 7 10 7z"/>',
  next: '<path d="M18 5v14M5 5l10 7-10 7z"/>',
  full: '<path d="M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5"/>',
  power: '<path d="M12 3v9M6.500 7a8 8 0 1 0 11 0"/>',
};
const svg = (name) => `<svg viewBox="0 0 24 24" aria-hidden="true">${ICONS[name]}</svg>`;
function icon(name) {
  const node = document.createElement('span');
  node.dataset.icon = name;
  node.innerHTML = svg(name); // só conteúdo fixo da tabela acima
  return node;
}

// ---------- utilidades ----------
function el(tag, props, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children.flat().filter((c) => c !== null && c !== undefined && c !== false && c !== ''));
  return node;
}
const btn = (text, onclick, cls = '', ico, props) =>
  el('button', { type: 'button', className: `btn ${cls}`, onclick, ...props }, ico && icon(ico), text);
const link = (text, onclick, ico, after) =>
  el('button', { type: 'button', className: 'link', onclick }, ico && icon(ico), text, after && icon(after));
const clock = (s) => {
  s = Math.max(0, Math.round(s));
  const h = Math.floor(s / 3600);
  const m = String(Math.floor(s / 60) % 60).padStart(2, '0');
  return (h ? h + ':' : '') + m + ':' + String(s % 60).padStart(2, '0');
};
const hours = (s) => (s >= 3600 ? `${Math.floor(s / 3600)} h ${Math.floor(s / 60) % 60} min`
  : s >= 60 ? `${Math.floor(s / 60)} min` : `${s} s`);
const size = (b) => (b > 1e9 ? (b / 1e9).toFixed(1) + ' GB' : b > 1e6 ? (b / 1e6).toFixed(1) + ' MB' : Math.ceil(b / 1e3) + ' KB');
const short = (name) => name.replace(/\.[^.]+$/, '');
const thumb = (name) => '/api/thumb?name=' + encodeURIComponent(name);
const picture = (name, cls = 'thumb') => (name
  ? el('img', { src: thumb(name), alt: '', loading: 'lazy', className: cls, draggable: false })
  : el('span', { className: cls }));
const DAYS = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];

let data = null;
let route = 'visao';
let selection = {}; // playlist e TV abertas
const selected = new Set(); // arquivos marcados na biblioteca
let refresh = () => {}; // redesenha a tela atual sem recriar a prévia nem formulários
let drawn = '';
let dragging = null;
let preview = null;

function toast(message) {
  $('toast').textContent = message;
  $('toast').hidden = false;
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => { $('toast').hidden = true; }, 5000);
}

async function request(action, body) {
  const res = await fetch('/api/' + action, {
    method: 'POST', headers: { 'X-Panel': '1' }, body: JSON.stringify(body || {}),
  }).catch(() => { throw new Error('Sem conexão com o servidor'); });
  const json = await res.json();
  if (!res.ok) throw new Error(json.error);
  return json;
}

async function post(action, body) {
  let result = null;
  try { result = await request(action, body); } catch (e) { toast(e.message); }
  await load();
  return result;
}

let loading = 0;
async function load() {
  const turn = ++loading;
  try {
    const res = await fetch('/api/state');
    const json = await res.json();
    if (turn !== loading) return; // chegou depois de uma resposta mais nova
    if (!res.ok) throw new Error(json.error);
    data = json;
    render();
  } catch {
    $('system').textContent = 'Sem conexão';
    $('system').className = 'system error';
  }
}

// ---------- dados derivados ----------
const media = (name) => data.videos.find((v) => v.name === name);
const playlist = (id) => data.playlists.find((p) => p.id === id);
const itemsOf = (source) => (!source ? [] : source.type === 'video' ? (media(source.name) ? [source.name] : [])
  : source.id === 'all' ? data.videos.map((v) => v.name) : playlist(source.id)?.items || []);
const sourceName = (source) => (!source ? 'Desligada' : source.type === 'video' ? short(source.name)
  : source.id === 'all' ? 'Todos os arquivos' : playlist(source.id)?.name || '—');
const sourceKey = (s) => (s ? (s.type === 'video' ? `video:${s.name}` : `playlist:${s.id}`) : '');
const parseSource = (key) => {
  if (!key) return null;
  const i = key.indexOf(':');
  const [type, value] = [key.slice(0, i), key.slice(i + 1)];
  return type === 'video' ? { type, name: value } : { type, id: value };
};
const seconds = (name) => (media(name)?.image ? data.settings.imageSeconds : media(name)?.duration || 0);
const total = (names) => names.reduce((sum, n) => sum + seconds(n), 0);
const isGeneral = (source) => sourceKey(data.onAir) === sourceKey(source);

function sourceOptions(current, first) {
  const option = (value, textContent) => el('option', { value, textContent, selected: value === current });
  return [first !== undefined && option('', first),
    el('optgroup', { label: 'Playlists' }, option('playlist:all', 'Todos os arquivos'),
      data.playlists.map((p) => option(`playlist:${p.id}`, p.name))),
    el('optgroup', { label: 'Um arquivo em loop' }, data.videos.map((v) => option(`video:${v.name}`, short(v.name))))];
}

// ---------- janelas e menus ----------
function dialog(title, content, submit, okText = 'Salvar', danger = false) {
  const box = $('dialog');
  const error = el('div', { className: 'error', role: 'alert' });
  const form = el('form', {}, el('h2', { textContent: title }), el('div', { className: 'form' }, content), error,
    el('div', { className: 'foot' },
      btn(submit ? 'Cancelar' : 'Fechar', () => box.close()),
      submit && el('button', { className: `btn ${danger ? 'danger' : 'primary'}`, textContent: okText })));
  form.onsubmit = async (e) => {
    e.preventDefault();
    try {
      await submit(new FormData(form));
      box.close();
    } catch (err) { error.textContent = err.message; }
    await load();
  };
  box.replaceChildren(form);
  box.showModal();
}
const confirmDialog = (title, message, action, okText) =>
  dialog(title, el('p', { textContent: message }), action, okText, true);
const field = (label, props) => el('label', {}, label, el('input', { type: 'text', autocomplete: 'off', ...props }));
const picker = (label, name, ...options) => el('label', {}, label, el('select', { name }, ...options));

let menuNode = null;
function closeMenu() {
  menuNode?.remove();
  menuNode = null;
}
function openMenu(anchor, entries) {
  closeMenu();
  menuNode = el('div', { className: 'popup' }, entries.filter(Boolean).map(([textContent, action, className = '']) =>
    el('button', { type: 'button', textContent, className, onclick: () => { closeMenu(); action(); } })));
  document.body.append(menuNode);
  const at = anchor.getBoundingClientRect();
  const bottom = at.bottom + menuNode.offsetHeight > innerHeight;
  menuNode.style.left = `${Math.max(8, at.right - menuNode.offsetWidth) + scrollX}px`;
  menuNode.style.top = `${(bottom ? at.top - menuNode.offsetHeight : at.bottom) + scrollY}px`;
}
const more = (label, entries) => el('button', { type: 'button', className: 'more', textContent: '•••', ariaLabel: 'Ações de ' + label,
  onclick: (e) => { e.stopPropagation(); openMenu(e.currentTarget, entries()); } });
addEventListener('click', (e) => {
  if (menuNode && !menuNode.contains(e.target)) closeMenu();
  if (!e.target.closest('.search')) $('results').hidden = true;
});

// ---------- ações ----------
const go = (name, extra) => {
  Object.assign(selection, extra);
  if (location.hash === '#' + name) enter(); else location.hash = name;
};
const tvUrl = (id) => `${data.urls[0] || location.origin}/?tv=${id}`;

function playerForm(p) {
  dialog(p ? 'Editar TV' : 'Adicionar player', [
    field('Nome da TV', { name: 'name', value: p?.name || '', required: true, placeholder: 'Ex.: Recepção' }),
    field('Localização / Departamento', { name: 'location', value: p?.location || '', placeholder: 'Ex.: Sede – Recepção' }),
    picker('Conteúdo', 'source', sourceOptions(sourceKey(p?.source), 'Seguir a transmissão geral')),
  ], async (f) => {
    const values = { name: f.get('name'), location: f.get('location'), source: parseSource(f.get('source')) };
    let id = p?.id;
    if (!id) id = (await request('player/create', values)).id;
    await request('player/update', { id, ...values });
    if (!p) setTimeout(() => showAddress(id));
  });
}

function showAddress(id) {
  dialog('Ligar esta TV', [
    el('p', { textContent: 'No navegador da TV (na mesma rede), abra o endereço abaixo. OK no controle remoto = tela cheia.' }),
    el('div', { className: 'code', textContent: tvUrl(id) }),
    el('p', { className: 'note', textContent: 'Se a imagem não aparecer numa TV antiga, acrescente &mjpeg ao final.' }),
  ]);
}

const playerMenu = (p) => () => [
  ['Ver tela individual', () => go('tela', { player: p.id })],
  ['Editar', () => playerForm(p)],
  ['Endereço da TV', () => showAddress(p.id)],
  [p.on === false ? 'Ligar esta TV' : 'Desligar esta TV', () => post('player/update', { id: p.id, on: p.on === false })],
  ['Excluir', () => confirmDialog('Excluir TV', `Excluir "${p.name}"? Se ela continuar aberta e o registro automático estiver ligado, reaparecerá.`,
    () => request('player/delete', { id: p.id }), 'Excluir'), 'danger'],
];

function playlistForm(p, items) {
  dialog(p ? 'Editar playlist' : 'Nova playlist', [
    field('Nome', { name: 'name', value: p?.name || '', required: true, maxLength: 80 }),
    field('Descrição', { name: 'description', value: p?.description || '', maxLength: 140, placeholder: 'Ex.: Vídeos, avisos e cultura' }),
  ], async (f) => {
    const values = { name: f.get('name'), description: f.get('description') };
    if (p) return request('playlist/update', { id: p.id, ...values });
    const { id } = await request('playlist/create', { ...values, items });
    selected.clear();
    setTimeout(() => go('playlists', { playlist: id }));
  }, p ? 'Salvar' : 'Criar');
}

const broadcast = (source, start) => post('onair', { ...source, start });

const playlistMenu = (id) => () => {
  const p = playlist(id);
  return [
    ['Abrir', () => go('playlists', { playlist: id })],
    itemsOf({ type: 'playlist', id }).length && ['Transmitir (geral)', () => broadcast({ type: 'playlist', id })],
    p && ['Editar', () => playlistForm(p)],
    p && ['Excluir', () => confirmDialog('Excluir playlist', `Excluir "${p.name}"? Os arquivos continuam na biblioteca.`,
      () => request('playlist/delete', { id }), 'Excluir'), 'danger'],
  ];
};

const mediaMenu = (name) => () => [
  ['Transmitir só este (geral)', () => broadcast({ type: 'video', name })],
  ['Adicionar a uma playlist', () => addToPlaylist([name])],
  ['Renomear', () => dialog('Renomear arquivo', field('Novo nome', { name: 'name', value: short(name), required: true }),
    (f) => request('video/rename', { name, newName: f.get('name') }))],
  ['Excluir do disco', () => confirmDialog('Excluir arquivo', `Excluir "${name}" do disco? Não dá para desfazer.`,
    async () => { await request('video/delete', { name }); selected.delete(name); }, 'Excluir'), 'danger'],
];

function addToPlaylist(names) {
  if (!data.playlists.length) return playlistForm(null, names);
  dialog(`Adicionar ${names.length} arquivo(s)`, picker('Playlist', 'id',
    data.playlists.map((p) => el('option', { value: p.id, textContent: p.name }))),
  async (f) => {
    await request('playlist/add', { id: f.get('id'), names });
    selected.clear();
  }, 'Adicionar');
}

function pickFiles(list) {
  const rest = data.videos.filter((v) => !list.items.includes(v.name));
  dialog('Adicionar à playlist ' + list.name, el('fieldset', {}, rest.length ? rest.map((v) =>
    el('label', { className: 'check' }, el('input', { type: 'checkbox', name: 'n', value: v.name }), short(v.name)))
    : 'Todos os arquivos já estão nesta playlist.'),
  async (f) => request('playlist/add', { id: list.id, names: f.getAll('n') }), 'Adicionar');
}

function scheduleForm(entry) {
  const days = entry?.days || [0, 1, 2, 3, 4, 5, 6];
  const checks = (name, list, on) => list.map(([value, label]) => el('label', { className: 'check' },
    el('input', { type: 'checkbox', name, value, checked: on.includes(value) }), label));
  dialog(entry ? 'Editar programação' : 'Nova programação', [
    field('Conteúdo (nome)', { name: 'title', value: entry?.title || '', required: true, placeholder: 'Ex.: Avisos do dia' }),
    el('div', { className: 'pair' }, field('Início', { type: 'time', name: 'start', value: entry?.start || '08:00', required: true }),
      field('Fim', { type: 'time', name: 'end', value: entry?.end || '10:00', required: true })),
    picker('Exibir', 'source', sourceOptions(sourceKey(entry?.source) || 'playlist:all')),
    el('fieldset', {}, el('legend', { textContent: 'Dias' }), checks('d', DAYS.map((d, i) => [i, d]), days)),
    el('fieldset', {}, el('legend', { textContent: 'TVs (nenhuma marcada = todas)' }),
      data.players.length ? checks('p', data.players.map((p) => [p.id, p.name]), entry?.players || []) : 'Nenhuma TV cadastrada.'),
  ], (f) => request('schedule/save', { id: entry?.id, title: f.get('title'), start: f.get('start'), end: f.get('end'),
    source: parseSource(f.get('source')), days: f.getAll('d').map(Number), players: f.getAll('p') }));
}

// ---------- envio de arquivos ----------
let queue = Promise.resolve();
let pending = 0;
let uploadTarget = '';

function upload(file, target) {
  const bar = el('progress', { max: 1, value: 0 });
  const label = el('div', { textContent: `${file.name} — na fila` });
  const box = el('div', {}, label, bar);
  $('uploads').append(box);
  pending++;
  queue = queue.then(() => new Promise((done) => {
    const xhr = new XMLHttpRequest(); // fetch não informa progresso de envio
    xhr.open('POST', `/api/upload?name=${encodeURIComponent(file.name)}&playlist=${encodeURIComponent(target)}`);
    xhr.setRequestHeader('X-Panel', '1');
    xhr.upload.onprogress = (e) => {
      bar.value = e.loaded / e.total;
      label.textContent = `${file.name} — ${Math.round(bar.value * 100)}%`;
    };
    xhr.onloadend = () => {
      pending--;
      if (xhr.status === 200) box.remove();
      else {
        let error = 'falha no envio';
        try { error = JSON.parse(xhr.responseText).error; } catch { /* resposta sem JSON */ }
        label.textContent = `${file.name} — ${error}`;
        bar.remove();
        setTimeout(() => box.remove(), 10000);
      }
      load();
      done();
    };
    xhr.send(file);
  }));
}

function dropZone(text, target) {
  return el('button', { type: 'button', className: 'drop', textContent: text,
    onclick: () => { uploadTarget = target; $('files').click(); } });
}
// em qualquer tela: soltar arquivos envia (e, na tela de playlists, já entra na playlist aberta)
const hasFiles = (e) => [...e.dataTransfer.types].includes('Files');
addEventListener('dragover', (e) => {
  if (!hasFiles(e)) return;
  e.preventDefault();
  document.querySelector('.drop')?.classList.add('over');
});
addEventListener('dragleave', (e) => { if (!e.relatedTarget) document.querySelector('.drop')?.classList.remove('over'); });
addEventListener('drop', (e) => {
  if (!hasFiles(e)) return;
  e.preventDefault();
  document.querySelector('.drop')?.classList.remove('over');
  for (const f of e.dataTransfer.files) upload(f, route === 'playlists' ? selection.playlist || '' : '');
});
$('files').onchange = (e) => {
  for (const f of e.target.files) upload(f, uploadTarget);
  e.target.value = '';
};
addEventListener('beforeunload', (e) => { if (pending) e.preventDefault(); });

// ---------- prévia ----------
// getSpec: "default", "player:<id>"; getSource: o que essa prévia deve estar mostrando
function createPreview(getSpec, getSource) {
  const frame = el('iframe', { title: 'Prévia da transmissão', allow: 'autoplay' });
  const screen = el('div', { className: 'screen' }, frame);
  const fill = el('span');
  const time = el('span', { className: 'time' });
  const name = el('div', { className: 'now' });
  let paused = false;
  const player = () => frame.contentWindow;
  const control = (ico, label, onclick) => el('button', { type: 'button', title: label, ariaLabel: label, onclick }, icon(ico));
  const pause = control('pause', 'Pausar a prévia', () => {
    paused = !paused;
    player().userPaused = paused;
    const video = player().document.querySelector('video');
    if (paused) video?.pause(); else video?.play().catch(() => {});
    pause.replaceChildren(icon(paused ? 'play' : 'pause'));
  });
  const step = (n) => { const source = getSource(); if (source) post('skip', { source, step: n }); };
  const prev = control('prev', 'Anterior (em todas as TVs com este conteúdo)', () => step(-1));
  const next = control('next', 'Próximo (em todas as TVs com este conteúdo)', () => step(1));
  const node = el('div', {}, screen, el('div', { className: 'controls' }, pause, prev, next, time,
    el('div', { className: 'bar' }, fill), control('full', 'Tela cheia', () => screen.requestFullscreen())), name);

  return {
    node,
    update() {
      const spec = getSpec();
      const src = `/?preview=${encodeURIComponent(spec)}`;
      if (frame.getAttribute('src') !== src) {
        frame.setAttribute('src', src);
        paused = false;
        pause.replaceChildren(icon('pause'));
      }
      this.tick();
    },
    tick() {
      const source = getSource();
      const channel = source && data.channels.find((c) => c.source === sourceKey(source) && c.current);
      const current = channel?.current;
      const duration = current ? seconds(current) : 0;
      const elapsed = channel ? channel.elapsed + (Date.now() - fetched) / 1000 : 0;
      const at = duration ? (itemsOf(source).length === 1 ? elapsed % duration : Math.min(elapsed, duration)) : 0;
      fill.style.width = duration ? `${(at / duration) * 100}%` : '0';
      time.textContent = duration ? `${clock(at)} / ${clock(duration)}` : '';
      name.textContent = !source ? 'Transmissão desligada' : current ? short(current)
        : data.mode !== 'library' ? `Modo "${data.mode}"` : itemsOf(source).length ? 'Iniciando...' : 'Sem conteúdo (padrão de teste)';
      prev.disabled = next.disabled = itemsOf(source).length < 2;
    },
  };
}
let fetched = Date.now();
setInterval(() => preview?.tick(), 1000);

// ---------- telas ----------
const card = (...children) => el('section', { className: 'card' }, ...children);
const head = (title, ...actions) => el('div', { className: 'head' }, el('h2', { textContent: title }), ...actions);
const table = (columns, rows, empty) => (rows.length
  ? el('div', { className: 'table' }, el('table', {},
    el('thead', {}, el('tr', {}, columns.map((c) => el('th', { textContent: c })))),
    el('tbody', {}, rows.map((r) => el('tr', {}, r.map((c) => el('td', {}, c)))))))
  : el('div', { className: 'empty', textContent: empty }));
const status = (text, cls = '') => el('span', { className: `status ${cls}`, textContent: text });
const stat = (ico, label, value, cls = '') => el('div', { className: 'card stat' },
  el('i', { className: cls }, icon(ico)), el('div', {}, label, el('b', { textContent: value })));

function playersTable(players) {
  return table(['Nome da TV', 'Localização / Departamento', 'Playlist atual', 'Status', 'Ações'], players.map((p) => [
    el('div', { className: 'cell' }, icon('monitor'), el('b', { textContent: p.name })),
    p.location || '—',
    el('span', { textContent: sourceName(p.effective), title: p.scheduled ? `Programação: ${p.scheduled}` : '' }),
    status(p.online ? 'Online' : 'Offline', p.online ? 'ok' : 'bad'),
    more(p.name, playerMenu(p)),
  ]), 'Nenhuma TV ainda. Abra o endereço do servidor numa TV ou use "Adicionar player".');
}

const playerActions = () => [btn('Adicionar player', () => playerForm(), 'outline', 'plus'),
  btn('Nova playlist', () => playlistForm(), 'primary', 'layers')];

const todayEntries = () => data.schedule.filter((e) => e.days.includes(data.now.day));

function entryStatus(e) {
  const [h, m] = e.end.split(':').map(Number);
  if (e.active) return data.on ? status('Em exibição', 'ok') : status('Transmissão desligada');
  return status(e.start < e.end && h * 60 + m <= data.now.minutes ? 'Encerrado' : 'Programado');
}
const sourceIcon = (s) => icon(media(itemsOf(s)[0])?.image ? 'image' : 'video');

function scheduleTable(entries, full) {
  const columns = ['Horário', 'Conteúdo', 'Playlist', ...(full ? ['Dias', 'TVs'] : []), 'Status', ...(full ? ['Ações'] : [])];
  return table(columns, entries.map((e) => [
    `${e.start} – ${e.end}`,
    el('div', { className: 'cell' }, sourceIcon(e.source), e.title),
    sourceName(e.source),
    ...(full ? [e.days.length === 7 ? 'Todos' : e.days.map((d) => DAYS[d]).join(', '),
      e.all ? 'Todas' : e.players.map((id) => data.players.find((p) => p.id === id)?.name).join(', ')] : []),
    entryStatus(e),
    ...(full ? [more(e.title, () => [['Editar', () => scheduleForm(e)],
      ['Excluir', () => confirmDialog('Excluir programação', `Excluir "${e.title}"?`,
        () => request('schedule/delete', { id: e.id }), 'Excluir'), 'danger']])] : []),
  ]), full ? 'Nada programado. As TVs seguem a transmissão geral.' : 'Nada programado para hoje.');
}

function playlistRow(id, name, description) {
  const items = itemsOf({ type: 'playlist', id });
  return el('li', {}, picture(items[0]),
    el('div', { className: 'info' }, el('b', {}, el('a', { href: '#playlists', textContent: name,
      onclick: () => { selection.playlist = id; } })), el('small', { textContent: description })),
    el('span', { className: 'dur' }, icon('clock'), clock(total(items))),
    more(name, playlistMenu(id)));
}

const views = {
  visao: { title: 'Painel de controle', icon: 'home', label: 'Visão geral', build(root) {
    const stats = el('div', { className: 'stats' });
    const players = card();
    const schedule = card();
    const lists = card();
    preview = createPreview(() => 'default', () => data.general);
    const power = el('span');
    root.append(stats, el('div', { className: 'columns' }, el('div', {}, players, schedule),
      el('div', {}, card(head('Prévia da transmissão', power), preview.node), lists)));
    return () => {
      const online = data.players.filter((p) => p.online).length;
      stats.replaceChildren(
        stat('monitor', 'Telas online', online, 'green'),
        stat('monitor', 'Telas offline', data.players.length - online, 'red'),
        stat('layers', 'Playlists ativas', new Set(data.players.filter((p) => p.online && p.effective?.type === 'playlist')
          .map((p) => p.effective.id)).size),
        stat('calendar', 'Conteúdos programados', todayEntries().length));
      players.replaceChildren(head('Players', ...playerActions()), playersTable(data.players.slice(0, 5)),
        data.players.length > 5 ? el('p', {}, link(`Ver todas as ${data.players.length} TVs`, () => go('players'), null, 'arrow')) : '');
      schedule.replaceChildren(head('Programação de hoje', link('Editar programação', () => go('programacao'), 'pencil')),
        scheduleTable(todayEntries(), false));
      lists.replaceChildren(head('Playlists', link('Ver todas', () => go('playlists'), null, 'arrow')),
        el('ul', { className: 'items' }, data.playlists.length
          ? data.playlists.slice(0, 3).map((p) => playlistRow(p.id, p.name, p.description || `${p.items.length} arquivo(s)`))
          : playlistRow('all', 'Todos os arquivos', `${data.videos.length} arquivo(s) na biblioteca`)));
      power.replaceChildren(btn(data.on ? 'Desligar' : 'Ligar', togglePower, data.on ? 'small danger' : 'small primary', 'power'));
      preview.update();
    };
  } },

  playlists: { title: 'Playlists', icon: 'layers', label: 'Playlists', build(root) {
    const side = card();
    side.classList.add('side');
    const main = card();
    root.append(el('div', { className: 'split' }, side, main));
    return () => {
      if (selection.playlist !== 'all' && !playlist(selection.playlist)) selection.playlist = data.playlists[0]?.id || 'all';
      const id = selection.playlist;
      const list = playlist(id);
      const source = { type: 'playlist', id };
      const names = itemsOf(source);
      const channel = data.channels.find((c) => c.source === sourceKey(source) && c.current);
      side.replaceChildren(btn('Nova playlist', () => playlistForm(), 'primary', 'layers'), el('p'),
        ...[{ id: 'all', name: 'Todos os arquivos' }, ...data.playlists].map((p) => el('button', { type: 'button',
          className: p.id === id ? 'sel' : '', onclick: () => { selection.playlist = p.id; drawn = ''; render(); } },
        el('span', { textContent: (isGeneral({ type: 'playlist', id: p.id }) ? '● ' : '') + p.name }),
        el('span', { className: 'muted', textContent: itemsOf({ type: 'playlist', id: p.id }).length }))));
      const move = (from, to) => {
        const items = [...list.items];
        items.splice(to, 0, ...items.splice(from, 1));
        post('playlist/order', { id, items });
      };
      const rows = names.map((name, i) => {
        const row = el('li', { className: channel?.current === name ? 'live' : '' },
          el('span', { className: 'muted', textContent: i + 1 }), picture(name),
          el('div', { className: 'info' }, el('b', { textContent: short(name) }),
            el('small', { textContent: `${media(name).image ? 'Imagem' : 'Vídeo'} · ${clock(seconds(name))}` })),
          btn('A partir daqui', () => broadcast(source, name), 'small', 'play'),
          list && btn('↑', () => move(i, i - 1), 'small', null, { disabled: i === 0, title: 'Subir' }),
          list && btn('↓', () => move(i, i + 1), 'small', null, { disabled: i === names.length - 1, title: 'Descer' }),
          list && btn('Tirar', () => post('playlist/remove', { id, name }), 'small'));
        if (list) {
          row.draggable = true;
          row.ondragstart = (e) => { dragging = i; e.dataTransfer.setData('text/plain', name); };
          row.ondragend = () => { dragging = null; drawn = ''; render(); };
          row.ondragover = (e) => { if (dragging !== null) { e.preventDefault(); row.classList.add('target'); } };
          row.ondragleave = () => row.classList.remove('target');
          row.ondrop = (e) => {
            if (dragging === null) return;
            e.preventDefault();
            const from = dragging;
            dragging = null;
            move(from, i);
          };
        }
        return row;
      });
      const onAir = isGeneral(source) && data.on;
      main.replaceChildren(
        head(list ? list.name : 'Todos os arquivos',
          el('span', { className: 'muted', textContent: `${names.length} arquivo(s) · ${clock(total(names))}` }),
          btn(onAir ? 'No ar (geral)' : 'Transmitir (geral)', () => broadcast(source), 'primary', 'play', { disabled: onAir || !names.length }),
          list && btn('Adicionar arquivos', () => pickFiles(list), 'outline'),
          list && more(list.name, playlistMenu(id))),
        list?.description ? el('p', { className: 'muted', textContent: list.description }) : '',
        dropZone('Arraste vídeos ou imagens aqui, ou clique para enviar', list ? id : ''),
        rows.length ? el('ul', { className: 'items' }, rows) : el('div', { className: 'empty', textContent: 'Playlist vazia.' }));
    };
  } },

  players: { title: 'Players', icon: 'monitor', label: 'Players', build(root) {
    const main = card();
    root.append(main);
    return () => main.replaceChildren(head('Todas as TVs', ...playerActions()), playersTable(data.players),
      el('p', { className: 'note', textContent: `Endereço para as TVs: ${data.urls.join('  ou  ') || location.origin}` }));
  } },

  tela: { title: 'Tela individual', icon: 'single', label: 'Tela individual', build(root) {
    const controls = card();
    const view = card();
    const current = () => data.players.find((p) => p.id === selection.player);
    preview = createPreview(() => `player:${selection.player || ''}`, () => current()?.effective ?? (current() ? null : data.general));
    root.append(el('div', { className: 'columns' }, el('div', {}, view), el('div', {}, controls)));
    view.append(head('Prévia desta tela'), preview.node);
    return () => {
      if (!current()) selection.player = data.players[0]?.id;
      const p = current();
      view.hidden = !p;
      if (!p) {
        controls.replaceChildren(head('Nenhuma TV'), el('p', { textContent: 'Cadastre uma TV ou abra o endereço do servidor nela.' }),
          btn('Adicionar player', () => playerForm(), 'primary', 'plus'));
        return;
      }
      const choose = el('select', { className: 'field', ariaLabel: 'TV' },
        data.players.map((x) => el('option', { value: x.id, textContent: x.name, selected: x.id === p.id })));
      choose.onchange = () => { choose.blur(); selection.player = choose.value; drawn = ''; render(); };
      const content = el('select', { className: 'field', ariaLabel: 'Conteúdo' },
        sourceOptions(sourceKey(p.source), 'Seguir a transmissão geral'));
      content.onchange = () => { content.blur(); post('player/update', { id: p.id, source: parseSource(content.value) }); };
      controls.replaceChildren(head(p.name, status(p.online ? 'Online' : 'Offline', p.online ? 'ok' : 'bad'), more(p.name, playerMenu(p))),
        el('div', { className: 'form' },
          el('label', {}, 'TV', choose),
          el('label', {}, 'Conteúdo desta TV', content),
          p.scheduled ? el('p', { className: 'note', textContent: `Agora vale a programação "${p.scheduled}", que tem prioridade sobre esta escolha.` }) : '',
          btn(p.on === false ? 'Ligar esta TV' : 'Desligar esta TV', () => post('player/update', { id: p.id, on: p.on === false }),
            p.on === false ? 'primary' : 'danger', 'power'),
          el('div', { className: 'code', textContent: tvUrl(p.id) }),
          el('p', { className: 'note', textContent: [p.location, p.ip && `IP ${p.ip}`,
            !p.online && p.lastSeen && `vista por último em ${new Date(p.lastSeen).toLocaleString('pt-BR')}`].filter(Boolean).join(' · ') })));
      preview.update();
    };
  } },

  biblioteca: { title: 'Biblioteca de mídia', icon: 'image', label: 'Biblioteca de mídia', build(root) {
    const main = card();
    root.append(main);
    return () => {
      for (const n of selected) if (!media(n)) selected.delete(n);
      main.replaceChildren(
        head(`${data.videos.length} arquivo(s) · ${size(data.videos.reduce((s, v) => s + v.size, 0))}`,
          selected.size ? btn(`Adicionar ${selected.size} à playlist`, () => addToPlaylist([...selected]), 'outline') : '',
          selected.size ? btn('Nova playlist com a seleção', () => playlistForm(null, [...selected]), 'outline') : '',
          btn('Enviar arquivos', () => { uploadTarget = ''; $('files').click(); }, 'primary')),
        dropZone('Arraste vídeos ou imagens aqui, ou clique para enviar', ''),
        data.videos.length ? el('div', { className: 'grid' }, data.videos.map((v) => el('article', { className: 'media' },
          el('input', { type: 'checkbox', checked: selected.has(v.name), ariaLabel: 'Selecionar ' + v.name,
            onchange: (e) => { if (e.target.checked) selected.add(v.name); else selected.delete(v.name); drawn = ''; render(); } }),
          picture(v.name, ''),
          el('div', {}, el('span', {}, short(v.name), el('small', { textContent:
            `${v.image ? 'Imagem' : clock(v.duration)} · ${size(v.size)}` })), more(v.name, mediaMenu(v.name))))))
          : el('div', { className: 'empty', textContent: 'Nenhum arquivo ainda.' }));
    };
  } },

  programacao: { title: 'Programação', icon: 'calendar', label: 'Programação', build(root) {
    const main = card();
    root.append(main);
    return () => main.replaceChildren(
      head('Horários programados', btn('Nova programação', () => scheduleForm(), 'primary', 'calendar')),
      scheduleTable(data.schedule, true),
      el('p', { className: 'note', textContent: 'Usa o relógio do servidor. Se dois horários se sobrepõem, vale o de uma TV específica e, depois, o que começou mais tarde. Fora dos horários, cada TV mostra o conteúdo dela ou a transmissão geral.' }));
  } },

  relatorios: { title: 'Relatórios', icon: 'chart', label: 'Relatórios', build(root) {
    const period = el('select', { className: 'field', ariaLabel: 'Período' },
      [[1, 'Hoje'], [7, 'Últimos 7 dias'], [30, 'Últimos 30 dias'], [90, 'Últimos 90 dias']]
        .map(([value, textContent]) => el('option', { value, textContent, selected: value === 7 })));
    const body = el('div', { className: 'stack' });
    const exportLink = el('a', { className: 'btn outline', textContent: 'Exportar CSV' });
    root.append(el('div', { className: 'stack' }, card(head('Período', period, exportLink)), body));
    let last = 0;
    const fetchReport = async () => {
      last = Date.now();
      exportLink.href = `/api/reports.csv?days=${period.value}`;
      const res = await fetch(`/api/reports?days=${period.value}`).catch(() => null);
      if (!res?.ok) return toast('Não foi possível carregar o relatório');
      const report = await res.json();
      body.replaceChildren(
        card(head('Conteúdos exibidos'), table(['Arquivo', 'Exibições', 'Tempo na tela'],
          report.media.map((m) => [short(m.name), m.plays, hours(m.seconds)]), 'Sem exibições no período.')),
        card(head('Tempo online das TVs'), table(['TV', 'Tempo online'],
          report.players.map((p) => [p.name, hours(p.seconds)]), 'Nenhuma TV conectou no período.')),
        card(head('Últimos acontecimentos'), table(['Quando', 'O que'],
          report.events.map((e) => [new Date(e.at).toLocaleString('pt-BR'), e.message]), 'Nada registrado.')));
    };
    period.onchange = fetchReport;
    return () => { if (Date.now() - last > 15000) fetchReport(); };
  } },

  config: { title: 'Configurações', icon: 'gear', label: 'Configurações', build(root) {
    let built = false;
    return () => {
      if (built) return; // não redesenha enquanto a pessoa digita
      built = true;
      const s = data.settings;
      const form = (submit, ...children) => el('form', { className: 'form', onsubmit: async (e) => {
        e.preventDefault();
        const node = e.currentTarget;
        const ok = await submit(new FormData(node));
        if (ok) node.querySelector('.saved').textContent = 'Salvo.';
      } }, ...children, el('div', {}, el('button', { className: 'btn primary', textContent: 'Salvar' }), ' ',
        el('span', { className: 'saved muted', role: 'status' })));
      root.append(el('div', { className: 'stack' },
        card(head('Geral'), form((f) => post('settings/save', { company: f.get('company'), userName: f.get('userName'),
          imageSeconds: Number(f.get('imageSeconds')), width: Number(f.get('width')), autoRegister: f.has('autoRegister') }),
        field('Nome da empresa', { name: 'company', value: s.company }),
        field('Seu nome (aparece no avatar)', { name: 'userName', value: s.userName }),
        field('Duração de cada imagem (segundos)', { type: 'number', name: 'imageSeconds', value: s.imageSeconds, min: 3, max: 3600 }),
        picker('Qualidade da transmissão', 'width', [[854, '480p (computador fraco)'], [1280, '720p (recomendado)'], [1920, '1080p (mais processamento)']]
          .map(([value, textContent]) => el('option', { value, textContent, selected: value === s.width }))),
        el('label', { className: 'check' }, el('input', { type: 'checkbox', name: 'autoRegister', checked: s.autoRegister }),
          'Cadastrar automaticamente TVs novas'))),
        card(head('Senha do painel'),
          el('p', { className: 'note', textContent: s.hasPassword ? 'Há uma senha definida. Ela é pedida em outros computadores (usuário: qualquer um).'
            : 'Sem senha: quem alcançar este servidor na rede pode alterar tudo.' }),
          form(async (f) => {
            const ok = await post('settings/password', { password: f.get('password') });
            if (ok) { drawn = ''; enter(); }
            return ok;
          }, field('Nova senha (deixe vazio para remover)', { type: 'password', name: 'password', autocomplete: 'new-password' }))),
        card(head('Este servidor'), el('p', { textContent: `TV Connect ${data.version}` }),
          el('p', { textContent: 'Endereço das TVs:' }), el('div', { className: 'code', textContent: data.urls.join('  ') }),
          el('p', { textContent: 'Painel em outro computador:' }), el('div', { className: 'code', textContent: data.urls.map((u) => u + '/painel').join('  ') }))));
    };
  } },
};

// ---------- navegação e cabeçalho ----------
function enter() {
  route = Object.hasOwn(views, location.hash.slice(1)) ? location.hash.slice(1) : 'visao';
  closeMenu();
  preview = null;
  dragging = null;
  drawn = '';
  $('title').textContent = views[route].title;
  $('view').replaceChildren();
  refresh = null;
  for (const a of $('menu').children) a.classList.toggle('sel', a.hash === '#' + route);
  if (data) render();
}

function render() {
  if (!data) return;
  fetched = Date.now();
  $('system').textContent = data.on ? 'Sistema online' : 'Transmissão desligada';
  $('system').className = 'system' + (data.on ? '' : ' off');
  $('company').textContent = data.settings.company;
  $('avatar').textContent = data.settings.userName.split(/\s+/).map((w) => w[0]).filter(Boolean).slice(0, 2).join('').toUpperCase();
  if (!refresh) refresh = views[route].build($('view'));
  // só redesenha quando algo muda, para não perder cliques, menus nem o arrasto
  const key = JSON.stringify([data.on, data.videos, data.playlists, data.onAir, data.general, data.players.map(({ lastSeen, ...p }) => p),
    data.schedule, data.settings, data.urls, todayEntries().map((e) => e.active + e.end + (data.now.minutes >= Number(e.end.slice(0, 2)) * 60 + Number(e.end.slice(3))))]);
  const busy = dragging !== null || menuNode || $('view').querySelector('select:focus');
  if (!busy && (key !== drawn || route === 'relatorios')) {
    drawn = key;
    refresh();
  } else preview?.tick();
}

const togglePower = () => post('power', { on: !data.on });

$('system').onclick = () => {
  if (!data) return;
  if (!data.on) return togglePower();
  confirmDialog('Desligar a transmissão', 'Todas as TVs vão parar até você ligar de novo.',
    () => request('power', { on: false }), 'Desligar');
};
$('user').onclick = (e) => {
  e.stopPropagation();
  if (!data) return;
  openMenu($('user'), [['Configurações', () => go('config')],
    ['Abrir a tela da TV', () => window.open('/?preview=default', '_blank')],
    [data.on ? 'Desligar transmissão' : 'Ligar transmissão', togglePower]]);
};

$('search').oninput = () => {
  const term = $('search').value.trim().toLowerCase();
  const box = $('results');
  box.hidden = !term || !data;
  if (box.hidden) return;
  const match = (t) => t.toLowerCase().includes(term);
  const hit = (title, kind, open) => el('button', { type: 'button', onclick: () => {
    box.hidden = true;
    $('search').value = '';
    open();
  } }, title, el('small', { textContent: kind }));
  const hits = [
    ...data.playlists.filter((p) => match(p.name + ' ' + (p.description || ''))).map((p) => hit(p.name, 'Playlist', () => go('playlists', { playlist: p.id }))),
    ...data.players.filter((p) => match(p.name + ' ' + p.location)).map((p) => hit(p.name, 'TV', () => go('tela', { player: p.id }))),
    ...data.videos.filter((v) => match(v.name)).map((v) => hit(short(v.name), 'Arquivo — abrir ações', () => openMenu($('search'), mediaMenu(v.name)()))),
    ...data.schedule.filter((s) => match(s.title)).map((s) => hit(s.title, 'Programação', () => scheduleForm(s))),
  ];
  // o clique que abre um menu não pode fechá-lo em seguida
  for (const h of hits) h.addEventListener('click', (e) => e.stopPropagation());
  box.replaceChildren(...(hits.length ? hits : [el('div', { className: 'empty', textContent: 'Nada encontrado.' })]));
};

for (const n of document.querySelectorAll('[data-icon]')) n.innerHTML = svg(n.dataset.icon);
$('menu').append(...Object.entries(views).map(([id, v]) => el('a', { href: '#' + id }, icon(v.icon), v.label)));
addEventListener('hashchange', enter);
enter();
load();
setInterval(load, 3000);
