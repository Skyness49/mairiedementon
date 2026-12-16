'use strict';
// Composition du conseil municipal de Menton (39 sièges) issue des élections de mars 2026,
// d'après la page officielle « Vos élus » de la Ville (menton.fr/Vos-elus.html).
// Tout est modifiable ensuite dans Réglages.

const PALETTE = ['#1F5FA8', '#0E7C7B', '#7C3AED', '#B45309', '#BE123C', '#4D7C0F', '#475569', '#A16207'];

const GROUPES = [
  {
    nom: 'Masson pour Menton', tete: 'Alexandra Masson', role: 'majorite', sieges: 29, couleur: PALETTE[0],
    elus: ['Alexandra Masson', 'Jean-Christophe Storaï', 'Catherine Alstadt', 'David Marchisio', 'Pascale Veran',
      'Richard Miquelis', 'Virginie Simoncini', 'Nicolas Littardi', 'Sophie Eckenberg', 'Claude Calvin',
      'Martine Elicrisio', 'Daniel Mineo', 'Gilles Perez', 'Thierry Venem', 'Ida Ferrari', 'Christophe Vignau',
      'Eric Eche', 'Titien Legeay', 'Agnès Cardinali', 'Laurence Albertini', 'Isabelle Delerue', 'Audrey Trabella',
      'Rose-Marie Balderas', 'Sabrina Baudet', 'Patrick Peret', 'Gabriel Tomatis', 'Dominique Nicolo',
      'Jasmine Nicaud', 'Félicia Marcq'],
  },
  {
    nom: 'Renouveau pour Menton', tete: 'Louis Sarkozy', role: 'opposition', sieges: 4, couleur: PALETTE[1],
    elus: ['Louis Sarkozy', 'Kathleen Waeytens', 'Joanna Genovese', 'Benjamin Martelli'],
  },
  {
    nom: 'Nouvel élan pour Menton', tete: 'Cédric Monteiro', role: 'opposition', sieges: 3, couleur: PALETTE[2],
    elus: ['Cédric Monteiro', 'Isabelle Fayat', 'Loïc Grenard'],
  },
  {
    nom: 'Menton en action', tete: 'Florent Champion', role: 'opposition', sieges: 3, couleur: PALETTE[3],
    elus: ['Florent Champion', 'Ornella Petrosino', 'Julie Loncle'],
  },
];

function defaultState() {
  return {
    version: 2,
    rev: 0,
    sessionGen: 1,
    seance: { titre: 'Conseil municipal', debut: null },
    groupes: GROUPES.map(({ elus, tete, ...g }, i) => ({ id: `g${i + 1}`, ...g, alloueS: 0, ecouleMs: 0 })),
    actif: null,
    journal: [],
  };
}

module.exports = { defaultState, PALETTE };
