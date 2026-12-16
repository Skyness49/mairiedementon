# Temps de parole — Conseil municipal de Menton

Appli web pour tablettes (iPad en priorité) qui chronomètre le temps de parole de chaque groupe du conseil municipal.
Tous les appareils restent synchronisés en temps réel : plusieurs tablettes opérateur, un écran de projection, les tablettes des élus.

## Pages

| Adresse | Pour qui | Accès |
|---|---|---|
| `/` | Opérateur (président de séance, secrétariat) : donner, passer ou suspendre la parole, choisir l'orateur, corriger, régler | Code opérateur |
| `/ecran` | Projection, TV, tablettes des élus : le groupe qui parle en grand, les compteurs de tous les groupes | Lecture seule, sans code |

Sur iPad : Safari → Partager → « Sur l'écran d'accueil » pour l'ouvrir en plein écran comme une appli. L'écran reste allumé pendant la séance (Wake Lock).

## Fonctionnement

- Un seul groupe parle à la fois. « Donner la parole » sur un autre groupe suspend automatiquement le précédent.
- Chaque groupe a un **temps alloué** (Réglages ; 0 = chronomètre sans limite). Le compteur affiche le temps restant, passe à l'orange sous 1 minute, puis affiche le **dépassement** en rouge. Signal sonore optionnel (menu ••• → Signal sonore).
- **Orateur** : choisi dans la liste des élus du groupe ; chaque intervention est notée dans le journal.
- **Corrections** (••• d'un groupe) : ±10 s, ±1 min, remise à zéro.
- **Journal de séance** : interventions et totaux, export CSV (Excel).
- **Nouvelle séance** : archive la séance (fichier JSON dans `/data/seances/`) et remet les compteurs à zéro.
- Clavier externe : touches `1`…`8` pour donner/reprendre la parole, `Espace` pour suspendre.
- Le serveur fait foi pour l'heure : chaque appareil corrige le décalage de sa propre horloge, donc tous affichent la même seconde.

Groupes par défaut (page officielle « Vos élus », menton.fr, mandat 2026) : Masson pour Menton (29), Renouveau pour Menton (4), Nouvel élan pour Menton (3), Menton en action (3), avec la liste des élus. Temps alloué par défaut : 15 min chacun, **à ajuster selon le règlement intérieur**.

## Sécurité

- Lecture publique, écriture réservée aux opérateurs connectés avec le code (`CODE_OPERATEUR`, 8 caractères minimum, comparé en temps constant).
- Session : cookie `__Host-` HttpOnly, Secure, SameSite=Strict, signé HMAC, 14 h. Changer le code ou « Déconnecter tous les appareils » invalide toutes les sessions.
- Anti force brute : 5 essais ratés par IP / 15 min (40 au total), délai à chaque échec.
- Toute requête POST doit venir de la même origine (anti CSRF), JSON uniquement, taille et durée limitées.
- CSP stricte (aucun script inline, aucune ressource externe), anti-iframe, HSTS en HTTPS, `nosniff`, pas de referrer.
- Aucune donnée injectée en HTML côté navigateur (`textContent` partout) ; export CSV protégé contre l'injection de formules.
- Conteneur exécuté sous l'utilisateur `node`, fichiers de données en 600.

## Variables d'environnement

| Variable | Rôle |
|---|---|
| `CODE_OPERATEUR` | **Obligatoire en production.** Code des tablettes opérateur. |
| `PUBLIC_ORIGIN` | Conseillé : origine publique exacte, ex. `https://parole.example.fr` (contrôle d'origine). |
| `SESSION_SECRET` | Facultatif (≥ 32 caractères) ; sinon généré et gardé dans `/data/secret`. |
| `DATA_DIR` | `/data` dans le conteneur (monter un volume persistant). |
| `TRUST_PROXY` | `1` par défaut (derrière le proxy Coolify). Mettre `0` sans proxy. |

## Déploiement (Coolify)

Nouvelle ressource → dépôt GitHub `Skyness49/mairiedementon`, branche `main`, build **Dockerfile**, port **3000**,
volume persistant monté sur `/data`, variables ci-dessus, domaine en HTTPS. Healthcheck : `/healthz`.

## Développement

```sh
node server.js          # sans CODE_OPERATEUR, un code temporaire s'affiche dans la console
node --test test/       # tests (serveur réel sur un port temporaire)
```

Aucune dépendance npm. Les anciennes pages statiques (`index.html`, `menton-parole.html` à la racine) ne sont plus utilisées par l'appli.
