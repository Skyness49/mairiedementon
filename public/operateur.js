'use strict';
// Écran opérateur (tablette) : donner la parole, suspendre, corriger, régler.

const $ = s => document.querySelector(s);
const { el, fmt } = TP;
const PALETTE = ['#1F5FA8', '#0E7C7B', '#7C3AED', '#B45309', '#BE123C', '#4D7C0F', '#475569', '#A16207'];
const NOMS_COULEURS = ['Bleu Menton', 'Sarcelle', 'Violet', 'Ambre', 'Framboise', 'Olive', 'Ardoise', 'Or'];

let son = localStorage.getItem('tp-son') !== 'non';
let groupeCourant = null; // groupe ciblé par la feuille d'actions / d'orateur
const cartes = new Map();  // id -> références DOM

// ─── Connexion ───────────────────────────────────────────────────────────────
async function demarrer() {
  let ok = false;
  try { ok = (await (await fetch('/api/session', { credentials: 'same-origin' })).json()).operateur; } catch {}
  if (ok) ouvrirApp(); else ouvrirConnexion();
}

function ouvrirConnexion() {
  $('#app').hidden = true;
  $('#connexion').hidden = false;
  setTimeout(() => $('#code').focus(), 50);
}

$('#form-connexion').addEventListener('submit', async e => {
  e.preventDefault();
  const err = $('#connexion-erreur');
  const btn = e.submitter || $('#form-connexion button[type=submit]');
  btn.disabled = true; err.hidden = true;
  try {
    const r = await fetch('/api/connexion', {
      method: 'POST', credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: $('#code').value }),
    });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(d.erreur || 'Connexion impossible');
    $('#code').value = '';
    ouvrirApp();
  } catch (x) {
    err.textContent = x.message; err.hidden = false;
    $('#code').select();
  } finally { btn.disabled = false; }
});

let appOuverte = false;
function ouvrirApp() {
  $('#connexion').hidden = true;
  $('#app').hidden = false;
  if (appOuverte) return;
  appOuverte = true;
  TP.onStatut(afficherStatut);
  TP.onEtat(rendre);
  TP.connecter();
  requestAnimationFrame(boucle);
}

// Toute action passe par ici : erreurs affichées, session expirée gérée.
async function agir(a) {
  try { return await TP.action(a); }
  catch (x) {
    if (x.status === 401) { toast('Session expirée : reconnectez-vous.'); ouvrirConnexion(); }
    else toast(x.message || 'Action impossible (réseau ?)');
    throw x;
  }
}

// ─── Rendu ───────────────────────────────────────────────────────────────────
const ICON_PLAY = () => svg('<path d="M4 2.6v10.8a1 1 0 0 0 1.5.86l9-5.4a1 1 0 0 0 0-1.72l-9-5.4A1 1 0 0 0 4 2.6z"/>');
const ICON_PAUSE = () => svg('<rect x="3" y="2" width="3.6" height="12" rx="1.2"/><rect x="9.4" y="2" width="3.6" height="12" rx="1.2"/>');
function svg(inner) {
  const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  s.setAttribute('viewBox', '0 0 16 16'); s.setAttribute('aria-hidden', 'true');
  // contenu statique défini ci-dessus, jamais de données utilisateur
  s.innerHTML = inner;
  return s;
}

function construireCarte(g, index) {
  const r = {};
  r.nom = el('h2', { class: 'carte-nom' });
  r.meta = el('div', { class: 'carte-meta' });
  r.badge = el('span', { class: 'badge-direct', text: 'En parole' });
  r.menu = el('button', { class: 'btn-rond petit', type: 'button', 'aria-label': 'Actions du groupe', onclick: () => ouvrirActionsGroupe(g.id) },
    svg('<circle cx="3" cy="8" r="1.4"/><circle cx="8" cy="8" r="1.4"/><circle cx="13" cy="8" r="1.4"/>'));
  r.temps = el('div', { class: 'carte-temps', 'aria-live': 'off' });
  r.tempsLabel = el('div', { class: 'carte-temps-label' });
  r.barre = el('div', { class: 'jauge-remplie' });
  r.jauge = el('div', { class: 'jauge', role: 'progressbar', 'aria-valuemin': '0', 'aria-valuemax': '100' }, r.barre);
  r.detail = el('div', { class: 'carte-detail' });
  r.orateurNom = el('span', { class: 'orateur-nom' });
  r.orateur = el('button', { class: 'orateur', type: 'button', onclick: () => ouvrirOrateur(g.id) },
    el('span', { class: 'orateur-label', text: 'Orateur' }), r.orateurNom, el('span', { class: 'chevron', 'aria-hidden': 'true', text: '›' }));
  r.btnLabel = el('span');
  r.btnIcone = el('span', { class: 'btn-icone' });
  r.bouton = el('button', { class: 'btn btn-large btn-parole', type: 'button', onclick: () => basculer(g.id) }, r.btnIcone, r.btnLabel);
  r.raccourci = el('kbd', { class: 'raccourci', 'aria-hidden': 'true' });
  r.carte = el('article', { class: 'carte', 'aria-label': g.nom },
    el('div', { class: 'carte-tete' }, el('span', { class: 'pastille-couleur', 'aria-hidden': 'true' }), r.meta, r.badge, r.menu),
    r.nom,
    el('div', { class: 'carte-chrono' }, r.temps, r.tempsLabel),
    r.jauge, r.detail, r.orateur, r.bouton, r.raccourci);
  return r;
}

let ordre = '';
function rendre(e) {
  $('#titre-seance').textContent = e.seance.titre || 'Conseil municipal';
  const cle = e.groupes.map(g => g.id).join(',');
  if (cle !== ordre) {
    ordre = cle;
    cartes.clear();
    const grille = $('#grille');
    grille.replaceChildren();
    grille.dataset.n = e.groupes.length;
    e.groupes.forEach((g, i) => { const r = construireCarte(g, i); cartes.set(g.id, r); grille.append(r.carte); });
  }
  e.groupes.forEach((g, i) => {
    const r = cartes.get(g.id);
    const actif = e.actif && e.actif.groupeId === g.id;
    r.carte.style.setProperty('--g', g.couleur);
    r.carte.setAttribute('aria-label', g.nom);
    r.carte.classList.toggle('active', !!actif);
    r.nom.textContent = g.nom;
    r.meta.textContent = `${g.role === 'majorite' ? 'Majorité' : 'Opposition'} · ${g.sieges} élu${g.sieges > 1 ? 's' : ''}`;
    const orateur = actif ? e.actif.orateur : g.prochainOrateur;
    r.orateurNom.textContent = orateur || 'Non précisé';
    r.orateurNom.classList.toggle('vide', !orateur);
    r.orateur.setAttribute('aria-label', `Orateur : ${orateur || 'non précisé'}. Changer`);
    r.btnIcone.replaceChildren(actif ? ICON_PAUSE() : ICON_PLAY());
    r.btnLabel.textContent = actif ? 'Suspendre' : (e.actif ? 'Passer la parole' : 'Donner la parole');
    r.raccourci.textContent = i < 9 ? String(i + 1) : '';
  });
  $('#btn-suspendre').disabled = !e.actif;
  tic();
}

function tic() {
  const e = TP.etat;
  if (!e) return;
  const t = TP.now();
  for (const g of e.groupes) {
    const r = cartes.get(g.id);
    if (!r) continue;
    const u = TP.utilise(g, e, t);
    const alloue = g.alloueS * 1000;
    let texte, label, pct, etatT = '';
    if (alloue) {
      const reste = alloue - u;
      if (reste >= 0) { texte = fmt(reste + 999); label = 'restant'; if (reste <= 60000) etatT = 'alerte'; }
      else { texte = fmt(-reste, true); label = 'dépassement'; etatT = 'depasse'; }
      pct = Math.min(100, (u / alloue) * 100);
      r.detail.textContent = `${fmt(u)} utilisé sur ${fmt(alloue)}`;
    } else {
      texte = fmt(u); label = 'utilisé'; pct = 0;
      r.detail.textContent = 'Sans limite';
    }
    if (r.temps.textContent !== texte) r.temps.textContent = texte;
    r.tempsLabel.textContent = label;
    r.carte.dataset.temps = etatT;
    r.barre.style.setProperty('width', `${pct}%`);
    r.jauge.setAttribute('aria-valuenow', String(Math.round(pct)));
    r.jauge.hidden = !alloue;
  }
  // Résumé
  const total = e.groupes.reduce((s, g) => s + TP.utilise(g, e, t), 0);
  const n = e.journal.length + (e.actif ? 1 : 0);
  $('#resume').textContent = e.seance.debut
    ? `Séance ouverte à ${TP.horloge(e.seance.debut)} · ${fmt(total)} de parole · ${n} intervention${n > 1 ? 's' : ''}`
    : 'Séance pas encore commencée';
  $('#horloge').textContent = TP.horloge(t);
  verifierAlertes();
}

const verifierAlertes = TP.alertes((type, g) => {
  if (type === 'minute') { toast(`${g.nom} : plus qu’une minute`); if (son) TP.bip(880, 0.15, 1); }
  else { toast(`${g.nom} : temps de parole écoulé`); if (son) TP.bip(660, 0.3, 3); }
});

let derniere = 0;
function boucle(ts) {
  if (ts - derniere > 200) { derniere = ts; tic(); }
  requestAnimationFrame(boucle);
}

function afficherStatut(s) {
  const p = $('#statut');
  p.dataset.etat = s;
  $('#statut-texte').textContent = s === 'ok' ? 'Synchronisé' : s === 'hors-ligne' ? 'Hors ligne · reconnexion…' : 'Connexion…';
}

// ─── Actions ─────────────────────────────────────────────────────────────────
let enCours = false;
async function basculer(id) {
  if (enCours) return;
  enCours = true;
  const e = TP.etat;
  try {
    if (e.actif && e.actif.groupeId === id) await agir({ type: 'suspendre', groupeId: id });
    else {
      const g = e.groupes.find(x => x.id === id);
      await agir({ type: 'donner', groupeId: id, orateur: g.prochainOrateur || '' });
    }
  } catch {} finally { enCours = false; }
}

$('#btn-suspendre').addEventListener('click', () => agir({ type: 'suspendre' }).catch(() => {}));

// Raccourcis clavier (clavier externe) : 1–8 donne/reprend la parole, Espace suspend.
addEventListener('keydown', ev => {
  if ($('#app').hidden || document.querySelector('dialog[open]') || ev.target.closest('input, textarea, select')) return;
  if (ev.metaKey || ev.ctrlKey || ev.altKey) return;
  const e = TP.etat;
  if (!e) return;
  if (/^[1-9]$/.test(ev.key)) { const g = e.groupes[Number(ev.key) - 1]; if (g) { ev.preventDefault(); basculer(g.id); } }
  else if (ev.key === ' ' && e.actif) { ev.preventDefault(); agir({ type: 'suspendre' }).catch(() => {}); }
});

// ─── Feuilles ────────────────────────────────────────────────────────────────
function ouvrir(d) { d.showModal(); }
document.querySelectorAll('dialog').forEach(d => {
  d.addEventListener('click', ev => { if (ev.target === d && !d.classList.contains('alerte')) d.close(); }); // toucher hors de la feuille
  d.querySelectorAll('[data-fermer]').forEach(b => b.addEventListener('click', () => d.close()));
});

$('#btn-menu').addEventListener('click', () => { $('#etat-son').textContent = son ? 'Activé' : 'Désactivé'; ouvrir($('#dlg-menu')); });
$('#btn-journal').addEventListener('click', ouvrirJournal);

$('#dlg-menu').addEventListener('click', async ev => {
  const b = ev.target.closest('[data-menu]');
  if (!b) { if (ev.target.closest('a')) $('#dlg-menu').close(); return; }
  const m = b.dataset.menu;
  $('#dlg-menu').close();
  if (m === 'journal') ouvrirJournal();
  else if (m === 'reglages') ouvrirReglages();
  else if (m === 'son') { son = !son; localStorage.setItem('tp-son', son ? 'oui' : 'non'); if (son) TP.bip(880, 0.12); toast(son ? 'Signal sonore activé' : 'Signal sonore désactivé'); }
  else if (m === 'nouvelle') {
    const titre = await confirmer({ titre: 'Nouvelle séance ?', texte: 'Les chronomètres reviennent à zéro. La séance actuelle et son journal sont archivés sur le serveur.', ok: 'Commencer', saisie: TP.etat.seance.titre });
    if (titre !== false) agir({ type: 'nouvelleSeance', titre }).then(() => toast('Nouvelle séance prête')).catch(() => {});
  } else if (m === 'deconnexion') {
    await fetch('/api/deconnexion', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: '{}' }).catch(() => {});
    location.reload();
  } else if (m === 'deconnecter-tout') {
    if (await confirmer({ titre: 'Déconnecter tous les appareils ?', texte: 'Chaque tablette opérateur, celle-ci comprise, devra ressaisir le code. Les écrans publics continuent de fonctionner.', ok: 'Déconnecter' }) === false) return;
    const r = await fetch('/api/deconnecter-tout', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: '{}' }).catch(() => null);
    if (r && r.ok) location.reload(); else toast('Impossible pour le moment');
  }
});

// Actions d'un groupe
function ouvrirActionsGroupe(id) {
  groupeCourant = id;
  const g = TP.etat.groupes.find(x => x.id === id);
  $('#dlg-groupe-titre').textContent = g.nom;
  ouvrir($('#dlg-groupe'));
}
$('#dlg-groupe').addEventListener('click', async ev => {
  const d = ev.target.closest('[data-delta]');
  if (d) { agir({ type: 'corriger', groupeId: groupeCourant, deltaMs: Number(d.dataset.delta) }).catch(() => {}); return; }
  const b = ev.target.closest('[data-g]');
  if (!b) return;
  $('#dlg-groupe').close();
  if (b.dataset.g === 'orateur') ouvrirOrateur(groupeCourant);
  else if (b.dataset.g === 'zero') {
    const g = TP.etat.groupes.find(x => x.id === groupeCourant);
    if (await confirmer({ titre: `Remettre « ${g.nom} » à zéro ?`, texte: 'Le temps utilisé par ce groupe sera effacé. Le journal est conservé.', ok: 'Remettre à zéro' }) !== false)
      agir({ type: 'zeroGroupe', groupeId: g.id }).catch(() => {});
  }
});

// Choix de l'orateur
function ouvrirOrateur(id) {
  groupeCourant = id;
  const e = TP.etat;
  const g = e.groupes.find(x => x.id === id);
  const actuel = e.actif && e.actif.groupeId === id ? e.actif.orateur : g.prochainOrateur;
  $('#orateur-groupe').textContent = g.nom;
  const liste = $('#liste-orateurs');
  const choix = (nom, libelle) => el('button', {
    class: 'choix' + (nom === actuel ? ' choisi' : ''), type: 'button', role: 'option', 'aria-selected': String(nom === actuel),
    onclick: () => { $('#dlg-orateur').close(); agir({ type: 'orateur', groupeId: id, orateur: nom }).catch(() => {}); },
  }, libelle || nom, nom === actuel ? el('span', { class: 'coche', 'aria-hidden': 'true', text: '✓' }) : null);
  liste.replaceChildren(choix('', 'Non précisé'), ...g.elus.map(n => choix(n)));
  liste.style.setProperty('--g', g.couleur);
  ouvrir($('#dlg-orateur'));
}

// Journal
function ouvrirJournal() {
  const e = TP.etat;
  const t = TP.now();
  $('#journal-totaux').replaceChildren(...e.groupes.map(g => {
    const u = TP.utilise(g, e, t);
    return el('div', { class: 'total', style: { '--g': g.couleur } },
      el('span', { class: 'total-nom', text: g.nom }),
      el('span', { class: 'total-temps', text: fmt(u) + (g.alloueS ? ` / ${fmt(g.alloueS * 1000)}` : '') }));
  }));
  const lignes = [...e.journal].reverse().map(j => {
    const g = e.groupes.find(x => x.id === j.groupeId);
    return el('div', { class: 'ligne', style: { '--g': g ? g.couleur : '#888' } },
      el('span', { class: 'ligne-heure', text: TP.horloge(j.debut) }),
      el('span', { class: 'ligne-qui' }, el('strong', { text: j.groupe }), j.orateur ? el('span', { class: 'secondaire', text: j.orateur }) : null),
      el('span', { class: 'ligne-duree', text: fmt(j.dureeMs) }));
  });
  $('#journal-liste').replaceChildren(...(lignes.length ? lignes : [el('p', { class: 'vide-etat', text: 'Aucune intervention pour l’instant. Donnez la parole à un groupe pour commencer.' })]));
  ouvrir($('#dlg-journal'));
}

// Réglages
function ligneGroupe(g) {
  const minutes = el('input', { type: 'number', min: '0', max: '600', step: '1', inputmode: 'numeric', value: String(Math.round(g.alloueS / 60)), 'aria-label': 'Temps alloué en minutes', class: 'r-minutes' });
  const pas = d => () => { minutes.value = String(Math.max(0, Math.min(600, (Number(minutes.value) || 0) + d))); };
  let couleur = g.couleur;
  const pastilles = el('div', { class: 'r-couleurs', role: 'radiogroup', 'aria-label': 'Couleur' },
    PALETTE.map((c, i) => {
      const b = el('button', { type: 'button', class: 'r-couleur', role: 'radio', 'aria-checked': String(c === couleur), 'aria-label': NOMS_COULEURS[i], style: { '--c': c } });
      b.addEventListener('click', () => { couleur = c; pastilles.querySelectorAll('.r-couleur').forEach(x => x.setAttribute('aria-checked', String(x === b))); });
      return b;
    }));
  const bloc = el('fieldset', { class: 'r-groupe' },
    el('div', { class: 'r-ligne' },
      el('label', { class: 'champ grand' }, el('span', { class: 'champ-label', text: 'Nom du groupe' }), el('input', { class: 'r-nom', type: 'text', maxlength: '60', required: true, value: g.nom })),
      el('label', { class: 'champ' }, el('span', { class: 'champ-label', text: 'Rôle' }),
        el('select', { class: 'r-role' }, el('option', { value: 'majorite', text: 'Majorité', selected: g.role === 'majorite' }), el('option', { value: 'opposition', text: 'Opposition', selected: g.role !== 'majorite' })))),
    el('div', { class: 'r-ligne' },
      el('div', { class: 'champ' }, el('span', { class: 'champ-label', text: 'Temps alloué (minutes)' }),
        el('div', { class: 'stepper' },
          el('button', { type: 'button', class: 'btn', 'aria-label': 'Une minute de moins', onclick: pas(-1), text: '−' }), minutes,
          el('button', { type: 'button', class: 'btn', 'aria-label': 'Une minute de plus', onclick: pas(1), text: '+' }))),
      el('label', { class: 'champ' }, el('span', { class: 'champ-label', text: 'Élus' }), el('input', { class: 'r-sieges', type: 'number', min: '0', max: '99', inputmode: 'numeric', value: String(g.sieges) })),
      el('label', { class: 'champ grand' }, el('span', { class: 'champ-label', text: 'Tête de liste' }), el('input', { class: 'r-tete', type: 'text', maxlength: '80', value: g.tete || '' }))),
    el('div', { class: 'champ' }, el('span', { class: 'champ-label', text: 'Couleur' }), pastilles),
    el('label', { class: 'champ' }, el('span', { class: 'champ-label', text: 'Élus du groupe (un par ligne)' }),
      (() => { const t = el('textarea', { class: 'r-elus', rows: '4' }); t.value = (g.elus || []).join('\n'); return t; })()),
    el('button', { type: 'button', class: 'btn-texte danger', text: 'Supprimer ce groupe', onclick: () => { if ($('#r-groupes').children.length > 1) bloc.remove(); else toast('Il faut au moins un groupe'); } }));
  bloc.lire = () => ({
    id: g.id, nom: bloc.querySelector('.r-nom').value, role: bloc.querySelector('.r-role').value,
    alloueS: Math.round((Number(minutes.value) || 0) * 60), sieges: Number(bloc.querySelector('.r-sieges').value) || 0,
    tete: bloc.querySelector('.r-tete').value, couleur,
    elus: bloc.querySelector('.r-elus').value.split('\n').map(s => s.trim()).filter(Boolean),
  });
  return bloc;
}

function ouvrirReglages() {
  const e = TP.etat;
  $('#r-titre').value = e.seance.titre || '';
  $('#r-groupes').replaceChildren(...e.groupes.map(ligneGroupe));
  $('#r-erreur').hidden = true;
  ouvrir($('#dlg-reglages'));
}
$('#r-ajouter').addEventListener('click', () => {
  const n = $('#r-groupes').children.length;
  if (n >= 8) return toast('8 groupes au maximum');
  const b = ligneGroupe({ nom: '', role: 'opposition', alloueS: 600, sieges: 0, couleur: PALETTE[n % PALETTE.length], elus: [] });
  $('#r-groupes').append(b);
  b.querySelector('.r-nom').focus();
});
$('#form-reglages').addEventListener('submit', async ev => {
  ev.preventDefault();
  const groupes = [...$('#r-groupes').children].map(b => b.lire());
  try {
    await TP.action({ type: 'reglages', titre: $('#r-titre').value, groupes });
    $('#dlg-reglages').close();
    toast('Réglages enregistrés sur tous les appareils');
  } catch (x) {
    if (x.status === 401) { $('#dlg-reglages').close(); ouvrirConnexion(); return; }
    $('#r-erreur').textContent = x.message; $('#r-erreur').hidden = false;
  }
});

// Confirmation (renvoie false si annulé, sinon le texte saisi ou '')
function confirmer({ titre, texte, ok, saisie }) {
  const d = $('#dlg-confirmer');
  $('#c-titre').textContent = titre;
  $('#c-texte').textContent = texte;
  $('#c-ok').textContent = ok;
  $('#c-champ').hidden = saisie === undefined;
  $('#c-saisie').value = saisie || '';
  return new Promise(resolve => {
    const fin = v => { d.close(); $('#c-ok').onclick = $('#c-annuler').onclick = null; resolve(v); };
    $('#c-ok').onclick = () => fin(saisie === undefined ? '' : $('#c-saisie').value);
    $('#c-annuler').onclick = () => fin(false);
    d.oncancel = ev => { ev.preventDefault(); fin(false); };
    d.showModal();
    $('#c-annuler').focus();
  });
}

let toastTimer;
function toast(msg) {
  const t = $('#toast');
  t.textContent = msg; t.hidden = false;
  t.classList.remove('sortie');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.classList.add('sortie'); setTimeout(() => { t.hidden = true; }, 250); }, 2800);
}

demarrer();
