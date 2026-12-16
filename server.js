'use strict';
// Temps de parole — Conseil municipal de Menton
// Serveur Node sans dépendance : état partagé, synchro temps réel (SSE), accès opérateur protégé.

const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { defaultState, PALETTE } = require('./lib/defaults');

const PORT = Number(process.env.PORT) || 3000;
const HOST = process.env.LISTEN_HOST || '::'; // IPv4 + IPv6 (localhost = ::1 sous Alpine)
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
const PUBLIC_DIR = path.join(__dirname, 'public');
const PROD = process.env.NODE_ENV === 'production';
const TRUST_PROXY = process.env.TRUST_PROXY !== '0';
const PUBLIC_ORIGIN = (process.env.PUBLIC_ORIGIN || '').replace(/\/+$/, '');
const SESSION_HOURS = 14;

fs.mkdirSync(path.join(DATA_DIR, 'seances'), { recursive: true, mode: 0o700 });

// ─── Code opérateur ─────────────────────────────────────────────────────────
let code = process.env.CODE_OPERATEUR || '';
if (!code) {
  if (PROD) { console.error('CODE_OPERATEUR manquant : définissez-le (8 caractères minimum).'); process.exit(1); }
  code = crypto.randomInt(10000000, 99999999).toString();
  console.log(`[dev] CODE_OPERATEUR non défini, code temporaire : ${code}`);
}
if (code.length < 8 && PROD) { console.error('CODE_OPERATEUR trop court (8 caractères minimum).'); process.exit(1); }
const codeSalt = crypto.randomBytes(16);
const codeHash = crypto.scryptSync(code, codeSalt, 32);
code = null;

// Secret de signature des sessions (persistant pour survivre aux redémarrages)
function loadSecret() {
  if (process.env.SESSION_SECRET && process.env.SESSION_SECRET.length >= 32) return process.env.SESSION_SECRET;
  const f = path.join(DATA_DIR, 'secret');
  try { return fs.readFileSync(f, 'utf8').trim(); } catch {}
  const s = crypto.randomBytes(48).toString('base64url');
  fs.writeFileSync(f, s, { mode: 0o600 });
  return s;
}
// La clé dépend du code : changer CODE_OPERATEUR déconnecte tous les appareils.
const signKey = crypto.createHmac('sha256', loadSecret()).update(codeHash).digest();

// ─── État ───────────────────────────────────────────────────────────────────
const STATE_FILE = path.join(DATA_DIR, 'etat.json');
let state;
try { state = JSON.parse(fs.readFileSync(STATE_FILE, 'utf8')); } catch { state = defaultState(); }
if (!state || !Array.isArray(state.groupes)) state = defaultState();
state.sessionGen ||= 1;
if ((state.version || 1) < 2) { // v2 : chronos qui partent de 0 (sans limite par défaut), plus d'orateur
  for (const g of state.groupes) { g.alloueS = 0; delete g.prochainOrateur; delete g.elus; delete g.tete; }
  if (state.actif) delete state.actif.orateur;
  for (const j of state.journal || []) delete j.orateur;
  state.version = 2;
}

function save() {
  const tmp = STATE_FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(state), { mode: 0o600 });
  fs.renameSync(tmp, STATE_FILE);
}

function publicState() {
  const { sessionGen, ...rest } = state;
  return { ...rest, now: Date.now() };
}

const clients = new Set();
function broadcast() {
  const msg = `event: etat\ndata: ${JSON.stringify(publicState())}\n\n`;
  for (const c of clients) c.res.write(msg);
}
function commit() { state.rev = (state.rev || 0) + 1; save(); broadcast(); }

const findGroupe = id => state.groupes.find(g => g.id === id);

// Clôt l'intervention en cours (sans changer de groupe actif).
function closeIntervention(now) {
  const a = state.actif;
  if (!a) return;
  const g = findGroupe(a.groupeId);
  const duree = Math.max(0, now - a.depuis);
  if (g) g.ecouleMs += duree;
  if (duree >= 1000) {
    state.journal.push({ groupeId: a.groupeId, groupe: g ? g.nom : '?', debut: a.depuis, fin: now, dureeMs: duree });
    if (state.journal.length > 3000) state.journal.splice(0, state.journal.length - 3000);
  }
}

function str(v, max) {
  if (typeof v !== 'string') return '';
  return v.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
}

function archive() {
  if (!state.journal.length && !state.groupes.some(g => g.ecouleMs > 0)) return;
  const stamp = new Date(state.seance.debut || Date.now()).toISOString().replace(/[:.]/g, '-');
  const f = path.join(DATA_DIR, 'seances', `${stamp}.json`);
  fs.writeFileSync(f, JSON.stringify({ seance: state.seance, groupes: state.groupes, journal: state.journal }, null, 1), { mode: 0o600 });
}

class HttpError extends Error { constructor(status, msg) { super(msg); this.status = status; } }

function applyAction(a) {
  const now = Date.now();
  switch (a.type) {
    case 'donner': { // donner la parole à un groupe (idempotent : deux tablettes qui appuient ensemble)
      const g = findGroupe(a.groupeId);
      if (!g) throw new HttpError(404, 'Groupe inconnu');
      if (state.actif && state.actif.groupeId === g.id) return false;
      closeIntervention(now);
      state.actif = { groupeId: g.id, depuis: now };
      if (!state.seance.debut) state.seance.debut = now;
      return true;
    }
    case 'suspendre': { // si groupeId est donné, ne suspend que ce groupe
      if (!state.actif) return false;
      if (a.groupeId && a.groupeId !== state.actif.groupeId) return false;
      closeIntervention(now);
      state.actif = null;
      return true;
    }
    case 'corriger': {
      const g = findGroupe(a.groupeId);
      if (!g) throw new HttpError(404, 'Groupe inconnu');
      const d = Number(a.deltaMs);
      if (!Number.isInteger(d) || Math.abs(d) > 3600000 || d === 0) throw new HttpError(400, 'Correction invalide');
      const running = state.actif && state.actif.groupeId === g.id ? now - state.actif.depuis : 0;
      g.ecouleMs = Math.max(-running, g.ecouleMs + d);
      return true;
    }
    case 'zeroGroupe': {
      const g = findGroupe(a.groupeId);
      if (!g) throw new HttpError(404, 'Groupe inconnu');
      if (state.actif && state.actif.groupeId === g.id) { closeIntervention(now); state.actif = null; }
      g.ecouleMs = 0;
      return true;
    }
    case 'nouvelleSeance': {
      closeIntervention(now);
      state.actif = null;
      archive();
      for (const g of state.groupes) g.ecouleMs = 0;
      state.journal = [];
      state.seance = { titre: str(a.titre, 120) || state.seance.titre, debut: null };
      return true;
    }
    case 'reglages': {
      const titre = str(a.titre, 120);
      if (!Array.isArray(a.groupes) || a.groupes.length < 1 || a.groupes.length > 8) throw new HttpError(400, 'Entre 1 et 8 groupes');
      const next = a.groupes.map((x, i) => {
        const old = typeof x.id === 'string' ? findGroupe(x.id) : null;
        const nom = str(x.nom, 60);
        if (!nom) throw new HttpError(400, `Nom manquant pour le groupe ${i + 1}`);
        const alloueS = Number(x.alloueS);
        if (!Number.isInteger(alloueS) || alloueS < 0 || alloueS > 36000) throw new HttpError(400, `Temps alloué invalide (${nom})`);
        const sieges = Number(x.sieges);
        if (!Number.isInteger(sieges) || sieges < 0 || sieges > 99) throw new HttpError(400, `Nombre d'élus invalide (${nom})`);
        const couleur = PALETTE.includes(x.couleur) ? x.couleur : PALETTE[i % PALETTE.length];
        return {
          id: old ? old.id : crypto.randomBytes(6).toString('hex'),
          nom, role: x.role === 'majorite' ? 'majorite' : 'opposition',
          sieges, couleur, alloueS,
          ecouleMs: old ? old.ecouleMs : 0,
        };
      });
      if (state.actif && !next.some(g => g.id === state.actif.groupeId)) { closeIntervention(now); state.actif = null; }
      state.groupes = next;
      if (titre) state.seance.titre = titre;
      return true;
    }
    default:
      throw new HttpError(400, 'Action inconnue');
  }
}

// ─── Sessions ───────────────────────────────────────────────────────────────
function sign(payload) { return crypto.createHmac('sha256', signKey).update(payload).digest('base64url'); }
function makeToken() {
  const p = Buffer.from(JSON.stringify({ exp: Date.now() + SESSION_HOURS * 3600e3, gen: state.sessionGen, n: crypto.randomBytes(8).toString('hex') })).toString('base64url');
  return `${p}.${sign(p)}`;
}
function parseCookies(req) {
  const out = {};
  for (const part of (req.headers.cookie || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = part.slice(i + 1).trim();
  }
  return out;
}
function isOperator(req) {
  const t = parseCookies(req)[COOKIE];
  if (!t || t.length > 400) return false;
  const [p, s] = t.split('.');
  if (!p || !s) return false;
  const expected = Buffer.from(sign(p));
  const given = Buffer.from(s);
  if (expected.length !== given.length || !crypto.timingSafeEqual(expected, given)) return false;
  try {
    const o = JSON.parse(Buffer.from(p, 'base64url').toString());
    return o.exp > Date.now() && o.gen === state.sessionGen;
  } catch { return false; }
}

// ─── Anti force brute ───────────────────────────────────────────────────────
// Pas de blocage global : un attaquant pourrait sinon empêcher les opérateurs de se connecter.
// La protection repose sur la limite par IP + un code long (≥ 12 caractères aléatoires conseillés).
const fails = new Map(); // ip -> [timestamps]
const WINDOW = 15 * 60e3;
const MAX_ESSAIS = 10;     // par IP et par fenêtre (plusieurs tablettes peuvent partager l'IP du Wi-Fi)
function tooMany(ip) {
  const now = Date.now();
  const l = (fails.get(ip) || []).filter(t => now - t < WINDOW);
  fails.set(ip, l);
  return l.length >= MAX_ESSAIS;
}
// L'essai est compté AVANT la vérification : des requêtes envoyées en parallèle ne peuvent pas dépasser la limite.
function noteFail(ip) { fails.get(ip).push(Date.now()); if (fails.size > 50000) fails.clear(); }
let loginsEnCours = 0;
const MAX_LOGINS_SIMULTANES = 8; // le calcul scrypt est coûteux : on borne le travail en parallèle
const scryptAsync = (s, salt) => new Promise((ok, ko) => crypto.scrypt(s, salt, 32, (e, k) => e ? ko(e) : ok(k)));
setInterval(() => { const now = Date.now(); for (const [k, l] of fails) if (!l.some(t => now - t < WINDOW)) fails.delete(k); }, 60e3).unref();

// ─── HTTP ───────────────────────────────────────────────────────────────────
function clientIp(req) {
  if (TRUST_PROXY && req.headers['x-forwarded-for']) {
    const parts = String(req.headers['x-forwarded-for']).split(',').map(s => s.trim()).filter(Boolean);
    if (parts.length) return parts[parts.length - 1];
  }
  return req.socket.remoteAddress || '?';
}
function isHttps(req) {
  return TRUST_PROXY ? String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim() === 'https' : false;
}
const COOKIE = PROD ? '__Host-tp' : 'tp';
function expectedOrigin(req) {
  if (PUBLIC_ORIGIN) return PUBLIC_ORIGIN;
  return `${isHttps(req) ? 'https' : 'http'}://${req.headers.host}`;
}

const CSP = "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; font-src 'self'; manifest-src 'self'; media-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'";
function secHeaders(req, res) {
  res.setHeader('Content-Security-Policy', CSP);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=(), usb=()');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
  if (isHttps(req)) res.setHeader('Strict-Transport-Security', 'max-age=31536000');
}

function json(res, status, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(body);
}

function readJson(req, limit = 32 * 1024) {
  return new Promise((resolve, reject) => {
    if (!/^application\/json\b/i.test(req.headers['content-type'] || '')) return reject(new HttpError(415, 'JSON attendu'));
    let size = 0; const chunks = [];
    const timer = setTimeout(() => { reject(new HttpError(408, 'Délai dépassé')); req.destroy(); }, 10000);
    req.on('close', () => clearTimeout(timer));
    req.on('data', c => { size += c.length; if (size > limit) { reject(new HttpError(413, 'Requête trop grosse')); req.destroy(); } else chunks.push(c); });
    req.on('end', () => { try { const o = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'); if (!o || typeof o !== 'object' || Array.isArray(o)) throw 0; resolve(o); } catch { reject(new HttpError(400, 'JSON invalide')); } });
    req.on('error', reject);
  });
}

const TYPES = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.png': 'image/png', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json', '.ico': 'image/x-icon', '.json': 'application/json' };
const ROUTES = { '/': 'index.html', '/ecran': 'ecran.html' };
function serveStatic(req, res, pathname) {
  const rel = ROUTES[pathname] || pathname.slice(1);
  const file = path.normalize(path.join(PUBLIC_DIR, rel));
  if (!file.startsWith(PUBLIC_DIR + path.sep)) return json(res, 404, { erreur: 'Introuvable' });
  fs.stat(file, (err, st) => {
    if (err || !st.isFile()) return json(res, 404, { erreur: 'Introuvable' });
    const ext = path.extname(file);
    res.writeHead(200, {
      'Content-Type': TYPES[ext] || 'application/octet-stream',
      'Content-Length': st.size,
      'Cache-Control': ext === '.png' ? 'public, max-age=86400' : 'no-cache',
    });
    if (req.method === 'HEAD') return res.end();
    fs.createReadStream(file).pipe(res);
  });
}

function csvCell(v) {
  let s = String(v ?? '');
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; // anti injection de formules
  return `"${s.replace(/"/g, '""')}"`;
}
function fmtDuree(ms) { const s = Math.round(ms / 1000); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; }
function csv() {
  const tz = { timeZone: 'Europe/Paris' };
  const rows = [['Groupe', 'Début', 'Fin', 'Durée (min:s)', 'Durée (s)']];
  for (const j of state.journal) rows.push([j.groupe, new Date(j.debut).toLocaleTimeString('fr-FR', tz), new Date(j.fin).toLocaleTimeString('fr-FR', tz), fmtDuree(j.dureeMs), Math.round(j.dureeMs / 1000)]);
  rows.push([]);
  rows.push(['Total par groupe', '', '', 'Utilisé', 'Limite (s)']);
  const now = Date.now();
  for (const g of state.groupes) {
    const used = g.ecouleMs + (state.actif && state.actif.groupeId === g.id ? now - state.actif.depuis : 0);
    rows.push([g.nom, '', '', fmtDuree(used), g.alloueS || '']);
  }
  return '﻿' + rows.map(r => r.map(csvCell).join(';')).join('\r\n');
}

const sseByIp = new Map();
const MAX_SSE_IP = 80, MAX_SSE = 500; // un Wi-Fi de mairie = souvent une seule IP publique

async function handle(req, res) {
  secHeaders(req, res);
  const url = new URL(req.url, 'http://x');
  const p = url.pathname;
  const ip = clientIp(req);

  if (p === '/healthz') return json(res, 200, { ok: true });

  if (req.method === 'POST') {
    if (req.headers.origin !== expectedOrigin(req)) throw new HttpError(403, 'Origine refusée');
  }

  if (p === '/api/etat' && req.method === 'GET') return json(res, 200, publicState());

  if (p === '/api/flux' && req.method === 'GET') {
    const n = sseByIp.get(ip) || 0;
    // Les tablettes opérateur connectées ne sont jamais refusées : une saturation ne peut pas bloquer la séance.
    if (!isOperator(req) && (n >= MAX_SSE_IP || clients.size >= MAX_SSE)) throw new HttpError(429, 'Trop de connexions');
    sseByIp.set(ip, n + 1);
    res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-store', 'Connection': 'keep-alive', 'X-Accel-Buffering': 'no' });
    res.write(`retry: 2000\nevent: etat\ndata: ${JSON.stringify(publicState())}\n\n`);
    const c = { res };
    clients.add(c);
    const ping = setInterval(() => res.write(`event: ping\ndata: ${Date.now()}\n\n`), 15000);
    req.on('close', () => {
      clearInterval(ping); clients.delete(c);
      const m = (sseByIp.get(ip) || 1) - 1; if (m <= 0) sseByIp.delete(ip); else sseByIp.set(ip, m);
    });
    return;
  }

  if (p === '/api/session' && req.method === 'GET') return json(res, 200, { operateur: isOperator(req) });

  if (p === '/api/connexion' && req.method === 'POST') {
    if (tooMany(ip)) throw new HttpError(429, 'Trop d’essais. Réessayez dans 15 minutes.');
    if (loginsEnCours >= MAX_LOGINS_SIMULTANES) throw new HttpError(429, 'Serveur occupé, réessayez dans un instant.');
    noteFail(ip); // compté d'avance, effacé si le code est bon
    loginsEnCours++;
    let bon = false;
    try {
      const body = await readJson(req, 2048);
      const given = typeof body.code === 'string' ? body.code.slice(0, 200) : '';
      bon = crypto.timingSafeEqual(await scryptAsync(given, codeSalt), codeHash);
    } finally { loginsEnCours--; }
    if (!bon) {
      await new Promise(r => setTimeout(r, 600));
      throw new HttpError(401, 'Code incorrect');
    }
    fails.delete(ip);
    const secure = PROD || isHttps(req) ? '; Secure' : '';
    res.setHeader('Set-Cookie', `${COOKIE}=${makeToken()}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${SESSION_HOURS * 3600}${secure}`);
    return json(res, 200, { ok: true });
  }

  if (p === '/api/deconnexion' && req.method === 'POST') {
    const secure = PROD || isHttps(req) ? '; Secure' : '';
    res.setHeader('Set-Cookie', `${COOKIE}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0${secure}`);
    return json(res, 200, { ok: true });
  }

  if (p.startsWith('/api/')) {
    if (!isOperator(req)) throw new HttpError(401, 'Connexion opérateur requise');

    if (p === '/api/action' && req.method === 'POST') {
      const body = await readJson(req);
      if (applyAction(body)) commit();
      return json(res, 200, publicState());
    }
    if (p === '/api/deconnecter-tout' && req.method === 'POST') {
      state.sessionGen += 1; save();
      return json(res, 200, { ok: true });
    }
    if (p === '/api/journal.csv' && req.method === 'GET') {
      const d = new Date().toLocaleDateString('fr-CA', { timeZone: 'Europe/Paris' });
      res.writeHead(200, { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="temps-de-parole-${d}.csv"`, 'Cache-Control': 'no-store' });
      return res.end(csv());
    }
    throw new HttpError(404, 'Introuvable');
  }

  if (req.method !== 'GET' && req.method !== 'HEAD') throw new HttpError(405, 'Méthode refusée');
  return serveStatic(req, res, p);
}

const server = http.createServer((req, res) => {
  handle(req, res).catch(err => {
    const status = err.status || 500;
    if (status === 500) console.error(err);
    if (!res.headersSent) json(res, status, { erreur: status === 500 ? 'Erreur serveur' : err.message });
    else res.end();
  });
});
server.headersTimeout = 15000;
server.requestTimeout = 0; // SSE : connexions longues
server.listen(PORT, HOST, () => console.log(`Temps de parole prêt sur http://${HOST}:${PORT}`));

function shutdown() { try { save(); } catch {} for (const c of clients) c.res.end(); server.close(() => process.exit(0)); setTimeout(() => process.exit(0), 2000).unref(); }
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
