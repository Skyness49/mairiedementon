'use strict';
// Écran public (projection, TV, tablettes des élus) : lecture seule.

const $ = s => document.querySelector(s);
const { el, fmt } = TP;
const tuiles = new Map();
let ordre = '';

function rendre(e) {
  $('#e-seance').textContent = e.seance.titre || 'Conseil municipal';
  const cle = e.groupes.map(g => g.id).join(',');
  if (cle !== ordre) {
    ordre = cle;
    tuiles.clear();
    $('#e-groupes').replaceChildren(...e.groupes.map(g => {
      const r = {};
      r.nom = el('div', { class: 't-nom' });
      r.temps = el('div', { class: 't-temps' });
      r.label = el('div', { class: 't-label' });
      r.barre = el('div', { class: 'jauge-remplie' });
      r.jauge = el('div', { class: 'jauge' }, r.barre);
      r.tuile = el('div', { class: 'tuile' }, el('div', { class: 't-tete' }, el('span', { class: 'pastille-couleur', 'aria-hidden': 'true' }), r.nom), r.temps, r.label, r.jauge);
      tuiles.set(g.id, r);
      return r.tuile;
    }));
  }
  for (const g of e.groupes) {
    const r = tuiles.get(g.id);
    r.tuile.style.setProperty('--g', g.couleur);
    r.tuile.classList.toggle('active', !!(e.actif && e.actif.groupeId === g.id));
    r.nom.textContent = g.nom;
  }
  const actif = e.actif && e.groupes.find(g => g.id === e.actif.groupeId);
  document.body.classList.toggle('en-parole', !!actif);
  $('#e-vedette').hidden = !actif;
  $('#e-attente').hidden = !!actif;
  $('#e-groupes').dataset.n = e.groupes.length;
  if (actif) {
    $('#e-vedette').style.setProperty('--g', actif.couleur);
    $('#v-nom').textContent = actif.nom;
    $('#v-role').textContent = actif.role === 'majorite' ? 'Majorité' : 'Opposition';
  }
  $('#e-attente-texte').textContent = e.seance.debut ? 'Parole suspendue' : 'En attente de l’ouverture de la séance';
  tic();
}

function calcul(g, e, t) {
  const u = TP.utilise(g, e, t);
  const alloue = g.alloueS * 1000;
  // Le chronomètre part toujours de 0 ; la limite éventuelle n'est qu'un repère.
  if (!alloue) return { texte: fmt(u), label: '', pct: 0, etat: '', limite: false };
  const reste = alloue - u;
  if (reste >= 0) return { texte: fmt(u), label: `limite ${fmt(alloue)}`, pct: Math.min(100, u / alloue * 100), etat: reste <= 60000 ? 'alerte' : '', limite: true };
  return { texte: fmt(u), label: `limite dépassée de ${fmt(-reste)}`, pct: 100, etat: 'depasse', limite: true };
}

function tic() {
  const e = TP.etat;
  if (!e) return;
  const t = TP.now();
  for (const g of e.groupes) {
    const r = tuiles.get(g.id);
    if (!r) continue;
    const c = calcul(g, e, t);
    if (r.temps.textContent !== c.texte) r.temps.textContent = c.texte;
    r.label.textContent = c.label;
    r.tuile.dataset.temps = c.etat;
    r.barre.style.setProperty('width', `${c.pct}%`);
    r.jauge.hidden = !c.limite;
  }
  const actif = e.actif && e.groupes.find(g => g.id === e.actif.groupeId);
  if (actif) {
    const c = calcul(actif, e, t);
    const v = $('#v-temps');
    if (v.textContent !== c.texte) v.textContent = c.texte;
    $('#v-label').textContent = c.label;
    $('#e-vedette').dataset.temps = c.etat;
    $('#v-barre').style.setProperty('width', `${c.pct}%`);
    $('#v-barre').parentElement.hidden = !c.limite;
  }
  $('#e-horloge').textContent = TP.horloge(t);
}

let derniere = 0;
function boucle(ts) { if (ts - derniere > 200) { derniere = ts; tic(); } requestAnimationFrame(boucle); }

TP.onStatut(s => {
  $('#e-statut').dataset.etat = s;
  $('#e-statut').hidden = s !== 'hors-ligne'; // n'apparaît qu'en cas de coupure
  $('#e-statut-texte').textContent = 'Reconnexion…';
});
TP.onEtat(rendre);
TP.connecter();
requestAnimationFrame(boucle);

$('#e-plein').addEventListener('click', () => {
  const d = document.documentElement;
  if (document.fullscreenElement || document.webkitFullscreenElement) (document.exitFullscreen || document.webkitExitFullscreen).call(document);
  else (d.requestFullscreen || d.webkitRequestFullscreen)?.call(d);
  TP.garderEveille();
});
if (!(document.documentElement.requestFullscreen || document.documentElement.webkitRequestFullscreen)) $('#e-plein').hidden = true;
