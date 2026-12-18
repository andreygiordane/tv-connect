'use strict';
// Teste de ponta a ponta: sobe o servidor numa pasta temporária (precisa do ffmpeg).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn, execFileSync } = require('child_process');
const WebSocket = require('ws');

const PORT = 8000 + Math.floor(Math.random() * 1000) + 500;
const B = `http://127.0.0.1:${PORT}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const post = async (a, b) => { const r = await fetch(B + '/api/' + a, { method: 'POST', headers: { 'X-Panel': '1' }, body: JSON.stringify(b) }); return [r.status, await r.json()]; };
const state = async () => (await fetch(B + '/api/state')).json();
function tv(q) {
  const ws = new WebSocket(B.replace('http', 'ws') + '/ws?' + q);
  const got = { types: [], bytes: 0, ws };
  ws.on('message', (d, bin) => { if (bin) got.bytes += d.length; else got.types.push(JSON.parse(d).type); });
  return got;
}
const ok = (c, m) => assert.ok(c, m);

test('painel, TVs, playlists, programação e relatórios', { timeout: 90000 }, async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tvc-'));
  const make = (name, ...args) => execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', ...args, path.join(dir, name)]);
  for (const name of ['Caminandes 1 - Llama Drama.webm', 'Caminandes 2 - Gran Dillama.webm', 'Glass Half.webm']) {
    make(name, '-i', 'testsrc=s=320x180:d=60', '-c:v', 'libvpx', '-deadline', 'realtime');
  }
  make('Avisos do dia.png', '-i', 'color=c=teal:s=800x601', '-frames:v', '1');
  fs.writeFileSync(path.join(dir, '.state.json'), JSON.stringify({ on: true, onAir: { type: 'playlist', id: 'anterior' },
    playlists: [{ id: 'anterior', name: 'Loop', items: ['Caminandes 1 - Llama Drama.webm'] }] }));
  const server = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')],
    { env: { ...process.env, MEDIA_DIR: dir, PORT: String(PORT) }, stdio: 'ignore' });
  t.after(async () => {
    server.kill('SIGTERM');
    await new Promise((r) => server.once('close', r));
    fs.rmSync(dir, { recursive: true, force: true });
  });
  await sleep(1000);

  const [, c] = await post('player/create', { name: 'Recepção', location: 'Sede' });
  ok(c.id === 'recepcao', 'cria TV ' + c.id);
  const a = tv('mode=mse&tv=recepcao'), b = tv('mode=mse&tv=nova-1'), m = tv('mode=mjpeg&tv=antiga');
  await sleep(4000);
  ok(a.bytes > 1000 && b.bytes > 1000 && m.bytes > 1000, `recebem vídeo ${a.bytes} ${b.bytes} ${m.bytes}`);
  let s = await state();
  ok(s.players.length === 3 && s.players.every((p) => p.online), 'três TVs online, duas auto-cadastradas');
  const [, pl] = await post('playlist/create', { name: 'Institucional', description: 'x', items: ['Avisos do dia.png', 'Glass Half.webm'] });
  await post('player/update', { id: 'recepcao', source: { type: 'playlist', id: pl.id } });
  await sleep(4000);
  s = await state();
  ok(s.channels.some((x) => x.current === 'Avisos do dia.png'), 'TV recebe playlist própria com imagem');
  ok(s.channels.length === 3, 'canais: ' + JSON.stringify(s.channels.map((x) => [x.source, x.mode, x.current])));
  await post('skip', { source: { type: 'playlist', id: pl.id }, step: 1 });
  s = await state();
  ok(s.channels.some((x) => x.current === 'Glass Half.webm'), 'próximo');
  const hhmm = (d) => d.toTimeString().slice(0, 5);
  const now = Date.now();
  let [st] = await post('schedule/save', { title: 'Agora', start: hhmm(new Date(now - 3600e3)), end: hhmm(new Date(now + 3600e3)), days: [0,1,2,3,4,5,6], players: ['recepcao'], source: { type: 'video', name: 'Caminandes 2 - Gran Dillama.webm' } });
  ok(st === 200, 'salva programação');
  s = await state();
  const r = s.players.find((p) => p.id === 'recepcao');
  ok(r.scheduled === 'Agora' && r.effective.type === 'video', 'programação tem prioridade');
  ok(s.players.find((p) => p.id === 'nova-1').effective.type === 'playlist', 'outras TVs não são afetadas');
  await post('video/rename', { name: 'Caminandes 2 - Gran Dillama.webm', newName: 'C2' });
  s = await state();
  ok(s.schedule[0].source.name === 'C2.webm', 'renomear atualiza a programação');
  await post('video/delete', { name: 'C2.webm' });
  ok((await state()).schedule.length === 0, 'excluir arquivo remove a programação');
  a.types.length = 0;
  await post('power', { on: false }); await sleep(500);
  ok(a.types.includes('off') && (await state()).channels.length === 0, 'desligar');
  await post('power', { on: true }); await sleep(2000);
  ok(a.types.includes('init'), 'religar');
  const before = (await state()).players.length;
  const p = tv('mode=mse&preview=default'); await sleep(2500);
  ok(p.bytes > 0 && (await state()).players.length === before, 'prévia não vira TV');
  const up = await fetch(B + '/api/upload?name=novo.png&playlist=' + pl.id, { method: 'POST', headers: { 'X-Panel': '1' }, body: require('fs').readFileSync(dir + '/Avisos do dia.png') });
  ok(up.status === 200 && (await state()).playlists.find((x) => x.id === pl.id).items.includes('novo.png'), 'upload para a playlist');
  const bad = await fetch(B + '/api/upload?name=ruim.mp4', { method: 'POST', headers: { 'X-Panel': '1' }, body: 'lixo' });
  ok(bad.status === 400, 'recusa arquivo inválido');
  ok((await fetch(B + '/api/thumb?name=novo.png')).status === 200, 'miniatura de imagem');
  ok((await fetch(B + '/api/thumb?name=' + encodeURIComponent('Glass Half.webm'))).status === 200, 'miniatura de vídeo');
  await sleep(10000);
  const rep = await (await fetch(B + '/api/reports?days=7')).json();
  ok(rep.media.length && rep.players.length && rep.events.length, 'relatórios ' + rep.media.length + '/' + rep.players.length);
  ok((await (await fetch(B + '/api/reports.csv?days=7')).text()).includes('Conteúdo'), 'CSV');
  [st] = await post('settings/save', { userName: 'João Melo', company: 'Acme', imageSeconds: 8, width: 1280, autoRegister: true });
  ok(st === 200, 'configurações');
  ok((await fetch(B + '/api/power', { method: 'POST', body: '{}' })).status === 403, 'sem cabeçalho é recusado');
  for (const x of [a, b, m, p]) x.ws.close();

  // renomear e excluir o arquivo que está no ar
  const q = tv('mode=mse&preview=video:Glass%20Half.webm');
  await sleep(2000);
  ok((await post('video/rename', { name: 'Glass Half.webm', newName: 'Meio copo' }))[0] === 200, 'renomeia no ar');
  ok((await post('video/delete', { name: 'Meio copo.webm' }))[0] === 200, 'exclui');
  q.ws.close();
  // senha
  ok((await post('settings/password', { password: 'segredo' }))[0] === 200, 'define senha');
  ok((await state()).settings.hasPassword, 'senha ativa (este computador continua entrando)');
});
