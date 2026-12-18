'use strict';
// Um canal = um ffmpeg transmitindo uma fonte para todas as telas que a assistem.
const path = require('path');
const { spawn } = require('child_process');
const { IMAGE_EXT, FFMPEG } = require('./library');

const FPS = Number(process.env.FPS) || 30;
const MAX_BUFFER = 8 * 1024 * 1024; // cliente lento: descarta em vez de acumular

function send(ws, data) {
  if (ws.readyState === ws.OPEN && ws.bufferedAmount < MAX_BUFFER) ws.send(data);
}

function mimeOf(moov) {
  const i = moov.indexOf('avcC');
  return `video/mp4; codecs="avc1.${moov.subarray(i + 5, i + 8).toString('hex')}"`;
}

class Channel {
  // ctx: { library, store, live, liveArgs, positions }
  constructor(ctx, key, source, mode) {
    Object.assign(this, { ctx, key, source, mode });
    this.clients = new Set();
    this.proc = null;
    this.init = null;
    this.playing = null;
    this.startedAt = 0;
    this.timer = null;
    this.looping = false;
    this.held = false; // arquivo sendo renomeado ou excluído
    const saved = ctx.positions.get(this.positionKey);
    this.current = saved ? saved.current : null;
    this.position = saved ? saved.position : 0;
  }

  get positionKey() {
    return this.key.slice(this.key.indexOf('|') + 1);
  }

  queue() {
    return this.ctx.live ? [] : this.ctx.library.queue(this.source);
  }

  // mantém "current" válido quando a fila muda
  sync() {
    const queue = this.queue();
    const i = queue.indexOf(this.current);
    if (i >= 0) this.position = i;
    else {
      this.position = queue.length ? this.position % queue.length : 0;
      this.current = queue[this.position] || null;
    }
    this.ctx.positions.set(this.positionKey, { current: this.current, position: this.position });
    return queue;
  }

  skip(step) {
    const queue = this.sync();
    if (!queue.length) return;
    this.position = (this.position + step + queue.length) % queue.length;
    this.current = queue[this.position];
    this.sync();
  }

  jumpTo(name) {
    this.current = name;
    this.position = 0;
    this.sync();
  }

  add(ws) {
    this.clients.add(ws);
    if (this.mode === 'mse' && this.init) this.sendInit(ws);
    if (!this.proc) this.start();
  }

  remove(ws) {
    this.clients.delete(ws);
    if (!this.clients.size) this.stop();
  }

  hasScreens() {
    return [...this.clients].some((ws) => ws.playerId);
  }

  sendInit(ws) {
    ws.send(JSON.stringify({ type: 'init', mime: this.init.mime }));
    ws.send(this.init.data);
  }

  input() {
    const test = ['-re', '-f', 'lavfi', '-i', `testsrc2=size=1280x720:rate=${FPS}`];
    this.looping = false;
    if (this.ctx.live) return this.ctx.liveArgs || test;
    const queue = this.sync();
    if (!this.current) return test;
    const file = path.resolve(this.ctx.library.fileOf(this.current));
    this.looping = queue.length === 1;
    if (IMAGE_EXT.test(this.current)) {
      const time = this.looping ? [] : ['-t', String(this.ctx.store.settings.imageSeconds)];
      return ['-re', '-loop', '1', '-framerate', String(FPS), ...time, '-i', file];
    }
    return ['-re', ...(this.looping ? ['-stream_loop', '-1'] : []), '-i', file];
  }

  output(width) {
    const height = Math.round((width * 9) / 16 / 2) * 2;
    const fit = `scale=${width}:${height}:force_original_aspect_ratio=decrease,`
      + `pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2,setsar=1`;
    // a transmissão é sempre sem áudio (-an)
    if (this.mode === 'mjpeg') {
      return ['-map', '0:v:0', '-an', '-vf', `${fit},scale=960:-2,fps=15`, '-pix_fmt', 'yuvj420p',
        '-c:v', 'mjpeg', '-q:v', '6', '-f', 'image2pipe', 'pipe:1'];
    }
    const rate = width >= 1920 ? '5M' : width >= 1280 ? '3M' : '1500k';
    return ['-map', '0:v:0', '-an', '-vf', `${fit},fps=${FPS},format=yuv420p`,
      '-c:v', 'libx264', '-preset', 'veryfast', '-tune', 'zerolatency', '-profile:v', 'main',
      '-g', String(FPS), '-keyint_min', String(FPS), '-sc_threshold', '0',
      '-b:v', rate, '-maxrate', rate, '-bufsize', rate,
      '-f', 'mp4', '-movflags', 'frag_keyframe+empty_moov+default_base_moof', 'pipe:1'];
  }

  start() {
    if (this.held || this.proc || !this.clients.size) return;
    clearTimeout(this.timer);
    const input = this.input();
    this.playing = this.ctx.live ? null : this.current;
    this.startedAt = Date.now();
    if (this.playing) {
      console.log('Transmitindo:', this.playing);
      if (this.hasScreens()) this.ctx.store.countMedia(this.playing, 1, 0);
    }
    const proc = spawn(FFMPEG, ['-hide_banner', '-loglevel', 'error', '-nostdin', ...input,
      ...this.output(this.ctx.store.settings.width)], { stdio: ['ignore', 'pipe', 'inherit'], windowsHide: true });
    this.proc = proc;
    const parse = this.mode === 'mse' ? this.mp4Parser() : this.jpegParser();
    // ignora o que ainda chegar de um processo já substituído
    proc.stdout.on('data', (d) => { if (this.proc === proc) parse(d); });
    proc.on('error', (e) => console.error('Falha ao iniciar ffmpeg:', e.message));
    proc.on('close', (code) => {
      if (this.proc !== proc) return; // parado de propósito
      this.proc = null;
      this.init = null;
      // próximo da lista (em erro, após uma pausa)
      if (!this.ctx.live) this.skip(1);
      this.timer = setTimeout(() => this.start(), code === 0 ? 0 : 3000);
    });
  }

  stop() {
    clearTimeout(this.timer);
    this.init = null;
    const proc = this.proc;
    this.proc = null;
    if (!proc || proc.exitCode !== null) return Promise.resolve();
    // no Windows o arquivo só é liberado depois que o processo termina
    const closed = new Promise((resolve) => proc.once('close', resolve));
    proc.kill('SIGKILL');
    return closed;
  }

  restart() {
    this.stop();
    this.start();
  }

  // ajusta o que está no ar quando a fila muda
  apply() {
    if (this.ctx.live || this.held) return;
    const queue = this.sync();
    if (!this.proc) this.start();
    else if (this.playing !== this.current || (this.looping && queue.length !== 1)) this.restart();
  }

  // Divide o MP4 fragmentado em: init (ftyp+moov) e fragmentos (moof+mdat)
  mp4Parser() {
    let buf = Buffer.alloc(0);
    let head = [];
    let frag = [];
    return (chunk) => {
      buf = Buffer.concat([buf, chunk]);
      while (buf.length >= 8) {
        const size = buf.readUInt32BE(0);
        if (size < 8 || buf.length < size) break;
        const type = buf.toString('latin1', 4, 8);
        const box = buf.subarray(0, size);
        buf = buf.subarray(size);
        if (type === 'ftyp') head = [box];
        else if (type === 'moov') {
          head.push(box);
          this.init = { mime: mimeOf(box), data: Buffer.concat(head) };
          for (const ws of this.clients) this.sendInit(ws);
        } else if (type === 'moof') frag = [box];
        else if (type === 'mdat' && frag.length) {
          const data = Buffer.concat([...frag, box]);
          frag = [];
          for (const ws of this.clients) send(ws, data);
        }
      }
    };
  }

  // Separa o fluxo MJPEG em imagens JPEG individuais
  jpegParser() {
    const EOI = Buffer.from([0xff, 0xd9]);
    let buf = Buffer.alloc(0);
    return (chunk) => {
      buf = Buffer.concat([buf, chunk]);
      let end;
      while ((end = buf.indexOf(EOI)) !== -1) {
        const frame = buf.subarray(0, end + 2);
        buf = buf.subarray(end + 2);
        for (const ws of this.clients) {
          if (ws.bufferedAmount < frame.length) send(ws, frame); // um quadro em espera no máximo
        }
      }
    };
  }
}

module.exports = { Channel };
