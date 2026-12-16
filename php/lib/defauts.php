<?php
// Composition du conseil municipal de Menton (39 sièges), élections de mars 2026,
// d'après la page officielle « Vos élus » (menton.fr/Vos-elus.html). Modifiable dans Réglages.
// Même contenu que lib/defaults.js (version Node).

declare(strict_types=1);

function etatParDefaut(): array {
    $groupes = [
        ['id' => 'g1', 'nom' => 'Masson pour Menton', 'tete' => 'Alexandra Masson', 'role' => 'majorite', 'sieges' => 29, 'couleur' => '#1F5FA8',
            'alloueS' => 900, 'ecouleMs' => 0, 'prochainOrateur' => '',
            'elus' => ['Alexandra Masson', 'Jean-Christophe Storaï', 'Catherine Alstadt', 'David Marchisio', 'Pascale Veran', 'Richard Miquelis', 'Virginie Simoncini', 'Nicolas Littardi', 'Sophie Eckenberg', 'Claude Calvin', 'Martine Elicrisio', 'Daniel Mineo', 'Gilles Perez', 'Thierry Venem', 'Ida Ferrari', 'Christophe Vignau', 'Eric Eche', 'Titien Legeay', 'Agnès Cardinali', 'Laurence Albertini', 'Isabelle Delerue', 'Audrey Trabella', 'Rose-Marie Balderas', 'Sabrina Baudet', 'Patrick Peret', 'Gabriel Tomatis', 'Dominique Nicolo', 'Jasmine Nicaud', 'Félicia Marcq']],
        ['id' => 'g2', 'nom' => 'Renouveau pour Menton', 'tete' => 'Louis Sarkozy', 'role' => 'opposition', 'sieges' => 4, 'couleur' => '#0E7C7B',
            'alloueS' => 900, 'ecouleMs' => 0, 'prochainOrateur' => '',
            'elus' => ['Louis Sarkozy', 'Kathleen Waeytens', 'Joanna Genovese', 'Benjamin Martelli']],
        ['id' => 'g3', 'nom' => 'Nouvel élan pour Menton', 'tete' => 'Cédric Monteiro', 'role' => 'opposition', 'sieges' => 3, 'couleur' => '#7C3AED',
            'alloueS' => 900, 'ecouleMs' => 0, 'prochainOrateur' => '',
            'elus' => ['Cédric Monteiro', 'Isabelle Fayat', 'Loïc Grenard']],
        ['id' => 'g4', 'nom' => 'Menton en action', 'tete' => 'Florent Champion', 'role' => 'opposition', 'sieges' => 3, 'couleur' => '#B45309',
            'alloueS' => 900, 'ecouleMs' => 0, 'prochainOrateur' => '',
            'elus' => ['Florent Champion', 'Ornella Petrosino', 'Julie Loncle']],
    ];
    return ['rev' => 0, 'sessionGen' => 1, 'seance' => ['titre' => 'Conseil municipal', 'debut' => null], 'groupes' => $groupes, 'actif' => null, 'journal' => []];
}
