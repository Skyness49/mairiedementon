# Temps de parole — Conseil municipal de Menton

Appli web pour tablettes (iPad en priorité) qui chronomètre le temps de parole de chaque groupe du conseil municipal.
Tous les appareils restent synchronisés en temps réel : plusieurs tablettes opérateur, un écran de projection, les tablettes des élus.

## Pages

| Adresse | Pour qui | Accès |
|---|---|---|
| `/` | Opérateur (président de séance, secrétariat) : donner, passer ou suspendre la parole, corriger, régler | Code opérateur |
| `/ecran` | Projection, TV, tablettes des élus : le groupe qui parle en grand, les compteurs de tous les groupes | Lecture seule, sans code |

Sur iPad : Safari → Partager → « Sur l'écran d'accueil » pour l'ouvrir en plein écran comme une appli. L'écran reste allumé pendant la séance (Wake Lock).

## Fonctionnement

- Un seul groupe parle à la fois. « Donner la parole » sur un autre groupe suspend automatiquement le précédent.
- Les chronomètres **partent de 0** et cumulent le temps de parole de chaque groupe ; chaque prise de parole est notée dans le journal.
- **Limite facultative** par groupe (Réglages ; 0 = aucune, par défaut) : orange dans la dernière minute, rouge une fois dépassée. Signal sonore optionnel (menu ••• → Signal sonore).
- Aucun indicateur de connexion quand tout va bien ; « Hors ligne » n'apparaît qu'en cas de coupure.
- **Corrections** (••• d'un groupe) : ±10 s, ±1 min, remise à zéro.
- **Journal de séance** : interventions et totaux, export CSV (Excel).
- **Nouvelle séance** : archive la séance (fichier JSON dans `/data/seances/`) et remet les compteurs à zéro.
- Clavier externe : touches `1`…`8` pour donner/reprendre la parole, `Espace` pour suspendre.
- Le serveur fait foi pour l'heure : chaque appareil corrige le décalage de sa propre horloge, donc tous affichent la même seconde.

Groupes par défaut (page officielle « Vos élus », menton.fr, mandat 2026) : Masson pour Menton (29), Renouveau pour Menton (4), Nouvel élan pour Menton (3), Menton en action (3). Aucune limite par défaut.

## Sécurité

- Lecture publique, écriture réservée aux opérateurs connectés avec le code (`CODE_OPERATEUR`, 8 caractères minimum, comparé en temps constant).
- Session : cookie `__Host-` HttpOnly, Secure, SameSite=Strict, signé HMAC, 14 h. Changer le code ou « Déconnecter tous les appareils » invalide toutes les sessions.
- Anti force brute : 10 essais par IP / 15 min, comptés **avant** la vérification (une rafale parallèle ne contourne pas la limite), 8 vérifications simultanées au maximum, délai à chaque échec. Pas de blocage global (il permettrait à un attaquant d'empêcher les opérateurs de se connecter) : la sécurité repose sur un code long et aléatoire (12 caractères ou plus).
- Temps réel : 80 connexions par IP, 500 au total ; les tablettes opérateur connectées passent toujours, même si les places sont saturées.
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

## Version PHP + reverse proxy

Le dépôt contient aussi une version **PHP 8.3** du serveur, avec la même interface (`public/`) et la même API.

```
Internet ──HTTPS──▶ proxy (Caddy) ──HTTP, réseau interne──▶ app (Apache + PHP) ──▶ volume /data
```

| Fichier | Rôle |
|---|---|
| `php/api.php` | API : état, flux temps réel (SSE), connexion, actions, export CSV |
| `php/lib/defauts.php` | Groupes par défaut (même contenu que `lib/defaults.js`) |
| `php/apache.conf`, `php/php.ini` | Config durcie : seuls `api.php` et `public/` sont accessibles, en-têtes de sécurité, fonctions système désactivées |
| `php/Dockerfile` | Image `php:8.3-apache` (à construire depuis la racine : `docker build -f php/Dockerfile .`) |
| `proxy/Caddyfile` | Reverse proxy Caddy : certificat HTTPS automatique, HSTS, compression, taille des requêtes limitée, flux SSE sans tampon |
| `docker-compose.yml` | Les deux conteneurs ; seul le proxy publie des ports (80/443), l'appli reste sur le réseau interne |

Installation sur un serveur avec Docker (DNS du domaine pointé dessus, ports 80/443 libres) :

```sh
cp .env.exemple .env      # renseigner DOMAINE et CODE_OPERATEUR
docker compose up -d --build
```

Sur Coolify, Traefik joue déjà le rôle de reverse proxy : déployer seulement `php/Dockerfile` (port 80), sans Caddy.

Différences avec Node : état dans un fichier JSON verrouillé (`flock`), le flux temps réel se reconnecte toutes les 50 s (invisible pour l'utilisateur), chaque écran connecté occupe un processus Apache (160 au maximum).

Tests de la version PHP : `TP_SERVEUR=php node --test test/` (PHP installé localement), ou contre une instance **de test** déployée : `TP_URL=https://… TP_CODE=… node --test test/`.

## Développement

```sh
node server.js          # sans CODE_OPERATEUR, un code temporaire s'affiche dans la console
node --test test/       # tests (serveur réel sur un port temporaire)
```

Aucune dépendance npm. Les anciennes pages statiques (`index.html`, `menton-parole.html` à la racine) ne sont plus utilisées par l'appli.
