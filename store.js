'use strict';
// TVs (players), programação, configurações e relatórios. Salvos junto da biblioteca.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { UserError } = require('./library');

const DEFAULTS = { company: '', userName: 'Administrador', imageSeconds: 10, width: 1280, autoRegister: true };
const MAX_PLAYERS = 200;
const KEEP_DAYS = 90;
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

const text = (value, max = 80) => String(value || '').replace(/[\x00-\x1f\x7f]/g, '').trim().slice(0, max);
const minutes = (hhmm) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3));
const dayKey = (date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
const slug = (name) => name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
  .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 30);

function readJson(file, fallback) {
  if (!fs.existsSync(file)) return fallback;
  try {
    return { ...fallback, ...JSON.parse(fs.readFileSync(file, 'utf8')) };
  } catch (e) {
    fs.copyFileSync(file, `${file}.corrompido`);
    console.error(`${file} ilegível (cópia salva):`, e.message);
    return fallback;
  }
}

function writeJson(file, value) {
  fs.writeFileSync(`${file}.tmp`, JSON.stringify(value));
  fs.renameSync(`${file}.tmp`, file);
}

// a entrada vale neste instante? (aceita horário que atravessa a meia-noite)
function isActive(entry, now) {
  const m = now.getHours() * 60 + now.getMinutes();
  const start = minutes(entry.start);
  const end = minutes(entry.end);
  const today = entry.days.includes(now.getDay());
  if (start < end) return today && m >= start && m < end;
  return (today && m >= start) || (entry.days.includes((now.getDay() + 6) % 7) && m < end);
}

function createStore(dir) {
  const storeFile = path.join(dir, '.store.json');
  const statsFile = path.join(dir, '.stats.json');
  const data = readJson(storeFile, { settings: {}, players: [], schedule: [], password: null });
  data.settings = { ...DEFAULTS, ...data.settings };
  const stats = readJson(statsFile, { days: {}, events: [] });
  let dirty = false;

  const save = () => writeJson(storeFile, data);

  // ---------- players ----------
  const player = (id) => data.players.find((p) => p.id === id);

  function required(id) {
    const found = player(id);
    if (!found) throw new UserError('TV não encontrada');
    return found;
  }

  function addPlayer(id, name, location) {
    if (data.players.length >= MAX_PLAYERS) throw new UserError('Limite de TVs atingido');
    const item = { id, name, location, source: null, on: true, createdAt: Date.now(), lastSeen: 0 };
    data.players.push(item);
    save();
    return item;
  }

  function createPlayer(name, location) {
    const clean = text(name);
    if (!clean) throw new UserError('Informe o nome da TV');
    const base = slug(clean) || 'tv';
    let id = base;
    for (let n = 2; player(id); n++) id = `${base}-${n}`;
    return addPlayer(id, clean, text(location));
  }

  // TV que abriu a página pela primeira vez
  function discover(id) {
    if (player(id)) return player(id);
    if (!data.settings.autoRegister || data.players.length >= MAX_PLAYERS) return null;
    let n = data.players.length + 1;
    while (data.players.some((p) => p.name === `TV ${n}`)) n++;
    return addPlayer(id, `TV ${n}`, '');
  }

  function updatePlayer(id, changes, checkSource) {
    const item = required(id);
    if (changes.name !== undefined) {
      if (!text(changes.name)) throw new UserError('Informe o nome da TV');
      item.name = text(changes.name);
    }
    if (changes.location !== undefined) item.location = text(changes.location);
    if (changes.source !== undefined) item.source = changes.source ? checkSource(changes.source) : null;
    if (changes.on !== undefined) item.on = changes.on === true;
    save();
  }

  function deletePlayer(id) {
    required(id);
    data.players = data.players.filter((p) => p.id !== id);
    for (const e of data.schedule) e.players = e.players.filter((p) => p !== id);
    // entrada que só valia para esta TV não pode passar a valer para todas
    data.schedule = data.schedule.filter((e) => e.all || e.players.length);
    save();
  }

  function seen(id) {
    const item = player(id);
    if (item) item.lastSeen = Date.now();
  }

  // ---------- programação ----------
  function saveEntry(value, checkSource) {
    const title = text(value.title);
    if (!title) throw new UserError('Informe o nome do conteúdo');
    if (!TIME.test(value.start) || !TIME.test(value.end)) throw new UserError('Horário inválido');
    if (value.start === value.end) throw new UserError('O início e o fim não podem ser iguais');
    const days = [...new Set(Array.isArray(value.days) ? value.days : [])]
      .filter((d) => Number.isInteger(d) && d >= 0 && d <= 6).sort();
    if (!days.length) throw new UserError('Escolha ao menos um dia');
    const players = (Array.isArray(value.players) ? value.players : []).filter((id) => player(id));
    const entry = { title, start: value.start, end: value.end, days, players, all: !players.length,
      source: checkSource(value.source) };
    if (value.id) {
      const i = data.schedule.findIndex((e) => e.id === value.id);
      if (i < 0) throw new UserError('Programação não encontrada');
      data.schedule[i] = { id: value.id, ...entry };
    } else data.schedule.push({ id: crypto.randomBytes(5).toString('hex'), ...entry });
    data.schedule.sort((a, b) => a.start.localeCompare(b.start));
    save();
  }

  function deleteEntry(id) {
    data.schedule = data.schedule.filter((e) => e.id !== id);
    save();
  }

  // entrada que manda numa TV agora: a específica ganha da geral; depois a que começou mais tarde
  function activeEntry(playerId, now = new Date()) {
    const since = (e) => (now.getHours() * 60 + now.getMinutes() - minutes(e.start) + 1440) % 1440;
    return data.schedule
      .filter((e) => isActive(e, now) && (e.all || e.players.includes(playerId)))
      .sort((a, b) => (a.all - b.all) || (since(a) - since(b)))[0] || null;
  }

  // mantém referências quando um arquivo muda de nome ou some, ou uma playlist é excluída
  function replaceSource(match, target) {
    const swap = (s) => (s && s.type === match.type && s.id === match.id && s.name === match.name ? target : s);
    for (const p of data.players) p.source = swap(p.source);
    for (const e of data.schedule) e.source = swap(e.source);
    data.schedule = data.schedule.filter((e) => e.source);
    save();
  }

  // ---------- configurações e senha ----------
  function saveSettings(value) {
    const s = data.settings;
    if (value.company !== undefined) s.company = text(value.company);
    if (value.userName !== undefined) s.userName = text(value.userName, 40) || DEFAULTS.userName;
    if (value.imageSeconds !== undefined) {
      const n = Math.round(Number(value.imageSeconds));
      if (!(n >= 3 && n <= 3600)) throw new UserError('Duração das imagens: de 3 a 3600 segundos');
      s.imageSeconds = n;
    }
    if (value.width !== undefined) {
      if (![854, 1280, 1920].includes(Number(value.width))) throw new UserError('Resolução inválida');
      s.width = Number(value.width);
    }
    if (value.autoRegister !== undefined) s.autoRegister = value.autoRegister === true;
    save();
  }

  let accepted = null; // evita repetir o scrypt a cada requisição

  function setPassword(value) {
    accepted = null;
    if (!value) data.password = null;
    else {
      if (String(value).length < 4) throw new UserError('A senha precisa de ao menos 4 caracteres');
      const salt = crypto.randomBytes(16).toString('hex');
      data.password = { salt, hash: crypto.scryptSync(String(value), salt, 32).toString('hex') };
    }
    save();
  }

  function checkPassword(given) {
    if (!data.password) return true;
    const quick = crypto.createHash('sha256').update(given).digest('hex');
    if (quick === accepted) return true;
    const hash = crypto.scryptSync(given, data.password.salt, 32);
    if (!crypto.timingSafeEqual(hash, Buffer.from(data.password.hash, 'hex'))) return false;
    accepted = quick;
    return true;
  }

  // ---------- relatórios ----------
  function today() {
    const key = dayKey(new Date());
    if (!stats.days[key]) {
      stats.days[key] = { media: {}, players: {} };
      for (const old of Object.keys(stats.days).sort().slice(0, -KEEP_DAYS)) delete stats.days[old];
    }
    return stats.days[key];
  }

  function countMedia(name, plays, seconds) {
    const media = today().media;
    const item = Object.hasOwn(media, name) ? media[name] : (media[name] = { plays: 0, seconds: 0 });
    item.plays += plays;
    item.seconds += seconds;
    dirty = true;
  }

  function countPlayer(id, seconds) {
    const players = today().players;
    players[id] = (Object.hasOwn(players, id) ? players[id] : 0) + seconds;
    dirty = true;
  }

  function log(message) {
    stats.events.unshift({ at: Date.now(), message });
    stats.events.length = Math.min(stats.events.length, 200);
    dirty = true;
  }

  function report(days) {
    const from = new Date();
    from.setDate(from.getDate() - (days - 1));
    const first = dayKey(from);
    const media = new Map();
    const players = new Map();
    for (const [key, day] of Object.entries(stats.days)) {
      if (key < first) continue;
      for (const [name, v] of Object.entries(day.media)) {
        const sum = media.get(name) || { name, plays: 0, seconds: 0 };
        sum.plays += v.plays;
        sum.seconds += v.seconds;
        media.set(name, sum);
      }
      for (const [id, v] of Object.entries(day.players)) players.set(id, (players.get(id) || 0) + v);
    }
    return {
      media: [...media.values()].sort((a, b) => b.seconds - a.seconds),
      players: [...players].map(([id, seconds]) => ({ id, name: player(id)?.name || `${id} (removida)`, seconds }))
        .sort((a, b) => b.seconds - a.seconds),
      events: stats.events.slice(0, 50),
    };
  }

  function flush() {
    if (!dirty) return;
    dirty = false;
    writeJson(statsFile, stats);
    save(); // lastSeen
  }

  return {
    player, createPlayer, discover, updatePlayer, deletePlayer, seen,
    saveEntry, deleteEntry, activeEntry, replaceSource, saveSettings, setPassword, checkPassword,
    countMedia, countPlayer, log, report, flush, isActive,
    get settings() { return data.settings; },
    get players() { return data.players; },
    get schedule() { return data.schedule; },
    get hasPassword() { return Boolean(data.password); },
  };
}

module.exports = { createStore, isActive };
