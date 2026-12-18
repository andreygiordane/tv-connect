'use strict';
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { WebSocketServer } = require('ws');
const { createLibrary, UserError } = require('./library');
const { createStore } = require('./store');
const { Channel } = require('./channel');
const { version } = require('./package.json');

const PORT = Number(process.env.PORT) || 8080;
const HOST = process.env.HOST || '0.0.0.0';
const FPS = Number(process.env.FPS) || 30;

// Fonte: "test", "screen", "camera", um arquivo de vídeo ou uma pasta (biblioteca)
const SOURCE = process.argv[2] || process.env.MEDIA_DIR || path.join(__dirname, 'videos');
const LIVE_SOURCE = ['test', 'screen', 'camera'].includes(SOURCE);
const SINGLE = !LIVE_SOURCE && fs.existsSync(SOURCE) && fs.statSync(SOURCE).isFile();
const live = LIVE_SOURCE || SINGLE;
const MODE = LIVE_SOURCE ? SOURCE : SINGLE ? 'file' : 'library';
const liveArgs = SOURCE === 'screen' ? ['-f', 'x11grab', '-framerate', String(FPS), '-i', process.env.DISPLAY || ':0']
  : SOURCE === 'camera' ? ['-f', 'v4l2', '-i', process.env.CAMERA || '/dev/video0']
    : SINGLE ? ['-re', '-stream_loop', '-1', '-i', path.resolve(SOURCE)] : null;

const mediaDir = MODE === 'library' ? SOURCE : path.join(__dirname, 'videos');
const library = createLibrary(mediaDir);
const store = createStore(mediaDir);
const ctx = { library, store, live, liveArgs, positions: new Map() };

// senha por variável de ambiente (opcional); a senha definida no painel tem o mesmo efeito
const ENV_PASSWORD = process.env.PANEL_PASSWORD || '';

// ---------- telas e canais ----------
const MAX_CHANNELS = 24; // cada canal é um ffmpeg
const sockets = new Set();
const channels = new Map();
const OFF = JSON.stringify({ type: 'off' });

const sourceKey = (s) => (live ? 'live' : s.type === 'video' ? `video:${s.name}` : `playlist:${s.id}`);

// o que uma TV deve mostrar agora: programação > escolha da TV > transmissão geral
function sourceFor(player) {
  if (!library.on || (player && player.on === false)) return null;
  const entry = store.activeEntry(player ? player.id : null);
  return entry ? entry.source : (player && player.source) || library.onAir;
}

// a prévia do painel não é uma TV: não se registra nem conta em relatórios
function previewSource(spec) {
  const [type, ...rest] = spec.split(':');
  const value = rest.join(':');
  if (type === 'player') return sourceFor(store.player(value));
  try {
    return library.source(type === 'video' ? { type, name: value } : { type, id: value });
  } catch {
    return sourceFor(null); // "default" ou algo que não existe mais
  }
}

function detach(ws) {
  const channel = ws.channel;
  ws.channel = null;
  if (!channel) return;
  channel.remove(ws);
  if (!channel.clients.size) channels.delete(channel.key);
}

// coloca a tela no canal certo (ou avisa que está desligada)
function assign(ws) {
  const source = ws.preview !== null ? previewSource(ws.preview)
    : sourceFor(ws.playerId ? store.player(ws.playerId) : null);
  if (!source) {
    detach(ws);
    if (!ws.off) ws.send(OFF);
    ws.off = true;
    return;
  }
  ws.off = false;
  const key = `${ws.mode}|${sourceKey(source)}`;
  if (ws.channel && ws.channel.key === key) return;
  detach(ws);
  let channel = channels.get(key);
  if (!channel) {
    if (channels.size >= MAX_CHANNELS) return;
    channels.set(key, channel = new Channel(ctx, key, source, ws.mode));
  }
  ws.channel = channel;
  channel.add(ws);
}

function reconcile() {
  for (const ws of sockets) assign(ws);
  for (const channel of channels.values()) channel.apply();
}
setInterval(reconcile, 3000); // horários da programação e arquivos copiados direto na pasta

// aplica a ação em todos os canais de uma fonte (MP4 e MJPEG)
function eachChannel(source, fn) {
  const key = sourceKey(source);
  let found = false;
  for (const channel of channels.values()) {
    if (channel.positionKey !== key) continue;
    fn(channel);
    found = true;
  }
  if (!found) {
    const temp = new Channel(ctx, `-|${key}`, source, 'mse'); // só atualiza a posição guardada
    fn(temp);
  }
}

// solta o arquivo (parando quem o lê) enquanto ele é renomeado ou excluído
async function release(name, action) {
  const using = [...channels.values()].filter((c) => c.playing === name);
  for (const c of using) c.held = true;
  try {
    await Promise.all(using.map((c) => c.stop()));
    // um ffmpeg recém-encerrado (TV que acabou de sair) ainda pode estar soltando o arquivo
    for (let attempt = 1; ; attempt++) {
      try {
        return action();
      } catch (e) {
        if (!['EBUSY', 'EPERM'].includes(e.code) || attempt >= 30) throw e;
        await new Promise((r) => setTimeout(r, 200));
      }
    }
  } finally {
    for (const c of using) c.held = false;
  }
}

const online = () => new Set([...sockets].map((ws) => ws.playerId).filter(Boolean));

// relatórios: tempo ligado de cada TV e tempo de cada conteúdo na tela
const TICK = 10;
setInterval(() => {
  for (const id of online()) {
    store.seen(id);
    store.countPlayer(id, TICK);
  }
  const shown = new Set([...channels.values()].filter((c) => c.playing && c.hasScreens()).map((c) => c.playing));
  for (const name of shown) store.countMedia(name, 0, TICK);
}, TICK * 1000);
setInterval(() => store.flush(), 30000);

function setPower(value) {
  if (library.on === value) return;
  library.setPower(value);
  store.log(`Transmissão ${value ? 'ligada' : 'desligada'}`);
  console.log(`Transmissão ${value ? 'ligada' : 'desligada'}`);
}

// ---------- painel ----------
const addresses = () => Object.values(os.networkInterfaces()).flat()
  .filter((i) => i.family === 'IPv4' && !i.internal).map((i) => i.address);
const urls = () => (HOST === '0.0.0.0' ? addresses() : [HOST]).map((a) => `http://${a}:${PORT}`);
const clientIp = (req) => String(req.socket.remoteAddress).replace(/^::ffff:/, '');

function isThisMachine(req) {
  const ip = clientIp(req);
  return ip === '::1' || ip.startsWith('127.') || addresses().includes(ip);
}

function passwordOk(given) {
  if (store.hasPassword) return store.checkPassword(given);
  const hash = (v) => crypto.createHash('sha256').update(v).digest();
  return crypto.timingSafeEqual(hash(given), hash(ENV_PASSWORD));
}

function authorize(req, res) {
  // aceita só acesso por IP ou localhost (bloqueia DNS rebinding)
  const host = String(req.headers.host || '').replace(/:\d+$/, '');
  const direct = /^(localhost|\d{1,3}(\.\d{1,3}){3}|\[[0-9a-f:]+\])$/i.test(host);
  const protectedPanel = store.hasPassword || Boolean(ENV_PASSWORD);
  if (direct && (!protectedPanel || isThisMachine(req))) return true;
  if (!protectedPanel) return deny(res, 403, 'Acesse o painel pelo endereço IP');
  const [, b64 = ''] = String(req.headers.authorization || '').split(' ');
  const given = Buffer.from(b64, 'base64').toString().replace(/^[^:]*:/, '');
  if (given && passwordOk(given)) return true;
  res.setHeader('WWW-Authenticate', 'Basic realm="TV Connect", charset="UTF-8"');
  return deny(res, 401, 'Senha necessária');
}

function json(res, status, body) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(body));
}

function deny(res, status, error) {
  json(res, status, { error });
  return false;
}

async function readBody(req) {
  let body = '';
  for await (const chunk of req) {
    body += chunk;
    if (body.length > 1000000) throw new UserError('Requisição grande demais');
  }
  try {
    return JSON.parse(body || '{}') || {};
  } catch {
    throw new UserError('JSON inválido');
  }
}

async function state() {
  const videos = await library.list();
  const connected = online();
  const now = new Date();
  const players = store.players.map((p) => {
    const source = sourceFor(p);
    const socket = [...sockets].find((ws) => ws.playerId === p.id);
    const entry = library.on && p.on !== false ? store.activeEntry(p.id, now) : null;
    return { ...p, online: connected.has(p.id), ip: socket ? socket.ip : '', effective: source,
      scheduled: entry ? entry.title : '' };
  });
  return {
    version,
    mode: MODE,
    on: library.on,
    videos,
    playlists: library.playlists(),
    onAir: library.onAir,
    general: sourceFor(null),
    players,
    schedule: store.schedule.map((e) => ({ ...e, active: store.isActive(e, now) })),
    settings: { ...store.settings, hasPassword: store.hasPassword },
    channels: [...channels.values()].map((c) => ({ source: c.positionKey, mode: c.mode, current: c.playing,
      elapsed: (Date.now() - c.startedAt) / 1000, viewers: c.clients.size })),
    now: { day: now.getDay(), minutes: now.getHours() * 60 + now.getMinutes() },
    urls: urls(),
  };
}

const days = (url) => Math.min(90, Math.max(1, Math.round(Number(url.searchParams.get('days'))) || 7));
// aspas e proteção contra fórmulas ao abrir na planilha
const cell = (v) => `"${String(v).replace(/^([=+\-@])/, "'$1").replace(/"/g, '""')}"`;

async function api(req, res, url) {
  const route = `${req.method} ${url.pathname}`;
  if (route === 'GET /api/state') return json(res, 200, await state());
  if (route === 'GET /api/reports') return json(res, 200, store.report(days(url)));
  if (route === 'GET /api/reports.csv') {
    const report = store.report(days(url));
    const rows = [['Tipo', 'Nome', 'Exibições', 'Segundos'],
      ...report.media.map((m) => ['Conteúdo', m.name, m.plays, m.seconds]),
      ...report.players.map((p) => ['TV', p.name, '', p.seconds])];
    res.writeHead(200, { 'Content-Type': 'text/csv; charset=utf-8', 'Cache-Control': 'no-store',
      'Content-Disposition': 'attachment; filename="relatorio-tv-connect.csv"' });
    return res.end('\ufeff' + rows.map((r) => r.map(cell).join(';')).join('\r\n'));
  }
  if (route === 'GET /api/thumb') {
    const file = await library.thumbnail(url.searchParams.get('name'));
    if (!file) return deny(res, 404, 'Sem miniatura');
    res.writeHead(200, { 'Content-Type': 'image/jpeg', 'Cache-Control': 'private, max-age=3600' });
    return fs.createReadStream(file).pipe(res);
  }
  // cabeçalho próprio: outro site não consegue enviá-lo sem permissão (CSRF)
  if (req.method !== 'POST' || req.headers['x-panel'] !== '1') return deny(res, 403, 'Requisição recusada');

  if (url.pathname === '/api/upload') {
    const name = await library.upload(url.searchParams.get('name'), req, url.searchParams.get('playlist'));
    store.log(`Arquivo enviado: ${name}`);
    reconcile();
    return json(res, 200, { name });
  }
  const body = await readBody(req);
  const result = { ok: true };
  switch (url.pathname) {
    case '/api/power':
      setPower(body.on === true);
      break;
    case '/api/skip':
      eachChannel(library.source(body.source), (c) => c.skip(body.step < 0 ? -1 : 1));
      break;
    case '/api/onair': {
      library.setOnAir(body.type, body.type === 'video' ? body.name : body.id);
      const first = body.start || library.queue()[0] || null;
      eachChannel(library.onAir, (c) => c.jumpTo(first));
      setPower(true); // escolher algo para transmitir também liga a transmissão
      break;
    }
    case '/api/video/rename': {
      const name = await release(body.name, () => library.rename(body.name, body.newName));
      if (name !== body.name) store.replaceSource({ type: 'video', name: body.name }, { type: 'video', name });
      for (const c of channels.values()) {
        if (c.current === body.name) c.current = name;
        if (c.playing === body.name) c.playing = name;
      }
      break;
    }
    case '/api/video/delete':
      await release(body.name, () => library.remove(body.name));
      store.replaceSource({ type: 'video', name: body.name }, null);
      store.log(`Arquivo excluído: ${body.name}`);
      break;
    case '/api/playlist/create':
      result.id = library.createPlaylist(body.name, body.items, body.description);
      break;
    case '/api/playlist/update':
      library.renamePlaylist(body.id, body.name, body.description);
      break;
    case '/api/playlist/delete':
      library.deletePlaylist(body.id);
      store.replaceSource({ type: 'playlist', id: body.id }, null);
      break;
    case '/api/playlist/add':
      library.addToPlaylist(body.id, body.names);
      break;
    case '/api/playlist/remove':
      library.removeFromPlaylist(body.id, body.name);
      break;
    case '/api/playlist/order':
      library.orderPlaylist(body.id, body.items);
      break;
    case '/api/player/create':
      result.id = store.createPlayer(body.name, body.location).id;
      break;
    case '/api/player/update':
      store.updatePlayer(body.id, body, library.source);
      break;
    case '/api/player/delete':
      store.deletePlayer(body.id);
      // uma TV ainda aberta reconecta e, se o registro automático estiver ligado, reaparece
      for (const ws of sockets) if (ws.playerId === body.id) ws.close();
      break;
    case '/api/schedule/save':
      store.saveEntry(body, library.source);
      break;
    case '/api/schedule/delete':
      store.deleteEntry(body.id);
      break;
    case '/api/settings/save': {
      const before = `${store.settings.width}:${store.settings.imageSeconds}`;
      store.saveSettings(body);
      if (before !== `${store.settings.width}:${store.settings.imageSeconds}`) {
        for (const c of channels.values()) c.restart();
      }
      break;
    }
    case '/api/settings/password':
      // só quem está no próprio computador ou já autenticado chega aqui
      store.setPassword(body.password);
      break;
    default:
      return deny(res, 404, 'Não encontrado');
  }
  reconcile();
  json(res, 200, result);
}

const files = {
  '/': ['index.html', 'text/html'],
  '/painel': ['panel.html', 'text/html'],
  '/panel.css': ['panel.css', 'text/css'],
  '/panel.js': ['panel.js', 'text/javascript'],
};

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://local');
    const isApi = url.pathname.startsWith('/api/');
    if (isApi || url.pathname === '/painel') {
      if (!authorize(req, res)) return;
      if (isApi) return await api(req, res, url);
    }
    if (!Object.hasOwn(files, url.pathname)) return deny(res, 404, 'Não encontrado');
    const [file, type] = files[url.pathname];
    res.writeHead(200, { 'Content-Type': `${type}; charset=utf-8`, 'Cache-Control': 'no-store',
      'X-Frame-Options': url.pathname === '/' ? 'SAMEORIGIN' : 'DENY' });
    fs.createReadStream(path.join(__dirname, 'public', file)).pipe(res);
  } catch (e) {
    if (!(e instanceof UserError)) console.error(e.message);
    if (!res.headersSent && !res.destroyed) {
      deny(res, e instanceof UserError ? 400 : 500, e instanceof UserError ? e.message : 'Erro no servidor');
    }
  }
});
server.requestTimeout = 0; // uploads grandes podem demorar mais que 5 min

const wss = new WebSocketServer({ server, path: '/ws', perMessageDeflate: false, maxPayload: 1024 });
wss.on('connection', (ws, req) => {
  ws.on('error', () => {});
  // outro site aberto no navegador não pode se passar por TV
  const { origin } = req.headers;
  if (origin && origin !== 'null' && !origin.endsWith(`//${req.headers.host}`)) return ws.close();
  const query = new URL(req.url, 'http://local').searchParams;
  ws.mode = query.get('mode') === 'mjpeg' ? 'mjpeg' : 'mse';
  ws.preview = query.get('preview');
  ws.ip = clientIp(req);
  ws.playerId = null;
  const id = String(query.get('tv') || '');
  if (ws.preview === null && /^[a-z0-9-]{1,40}$/.test(id)) {
    const wasOnline = online().has(id);
    const player = store.discover(id);
    if (player) {
      ws.playerId = id;
      store.seen(id);
      if (!wasOnline) store.log(`${player.name} conectou`);
    }
  }
  sockets.add(ws);
  assign(ws);
  ws.on('close', () => {
    sockets.delete(ws);
    detach(ws);
    const player = ws.playerId && store.player(ws.playerId);
    if (player && !online().has(player.id)) store.log(`${player.name} desconectou`);
  });
});

let closing = false;
for (const sig of ['SIGINT', 'SIGTERM', 'SIGBREAK']) {
  process.on(sig, () => {
    if (closing) return;
    closing = true;
    for (const channel of channels.values()) channel.stop();
    store.flush();
    process.exit(0);
  });
}

server.on('error', (e) => {
  console.error(e.code === 'EADDRINUSE' ? `A porta ${PORT} já está em uso.` : e.message);
  process.exit(1);
});

server.listen(PORT, HOST, () => {
  console.log(`TV Connect ${version} no ar. Abra na TV ou no navegador:`);
  for (const a of urls()) console.log(`  ${a}`);
  console.log(store.hasPassword || ENV_PASSWORD ? 'Painel (senha exigida em outros computadores):' : 'Painel (sem senha):');
  for (const a of urls()) console.log(`  ${a}/painel`);
});

