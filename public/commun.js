'use strict';
// Code partagé : synchro avec le serveur, horloge commune, formatage, écran toujours allumé.

const TP = (() => {
  let offset = 0;          // heure serveur - heure locale (ms)
  let etat = null;
  let source = null;
  let lastMsg = 0;
  const listeners = new Set();
  const statusListeners = new Set();
  let statut = 'connexion';

  const now = () => Date.now() + offset;

  function setStatut(s) {
    if (s === statut) return;
    statut = s;
    statusListeners.forEach(f => f(s));
  }

  function recevoir(e, t0) {
    if (etat && e.rev < etat.rev) return;
    const local = t0 ? (t0 + Date.now()) / 2 : Date.now();
    offset = e.now - local;
    etat = e;
    lastMsg = Date.now();
    listeners.forEach(f => f(etat));
  }

  function connecter() {
    if (source) source.close();
    source = new EventSource('/api/flux');
    let attente = null;
    const vivant = () => { clearTimeout(attente); attente = null; setStatut('ok'); };
    source.addEventListener('etat', ev => { recevoir(JSON.parse(ev.data)); vivant(); });
    source.addEventListener('ping', ev => { const n = Number(ev.data); if (n) offset = n - Date.now(); lastMsg = Date.now(); vivant(); });
    // Le serveur peut fermer le flux périodiquement (version PHP) : le navigateur se reconnecte seul,
    // on n'affiche « hors ligne » que si la reconnexion n'aboutit pas en quelques secondes.
    source.onerror = () => { if (!attente) attente = setTimeout(() => { attente = null; setStatut('hors-ligne'); }, 4000); };
  }

  // Surveille la connexion : sans nouvelles depuis 40 s, on relance.
  setInterval(() => {
    if (lastMsg && Date.now() - lastMsg > 40000) { setStatut('hors-ligne'); connecter(); lastMsg = Date.now(); }
  }, 5000);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') { if (Date.now() - lastMsg > 20000) connecter(); garderEveille(); }
  });
  addEventListener('online', connecter);

  // Écran toujours allumé pendant la séance
  let wakeLock = null;
  async function garderEveille() {
    try {
      if ('wakeLock' in navigator && document.visibilityState === 'visible' && !wakeLock) {
        wakeLock = await navigator.wakeLock.request('screen');
        wakeLock.addEventListener('release', () => { wakeLock = null; });
      }
    } catch { /* refusé : sans gravité */ }
  }
  ['pointerdown', 'keydown'].forEach(t => addEventListener(t, garderEveille, { passive: true }));

  async function action(a) {
    const t0 = Date.now();
    const r = await fetch('/api/action', {
      method: 'POST', credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(a),
    });
    const data = await r.json().catch(() => ({}));
    if (!r.ok) { const err = new Error(data.erreur || `Erreur ${r.status}`); err.status = r.status; throw err; }
    recevoir(data, t0);
    return data;
  }

  // Temps utilisé (ms) d'un groupe à l'instant t
  function utilise(g, e = etat, t = now()) {
    return g.ecouleMs + (e.actif && e.actif.groupeId === g.id ? Math.max(0, t - e.actif.depuis) : 0);
  }

  function fmt(ms, signe = false) {
    const neg = ms < 0;
    let s = Math.floor(Math.abs(ms) / 1000);
    const h = Math.floor(s / 3600); s -= h * 3600;
    const m = Math.floor(s / 60); s -= m * 60;
    const core = h ? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}` : `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
    return (neg ? '−' : signe ? '+' : '') + core;
  }

  // Création d'éléments sans innerHTML (aucune donnée injectée comme HTML)
  function el(tag, attrs = {}, ...enfants) {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (v == null || v === false) continue;
      if (k === 'class') n.className = v;
      else if (k === 'text') n.textContent = v;
      else if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
      else if (k === 'style') for (const [p, val] of Object.entries(v)) n.style.setProperty(p, val);
      else n.setAttribute(k, v === true ? '' : v);
    }
    for (const c of enfants.flat()) if (c != null && c !== false) n.append(c.nodeType ? c : document.createTextNode(c));
    return n;
  }

  // Petits signaux sonores (activés par un geste de l'utilisateur)
  let audio = null;
  // iPad : le son n'est autorisé qu'après un geste, on prépare le contexte au premier toucher.
  addEventListener('pointerdown', () => {
    try { audio ||= new (window.AudioContext || window.webkitAudioContext)(); if (audio.state === 'suspended') audio.resume(); } catch {}
  }, { once: true, passive: true });
  function bip(freq = 880, dur = 0.18, fois = 1) {
    try {
      audio ||= new (window.AudioContext || window.webkitAudioContext)();
      if (audio.state === 'suspended') audio.resume();
      for (let i = 0; i < fois; i++) {
        const o = audio.createOscillator(), g = audio.createGain();
        const t = audio.currentTime + i * (dur + 0.12);
        o.frequency.value = freq; o.type = 'sine';
        g.gain.setValueAtTime(0.0001, t);
        g.gain.exponentialRampToValueAtTime(0.25, t + 0.02);
        g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
        o.connect(g).connect(audio.destination);
        o.start(t); o.stop(t + dur + 0.02);
      }
    } catch { /* pas de son disponible */ }
  }

  // Détecte les franchissements de seuil (1 minute restante, temps écoulé) pour le groupe actif
  function alertes(cb) {
    let dernier = { id: null, reste: null };
    return () => {
      if (!etat || !etat.actif) { dernier = { id: null, reste: null }; return; }
      const g = etat.groupes.find(x => x.id === etat.actif.groupeId);
      if (!g || !g.alloueS) return;
      const reste = g.alloueS * 1000 - utilise(g);
      if (dernier.id === g.id && dernier.reste !== null) {
        if (dernier.reste > 60000 && reste <= 60000 && reste > 0) cb('minute', g);
        if (dernier.reste > 0 && reste <= 0) cb('fin', g);
      }
      dernier = { id: g.id, reste };
    };
  }

  function horloge(n) {
    return new Date(n).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Paris' });
  }

  return {
    connecter, action, utilise, fmt, el, bip, alertes, horloge, now, garderEveille,
    get etat() { return etat; },
    get statut() { return statut; },
    onEtat(f) { listeners.add(f); if (etat) f(etat); },
    onStatut(f) { statusListeners.add(f); f(statut); },
  };
})();
