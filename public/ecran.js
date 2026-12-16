'use strict';
// Écran public (projection, TV, tablettes des élus) : lecture seule.

const $ = s => document.querySelector(s);
const { el, fmt } = TP;
const lignes = new Map(); // id du groupe -> éléments de sa ligne
let ordre = '';

function dateSeance(e) {
  const d = new Date(e.seance.debut || TP.now());
  const jour = d.toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Europe/Paris' });
  return `Séance du ${jour}`;
}

function construireLignes(e) {
  lignes.clear();
  $('#lignes').replaceChildren(...e.groupes.map(g => {
    const r = {};
    r.pastille = el('span', { class: 'pastille', 'aria-hidden': 'true' });
    r.nom = el('span');
    r.sieges = el('span', { class: 'sieges' });
    r.temps = el('td');
    r.ligne = el('tr', {}, el('th', { scope: 'row' }, r.pastille, r.nom, r.sieges), r.temps);
    lignes.set(g.id, r);
    return r.ligne;
  }));
}

function rendre(e) {
  $('#titre').textContent = e.seance.titre || 'Conseil municipal';
  $('#date').textContent = dateSeance(e);
  const cle = e.groupes.map(g => g.id).join(',');
  if (cle !== ordre) { ordre = cle; construireLignes(e); }

  for (const g of e.groupes) {
    const r = lignes.get(g.id);
    r.pastille.style.setProperty('--g', g.couleur);
    r.nom.textContent = g.nom;
    r.sieges.textContent = `${g.role === 'majorite' ? 'Majorité' : 'Opposition'}, ${g.sieges} élu${g.sieges > 1 ? 's' : ''}`;
    r.ligne.classList.toggle('active', !!(e.actif && e.actif.groupeId === g.id));
  }

  const actif = e.actif && e.groupes.find(g => g.id === e.actif.groupeId);
  $('#actif').hidden = !actif;
  $('#repos').hidden = !!actif;
  if (actif) {
    $('#actif-nom').textContent = actif.nom;
  } else if (!e.seance.debut) {
    $('#repos-titre').textContent = 'La séance n’a pas encore commencé';
    $('#repos-detail').textContent = '';
  } else {
    $('#repos-titre').textContent = 'Aucun groupe n’a la parole';
    const der = e.journal[e.journal.length - 1];
    $('#repos-detail').textContent = der ? `Dernière intervention : ${der.groupe}, ${fmt(der.dureeMs)}` : '';
  }
  tic();
}

function tic() {
  const e = TP.etat;
  if (!e) return;
  const t = TP.now();
  let total = 0;
  for (const g of e.groupes) {
    const r = lignes.get(g.id);
    if (!r) continue;
    const u = TP.utilise(g, e, t);
    total += u;
    const texte = fmt(u);
    if (r.temps.textContent !== texte) r.temps.textContent = texte;
    r.ligne.classList.toggle('depasse', !!g.alloueS && u > g.alloueS * 1000);
  }
  $('#total').textContent = fmt(total);

  const actif = e.actif && e.groupes.find(g => g.id === e.actif.groupeId);
  if (actif) {
    const u = TP.utilise(actif, e, t);
    const texte = fmt(u);
    const temps = $('#actif-temps');
    if (temps.textContent !== texte) { temps.textContent = texte; temps.classList.toggle('long', texte.length > 5); }
    const limite = actif.alloueS * 1000;
    $('#limite').hidden = !limite;
    $('#actif').classList.toggle('depasse', !!limite && u > limite);
    if (limite) {
      $('#limite-rempli').style.setProperty('width', `${Math.min(100, u / limite * 100)}%`);
      $('#limite-texte').textContent = u > limite ? `Limite de ${fmt(limite)} dépassée de ${fmt(u - limite)}` : `Limite : ${fmt(limite)}`;
    }
  }
  $('#horloge').textContent = TP.horloge(t);
}

let derniere = 0;
function boucle(ts) { if (ts - derniere > 200) { derniere = ts; tic(); } requestAnimationFrame(boucle); }

TP.onStatut(s => { $('#coupure').hidden = s !== 'hors-ligne'; });
TP.onEtat(rendre);
TP.connecter();
requestAnimationFrame(boucle);

// Plein écran (projecteur, TV) : le bouton disparaît une fois en plein écran.
const racine = document.documentElement;
const pleinPossible = !!(racine.requestFullscreen || racine.webkitRequestFullscreen);
const enPlein = () => !!(document.fullscreenElement || document.webkitFullscreenElement);
function majBouton() { $('#plein-ecran').hidden = !pleinPossible || enPlein(); }
$('#plein-ecran').addEventListener('click', () => {
  (racine.requestFullscreen || racine.webkitRequestFullscreen).call(racine);
  TP.garderEveille();
});
document.addEventListener('fullscreenchange', majBouton);
document.addEventListener('webkitfullscreenchange', majBouton);
majBouton();

// En projection, le pointeur de la souris disparaît après 3 secondes d'immobilité.
let minuterie;
addEventListener('pointermove', () => {
  document.body.classList.remove('curseur-cache');
  clearTimeout(minuterie);
  minuterie = setTimeout(() => document.body.classList.add('curseur-cache'), 3000);
}, { passive: true });
