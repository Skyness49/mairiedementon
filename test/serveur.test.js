'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');

// Cibles possibles :
//   node --test test/                                   → serveur Node local
//   TP_SERVEUR=php [TP_PHP=/chemin/php] node --test test/ → version PHP locale (php -S)
//   TP_URL=https://… TP_CODE=… node --test test/        → instance déjà déployée (instance de test uniquement !)
const PORT = 39000 + Math.floor(Math.random() * 1000);
const DISTANT = process.env.TP_URL ? process.env.TP_URL.replace(/\/+$/, '') : null;
const BASE = DISTANT || `http://127.0.0.1:${PORT}`;
const CODE = DISTANT ? process.env.TP_CODE : 'test-code-1234';
const lib = BASE.startsWith('https') ? require('node:https') : http;
let proc, dir, cookie = '';

function req(method, p, { body, headers = {}, raw = false } = {}) {
  return new Promise((resolve, reject) => {
    const data = body === undefined ? null : typeof body === 'string' ? body : JSON.stringify(body);
    const r = lib.request(BASE + p, { method, headers: {
      ...(data ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(data) } : {}),
      ...(method === 'POST' ? { Origin: BASE } : {}),
      ...(cookie ? { Cookie: cookie } : {}),
      ...headers,
    } }, res => {
      const chunks = [];
      res.on('data', c => chunks.push(c));
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString();
        let json = null; try { json = JSON.parse(text); } catch {}
        resolve({ status: res.statusCode, headers: res.headers, text, json });
      });
    });
    r.on('error', reject);
    if (data) r.write(data);
    r.end();
  });
}

before(async () => {
  if (DISTANT) return;
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tp-'));
  const env = { ...process.env, PORT: String(PORT), LISTEN_HOST: '127.0.0.1', DATA_DIR: dir, CODE_OPERATEUR: CODE, NODE_ENV: 'test', APP_ENV: 'test', PHP_CLI_SERVER_WORKERS: '6' };
  proc = process.env.TP_SERVEUR === 'php'
    ? spawn(process.env.TP_PHP || 'php', ['-S', `127.0.0.1:${PORT}`, path.join(__dirname, '..', 'php', 'router.php')], { env, stdio: 'ignore' })
    : spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], { env, stdio: 'ignore' });
  for (let i = 0; i < 50; i++) {
    try { if ((await req('GET', '/healthz')).status === 200) return; } catch {}
    await new Promise(r => setTimeout(r, 100));
  }
  throw new Error('serveur non démarré');
});
after(async () => {
  if (proc && proc.exitCode === null) { const fini = new Promise(r => proc.once('exit', r)); proc.kill(); await fini; }
  if (dir) fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
});

test('pages servies avec en-têtes de sécurité', async () => {
  const r = await req('GET', '/');
  assert.equal(r.status, 200);
  assert.match(r.headers['content-security-policy'], /script-src 'self'/);
  assert.equal(r.headers['x-frame-options'], 'DENY');
  assert.equal((await req('GET', '/ecran')).status, 200);
  assert.equal((await req('GET', '/../server.js')).status, 404);
  assert.equal((await req('GET', '/%2e%2e/server.js')).status, 404);
});

test('état public : 4 groupes de Menton, chronos à 0 sans limite, sans secret', async () => {
  const r = await req('GET', '/api/etat');
  assert.equal(r.status, 200);
  assert.deepEqual(r.json.groupes.map(g => g.sieges), [29, 4, 3, 3]);
  assert.ok(r.json.groupes.every(g => g.alloueS === 0 && g.ecouleMs === 0 && g.elus === undefined));
  assert.equal(r.json.sessionGen, undefined);
  assert.ok(typeof r.json.now === 'number');
});

test('actions refusées sans connexion', async () => {
  const r = await req('POST', '/api/action', { body: { type: 'donner', groupeId: 'g1' } });
  assert.equal(r.status, 401);
  assert.equal((await req('GET', '/api/journal.csv')).status, 401);
});

test('origine étrangère refusée', async () => {
  const r = await req('POST', '/api/connexion', { body: { code: CODE }, headers: { Origin: 'https://evil.example' } });
  assert.equal(r.status, 403);
});

test('mauvais code puis bon code', async () => {
  const bad = await req('POST', '/api/connexion', { body: { code: 'nope' } });
  assert.equal(bad.status, 401);
  const ok = await req('POST', '/api/connexion', { body: { code: CODE } });
  assert.equal(ok.status, 200);
  const sc = ok.headers['set-cookie'][0];
  assert.match(sc, /HttpOnly/); assert.match(sc, /SameSite=Strict/);
  cookie = sc.split(';')[0];
  assert.equal((await req('GET', '/api/session')).json.operateur, true);
});

test('cookie falsifié refusé', async () => {
  const saved = cookie;
  const [n, v] = cookie.split('=');
  cookie = `${n}=${v.slice(0, -2)}xx`;
  assert.equal((await req('GET', '/api/session')).json.operateur, false);
  cookie = saved;
});

test('donner la parole, passer, suspendre, journal', async () => {
  let r = await req('POST', '/api/action', { body: { type: 'donner', groupeId: 'g2' } });
  assert.equal(r.status, 200);
  assert.equal(r.json.actif.groupeId, 'g2');
  assert.equal(r.json.actif.orateur, undefined);
  // idempotent : deux tablettes qui appuient en même temps
  r = await req('POST', '/api/action', { body: { type: 'donner', groupeId: 'g2' } });
  assert.equal(r.json.actif.groupeId, 'g2');
  await new Promise(r => setTimeout(r, 1100));
  r = await req('POST', '/api/action', { body: { type: 'donner', groupeId: 'g4' } });
  assert.equal(r.json.actif.groupeId, 'g4');
  const g2 = r.json.groupes.find(g => g.id === 'g2');
  assert.ok(g2.ecouleMs >= 1000);
  assert.equal(r.json.journal.length, 1);
  assert.equal(r.json.journal[0].groupe, 'Renouveau pour Menton');
  r = await req('POST', '/api/action', { body: { type: 'suspendre', groupeId: 'g1' } }); // autre groupe : sans effet
  assert.equal(r.json.actif.groupeId, 'g4');
  r = await req('POST', '/api/action', { body: { type: 'suspendre' } });
  assert.equal(r.json.actif, null);
});

test('corrections bornées et jamais négatives', async () => {
  let r = await req('POST', '/api/action', { body: { type: 'corriger', groupeId: 'g3', deltaMs: -60000 } });
  assert.equal(r.json.groupes.find(g => g.id === 'g3').ecouleMs, 0);
  r = await req('POST', '/api/action', { body: { type: 'corriger', groupeId: 'g3', deltaMs: 10000 } });
  assert.equal(r.json.groupes.find(g => g.id === 'g3').ecouleMs, 10000);
  r = await req('POST', '/api/action', { body: { type: 'corriger', groupeId: 'g3', deltaMs: 99999999 } });
  assert.equal(r.status, 400);
});

test('réglages validés, HTML neutralisé comme texte', async () => {
  const etat = (await req('GET', '/api/etat')).json;
  const groupes = etat.groupes.map(g => ({ ...g }));
  groupes[0].alloueS = 1800;
  groupes[1].nom = '<img src=x onerror=alert(1)>';
  let r = await req('POST', '/api/action', { body: { type: 'reglages', titre: 'Séance test', groupes } });
  assert.equal(r.status, 200);
  assert.equal(r.json.groupes[0].alloueS, 1800);
  assert.equal(r.json.groupes[1].nom, '<img src=x onerror=alert(1)>'); // stocké tel quel, affiché via textContent
  assert.equal(r.json.seance.titre, 'Séance test');
  r = await req('POST', '/api/action', { body: { type: 'reglages', groupes: [{ nom: '', alloueS: 1, sieges: 1 }] } });
  assert.equal(r.status, 400);
  r = await req('POST', '/api/action', { body: { type: 'reglages', groupes: Array(9).fill({ nom: 'x', alloueS: 1, sieges: 1 }) } });
  assert.equal(r.status, 400);
});

test('export CSV protégé contre les formules', async () => {
  const etat = (await req('GET', '/api/etat')).json;
  const groupes = etat.groupes.map(g => ({ ...g }));
  groupes[0].nom = '=HYPERLINK("x")';
  assert.equal((await req('POST', '/api/action', { body: { type: 'reglages', groupes } })).status, 200);
  await req('POST', '/api/action', { body: { type: 'donner', groupeId: 'g1' } });
  await new Promise(r => setTimeout(r, 1100));
  await req('POST', '/api/action', { body: { type: 'suspendre' } });
  const r = await req('GET', '/api/journal.csv');
  assert.equal(r.status, 200);
  assert.match(r.text, /"'=HYPERLINK/);
});

test('flux temps réel diffuse les changements', async () => {
  const recu = new Promise((resolve, reject) => {
    const r = lib.get(BASE + '/api/flux', res => {
      let buf = '', n = 0;
      res.on('data', c => {
        buf += c;
        const evs = buf.split('\n\n'); buf = evs.pop();
        for (const ev of evs) if (ev.includes('event: etat')) {
          n++;
          if (n === 1) req('POST', '/api/action', { body: { type: 'donner', groupeId: 'g3' } });
          else { const d = JSON.parse(ev.split('data: ')[1]); r.destroy(); resolve(d); }
        }
      });
    });
    r.on('error', () => {});
    setTimeout(() => reject(new Error('rien reçu')), 3000);
  });
  const d = await recu;
  assert.equal(d.actif.groupeId, 'g3');
});

test('nouvelle séance : archive et remise à zéro', async () => {
  const r = await req('POST', '/api/action', { body: { type: 'nouvelleSeance', titre: 'Conseil du 18 décembre' } });
  assert.equal(r.json.actif, null);
  assert.equal(r.json.journal.length, 0);
  assert.ok(r.json.groupes.every(g => g.ecouleMs === 0));
  if (dir) assert.equal(fs.readdirSync(path.join(dir, 'seances')).length, 1);
});

test('action orateur supprimée', async () => {
  const r = await req('POST', '/api/action', { body: { type: 'orateur', groupeId: 'g1', orateur: 'x' } });
  assert.equal(r.status, 400);
});

test('migration : ancien état avec orateur et limite 15 min', async () => {
  if (DISTANT || process.env.TP_SERVEUR === 'php') return; // testé sur Node (même logique en PHP)
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'tp-mig-'));
  const ancien = { rev: 3, sessionGen: 1, seance: { titre: 'x', debut: null }, actif: { groupeId: 'g1', depuis: Date.now(), orateur: 'A' },
    groupes: [{ id: 'g1', nom: 'G', role: 'majorite', sieges: 1, couleur: '#1F5FA8', alloueS: 900, ecouleMs: 0, prochainOrateur: 'A', elus: ['A'], tete: 'A' }],
    journal: [{ groupeId: 'g1', groupe: 'G', orateur: 'A', debut: 1, fin: 2, dureeMs: 1 }] };
  fs.writeFileSync(path.join(d, 'etat.json'), JSON.stringify(ancien));
  const port = PORT + 1;
  const p = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], { env: { ...process.env, PORT: String(port), LISTEN_HOST: '127.0.0.1', DATA_DIR: d, CODE_OPERATEUR: CODE, NODE_ENV: 'test' }, stdio: 'ignore' });
  try {
    let e;
    for (let i = 0; i < 50 && !e; i++) { await new Promise(r => setTimeout(r, 100)); e = await fetch(`http://127.0.0.1:${port}/api/etat`).then(r => r.json()).catch(() => null); }
    assert.equal(e.groupes[0].alloueS, 0);
    assert.equal(e.groupes[0].prochainOrateur, undefined);
    assert.equal(e.actif.orateur, undefined);
    assert.equal(e.journal[0].orateur, undefined);
  } finally { p.kill(); fs.rmSync(d, { recursive: true, force: true }); }
});

test('déconnecter tous les appareils invalide les sessions', async () => {
  assert.equal((await req('POST', '/api/deconnecter-tout', { body: {} })).status, 200);
  assert.equal((await req('GET', '/api/session')).json.operateur, false);
});

test('limitation des essais de code, même en rafale parallèle', async () => {
  cookie = '';
  const rs = await Promise.all(Array.from({ length: 30 }, (_, i) => req('POST', '/api/connexion', { body: { code: 'faux' + i } })));
  let echecs = rs.filter(r => r.status === 401).length;
  assert.ok(rs.every(r => r.status === 401 || r.status === 429));
  // On continue un par un jusqu'au blocage : au total, jamais plus de 10 codes réellement vérifiés.
  for (let i = 0; i < 12; i++) {
    const r = await req('POST', '/api/connexion', { body: { code: 'suite' + i } });
    if (r.status === 429 && /essais/.test(r.json.erreur)) break;
    if (r.status === 401) echecs++;
  }
  assert.ok(echecs <= 10, `${echecs} essais vérifiés au lieu de 10 maximum`);
  const apres = await req('POST', '/api/connexion', { body: { code: CODE } });
  assert.equal(apres.status, 429, 'même le bon code est refusé pendant le blocage de cette IP');
});
