'use strict';
// Biblioteca (arquivos da pasta) e playlists. Estado salvo em .state.json na própria pasta.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execFile } = require('child_process');
const { pipeline } = require('stream/promises');

const VIDEO_EXT = /\.(mp4|mkv|avi|mov|webm|ts|m4v|mpg|mpeg|jpg|jpeg|png|webp|bmp)$/i; // vídeos e imagens
const IMAGE_EXT = /\.(jpg|jpeg|png|webp|bmp)$/i;
const FFMPEG = process.env.FFMPEG_PATH || 'ffmpeg';
const FFPROBE = process.env.FFPROBE_PATH || 'ffprobe';
const ALL = 'all'; // playlist virtual: todos os vídeos, em ordem alfabética

class UserError extends Error {}

function probe(file) {
  return new Promise((resolve) => {
    execFile(FFPROBE, ['-v', 'error', '-show_entries', 'stream=codec_type:format=duration',
      '-of', 'json', path.resolve(file)], (err, out) => {
      try {
        if (err) throw err;
        const info = JSON.parse(out);
        resolve({
          video: (info.streams || []).some((s) => s.codec_type === 'video'),
          duration: Number(info.format && info.format.duration) || 0,
        });
      } catch {
        resolve({ video: false, duration: 0 });
      }
    });
  });
}

function cleanName(name) {
  const clean = String(name || '').replace(/[\x00-\x1f\x7f/\\]/g, '').trim();
  if (!clean || clean.startsWith('.') || Buffer.byteLength(clean) > 200) {
    throw new UserError('Nome de arquivo inválido');
  }
  if (!VIDEO_EXT.test(clean)) throw new UserError('Formato não suportado (envie vídeo ou imagem)');
  return clean;
}

function title(value) {
  const clean = String(value || '').trim().slice(0, 80);
  if (!clean) throw new UserError('Informe um nome');
  return clean;
}

function createLibrary(dir) {
  fs.mkdirSync(dir, { recursive: true });
  const stateFile = path.join(dir, '.state.json');
  const thumbDir = path.join(dir, '.thumbs');
  const fileOf = (name) => path.join(dir, name);
  const durations = new Map();
  const thumbs = new Map();

  const names = () => fs.readdirSync(dir, { withFileTypes: true })
    .filter((e) => !e.isDirectory() && !e.name.startsWith('.') && VIDEO_EXT.test(e.name))
    .map((e) => e.name).sort((a, b) => a.localeCompare(b, 'pt-BR', { numeric: true }));

  let state = { playlists: [], onAir: { type: 'playlist', id: ALL }, on: true };

  function save() {
    fs.writeFileSync(`${stateFile}.tmp`, JSON.stringify(state, null, 2));
    fs.renameSync(`${stateFile}.tmp`, stateFile);
  }

  if (fs.existsSync(stateFile)) {
    try {
      state = { ...state, ...JSON.parse(fs.readFileSync(stateFile, 'utf8')) };
    } catch (e) {
      // não sobrescreve um arquivo com as playlists do usuário sem guardar cópia
      fs.copyFileSync(stateFile, `${stateFile}.corrompido`);
      console.error('Estado ilegível, cópia salva em .state.json.corrompido:', e.message);
    }
  } else {
    // migra a versão anterior (ordem e vídeos fora do loop)
    try {
      const old = JSON.parse(fs.readFileSync(path.join(dir, '.playlist.json'), 'utf8'));
      const found = names();
      const ordered = [...(old.order || []).filter((n) => found.includes(n)),
        ...found.filter((n) => !(old.order || []).includes(n))];
      const items = ordered.filter((n) => !(old.disabled || []).includes(n));
      if (items.length && items.join('/') !== found.join('/')) {
        state.playlists.push({ id: 'anterior', name: 'Loop anterior', items });
        state.onAir = { type: 'playlist', id: 'anterior' };
        save();
      }
    } catch { /* sem estado anterior */ }
  }

  function existing(name) {
    if (!names().includes(name)) throw new UserError('Vídeo não encontrado');
    return name;
  }

  function playlist(id) {
    const found = state.playlists.find((p) => p.id === id);
    if (!found) throw new UserError('Playlist não encontrada');
    return found;
  }

  function playlists() {
    const found = new Set(names());
    return state.playlists.map((p) => ({ ...p, items: p.items.filter((n) => found.has(n)) }));
  }

  // itens de uma fonte ({type:'playlist',id} ou {type:'video',name}), em ordem
  function queue(source = state.onAir) {
    const { type, id, name } = source;
    if (type === 'video') return names().includes(name) ? [name] : [];
    if (id === ALL) return names();
    const list = playlists().find((p) => p.id === id);
    return list ? list.items : [];
  }

  function setOnAir(type, value) {
    if (type === 'video') state.onAir = { type, name: existing(value) };
    else if (type === 'playlist') {
      if (value !== ALL) playlist(value);
      state.onAir = { type, id: value };
    } else throw new UserError('Tipo inválido');
    save();
  }

  // valida e normaliza uma fonte vinda do painel
  function source(value) {
    const { type, id, name } = value || {};
    if (type === 'video') return { type, name: existing(name) };
    if (type !== 'playlist') throw new UserError('Escolha o conteúdo');
    if (id !== ALL) playlist(id);
    return { type, id };
  }

  const describe = (value) => String(value || '').trim().slice(0, 140);

  function createPlaylist(name, items, description) {
    const list = { id: crypto.randomBytes(5).toString('hex'), name: title(name),
      description: describe(description), items: [] };
    state.playlists.push(list);
    if (items) addToPlaylist(list.id, items); else save();
    return list.id;
  }

  function renamePlaylist(id, name, description) {
    const list = playlist(id);
    list.name = title(name);
    if (description !== undefined) list.description = describe(description);
    save();
  }

  function deletePlaylist(id) {
    playlist(id);
    state.playlists = state.playlists.filter((p) => p.id !== id);
    if (state.onAir.id === id) state.onAir = { type: 'playlist', id: ALL };
    save();
  }

  function addToPlaylist(id, items) {
    const list = playlist(id);
    if (!Array.isArray(items)) throw new UserError('Lista inválida');
    for (const name of items) if (!list.items.includes(existing(name))) list.items.push(name);
    save();
  }

  function removeFromPlaylist(id, name) {
    const list = playlist(id);
    list.items = list.items.filter((n) => n !== name);
    save();
  }

  // reordena: recebe os mesmos itens em outra ordem
  function orderPlaylist(id, items) {
    const list = playlist(id);
    if (!Array.isArray(items)) throw new UserError('Lista inválida');
    const known = [...new Set(items)].filter((n) => list.items.includes(n));
    list.items = [...known, ...list.items.filter((n) => !known.includes(n))];
    save();
  }

  function setPower(on) {
    state.on = on;
    save();
  }

  async function info(name) {
    const stat = fs.statSync(fileOf(name));
    const key = `${name}:${stat.size}:${stat.mtimeMs}`;
    if (!durations.has(key)) durations.set(key, probe(fileOf(name)));
    const image = IMAGE_EXT.test(name);
    return { name, size: stat.size, image, added: stat.mtimeMs,
      duration: image ? 0 : (await durations.get(key)).duration };
  }

  const list = () => Promise.all(names().map(info));

  // miniatura JPEG, gerada uma vez e guardada em .thumbs
  async function thumbnail(name) {
    existing(name);
    const { size, duration } = await info(name);
    const stat = fs.statSync(fileOf(name));
    const hash = crypto.createHash('sha1').update(`${name}:${size}:${stat.mtimeMs}`).digest('hex');
    const file = path.join(thumbDir, `${hash}.jpg`);
    if (fs.existsSync(file)) return file;
    if (!thumbs.has(file)) {
      fs.mkdirSync(thumbDir, { recursive: true });
      thumbs.set(file, new Promise((resolve) => {
        execFile(FFMPEG, ['-v', 'error', '-y', '-ss', String(Math.min(20, duration / 4)),
          '-i', path.resolve(fileOf(name)), '-frames:v', '1', '-vf', 'scale=240:-2', path.resolve(file)],
        { timeout: 30000 }, () => { thumbs.delete(file); resolve(); });
      }));
    }
    await thumbs.get(file);
    return fs.existsSync(file) ? file : null;
  }

  async function upload(rawName, stream, playlistId) {
    const name = cleanName(rawName);
    const temp = fileOf(`.upload-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}.part`);
    try {
      await pipeline(stream, fs.createWriteStream(temp));
      if (!(await probe(temp)).video) throw new UserError('O arquivo não é um vídeo ou imagem válido');
      const ext = path.extname(name);
      let final = name;
      for (let n = 2; fs.existsSync(fileOf(final)); n++) final = `${name.slice(0, -ext.length)} (${n})${ext}`;
      fs.renameSync(temp, fileOf(final));
      if (state.playlists.some((p) => p.id === playlistId)) addToPlaylist(playlistId, [final]);
      return final;
    } finally {
      fs.rmSync(temp, { force: true });
    }
  }

  function replaceEverywhere(name, target) {
    for (const p of state.playlists) {
      p.items = p.items.flatMap((n) => (n !== name ? [n] : target ? [target] : []));
    }
    if (state.onAir.type === 'video' && state.onAir.name === name) {
      state.onAir = target ? { type: 'video', name: target } : { type: 'playlist', id: ALL };
    }
    save();
  }

  function rename(name, newName) {
    existing(name);
    let target = String(newName || '').trim();
    if (!VIDEO_EXT.test(target)) target += path.extname(name);
    target = cleanName(target);
    if (target === name) return name;
    if (fs.existsSync(fileOf(target))) throw new UserError('Já existe um arquivo com esse nome');
    fs.renameSync(fileOf(name), fileOf(target));
    replaceEverywhere(name, target);
    return target;
  }

  function remove(name) {
    existing(name);
    fs.unlinkSync(fileOf(name));
    replaceEverywhere(name, null);
  }

  // apaga restos de uploads interrompidos em execuções anteriores
  for (const f of fs.readdirSync(dir)) {
    if (/^\.upload-.*\.part$/.test(f)) fs.rmSync(fileOf(f), { force: true });
  }

  return {
    fileOf, names, existing, list, playlists, queue, thumbnail, upload, rename, remove,
    setOnAir, source, createPlaylist, renamePlaylist, deletePlaylist, addToPlaylist, removeFromPlaylist,
    orderPlaylist, setPower,
    get onAir() { return state.onAir; },
    get on() { return state.on !== false; },
  };
}

module.exports = { createLibrary, UserError, ALL, IMAGE_EXT, FFMPEG };
