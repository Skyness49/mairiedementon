<?php
// Temps de parole — Conseil municipal de Menton (version PHP)
// Point d'entrée de l'API : /api/* et /healthz. Les pages et fichiers statiques sont servis par Apache.
// Même contrat que server.js : l'interface (public/) est identique.

declare(strict_types=1);

require __DIR__ . '/lib/defauts.php';

const SESSION_HEURES = 14;
const FENETRE_ESSAIS = 900; // 15 min
const PALETTE = ['#1F5FA8', '#0E7C7B', '#7C3AED', '#B45309', '#BE123C', '#4D7C0F', '#475569', '#A16207'];

$DATA = rtrim(getenv('DATA_DIR') ?: '/data', '/');
$PROD = (getenv('APP_ENV') ?: getenv('NODE_ENV') ?: 'production') === 'production';
$TRUST_PROXY = getenv('TRUST_PROXY') !== '0';
$PUBLIC_ORIGIN = rtrim((string) getenv('PUBLIC_ORIGIN'), '/');
$COOKIE = $PROD ? '__Host-tp' : 'tp';

final class HttpErreur extends Exception {
    public function __construct(public int $statut, string $msg) { parent::__construct($msg); }
}

function maintenant(): int { return (int) floor(microtime(true) * 1000); }

function repondre(int $statut, $donnees): void {
    http_response_code($statut);
    header('Content-Type: application/json; charset=utf-8');
    header('Cache-Control: no-store');
    echo json_encode($donnees, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
}

function entetesSecurite(): void {
    header("Content-Security-Policy: default-src 'none'; frame-ancestors 'none'");
    header('X-Content-Type-Options: nosniff');
    header('X-Frame-Options: DENY');
    header('Referrer-Policy: no-referrer');
    header('Cross-Origin-Resource-Policy: same-origin');
    header_remove('X-Powered-By');
}

// ─── Stockage (fichier JSON verrouillé) ─────────────────────────────────────
function dossierPret(string $d): void {
    if (!is_dir("$d/seances")) @mkdir("$d/seances", 0700, true);
}

/** Exécute $fn sous verrou exclusif ; si $fn renvoie true, l'état est enregistré et rev incrémenté. */
function avecEtat(callable $fn) {
    global $DATA;
    dossierPret($DATA);
    $h = fopen("$DATA/etat.lock", 'c');
    flock($h, LOCK_EX);
    try {
        $etat = lireEtat();
        $res = $fn($etat);
        if ($res === true) {
            $etat['rev'] = ($etat['rev'] ?? 0) + 1;
            ecrireEtat($etat);
        }
        return [$etat, $res];
    } finally {
        flock($h, LOCK_UN);
        fclose($h);
    }
}

function lireEtat(): array {
    global $DATA;
    $f = "$DATA/etat.json";
    $txt = @file_get_contents($f);
    $e = $txt ? json_decode($txt, true) : null;
    if (!is_array($e) || !isset($e['groupes']) || !is_array($e['groupes'])) $e = etatParDefaut();
    $e['sessionGen'] = $e['sessionGen'] ?? 1;
    return $e;
}

function ecrireEtat(array $e): void {
    global $DATA;
    $tmp = "$DATA/etat.json." . getmypid() . '.tmp';
    file_put_contents($tmp, json_encode($e, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES));
    @chmod($tmp, 0600);
    rename($tmp, "$DATA/etat.json");
    file_put_contents("$DATA/rev", (string) $e['rev']); // signal léger pour le flux temps réel
}

function etatPublic(array $e): array {
    unset($e['sessionGen']);
    $e['now'] = maintenant();
    // Objets JSON (et non tableaux vides) attendus par l'interface
    $e['actif'] = $e['actif'] ?? null;
    return $e;
}

// ─── Logique des chronomètres ───────────────────────────────────────────────
function txt($v, int $max): string {
    if (!is_string($v)) return '';
    $v = preg_replace('/[\x00-\x1F\x7F]/u', ' ', $v) ?? '';
    $v = trim(preg_replace('/\s+/u', ' ', $v) ?? '');
    return mb_substr($v, 0, $max);
}

function &groupe(array &$e, $id) {
    foreach ($e['groupes'] as $i => $g) {
        if ($g['id'] === $id) return $e['groupes'][$i];
    }
    throw new HttpErreur(404, 'Groupe inconnu');
}

function chercheGroupe(array $e, $id): ?array {
    foreach ($e['groupes'] as $g) if ($g['id'] === $id) return $g;
    return null;
}

function cloreIntervention(array &$e, int $t): void {
    $a = $e['actif'] ?? null;
    if (!$a) return;
    $duree = max(0, $t - $a['depuis']);
    $nom = '?';
    foreach ($e['groupes'] as $i => $g) {
        if ($g['id'] === $a['groupeId']) { $e['groupes'][$i]['ecouleMs'] += $duree; $nom = $g['nom']; }
    }
    if ($duree >= 1000) {
        $e['journal'][] = ['groupeId' => $a['groupeId'], 'groupe' => $nom, 'orateur' => $a['orateur'] ?? '', 'debut' => $a['depuis'], 'fin' => $t, 'dureeMs' => $duree];
        if (count($e['journal']) > 3000) $e['journal'] = array_slice($e['journal'], -3000);
    }
}

function archiver(array $e): void {
    global $DATA;
    $vide = !$e['journal'];
    foreach ($e['groupes'] as $g) if ($g['ecouleMs'] > 0) $vide = false;
    if ($vide) return;
    $debut = $e['seance']['debut'] ?? maintenant();
    $nom = gmdate('Y-m-d\TH-i-s', intdiv((int) $debut, 1000)) . '-' . bin2hex(random_bytes(2)) . '.json';
    $f = "$DATA/seances/$nom";
    file_put_contents($f, json_encode(['seance' => $e['seance'], 'groupes' => $e['groupes'], 'journal' => $e['journal']], JSON_UNESCAPED_UNICODE | JSON_PRETTY_PRINT));
    @chmod($f, 0600);
}

function appliquer(array &$e, array $a): bool {
    $t = maintenant();
    $type = $a['type'] ?? '';
    switch ($type) {
        case 'donner': { // idempotent : deux tablettes qui appuient en même temps ne s'annulent pas
            $g = &groupe($e, $a['groupeId'] ?? null);
            $orateur = array_key_exists('orateur', $a) ? txt($a['orateur'], 80) : null;
            $actif = $e['actif'] ?? null;
            if ($actif && $actif['groupeId'] === $g['id']) {
                if ($orateur === null || $orateur === $actif['orateur']) return false;
                cloreIntervention($e, $t);
                $e['actif'] = ['groupeId' => $g['id'], 'depuis' => $t, 'orateur' => $orateur];
                return true;
            }
            cloreIntervention($e, $t);
            $e['actif'] = ['groupeId' => $g['id'], 'depuis' => $t, 'orateur' => $orateur ?? ''];
            if (empty($e['seance']['debut'])) $e['seance']['debut'] = $t;
            return true;
        }
        case 'suspendre': {
            $actif = $e['actif'] ?? null;
            if (!$actif) return false;
            if (!empty($a['groupeId']) && $a['groupeId'] !== $actif['groupeId']) return false;
            cloreIntervention($e, $t);
            $e['actif'] = null;
            return true;
        }
        case 'orateur': {
            $g = &groupe($e, $a['groupeId'] ?? null);
            $orateur = txt($a['orateur'] ?? '', 80);
            $actif = $e['actif'] ?? null;
            if ($actif && $actif['groupeId'] === $g['id']) {
                if ($actif['orateur'] === $orateur) return false;
                cloreIntervention($e, $t);
                $e['actif'] = ['groupeId' => $g['id'], 'depuis' => $t, 'orateur' => $orateur];
            } else {
                $g['prochainOrateur'] = $orateur;
            }
            return true;
        }
        case 'corriger': {
            $g = &groupe($e, $a['groupeId'] ?? null);
            $d = $a['deltaMs'] ?? null;
            if (!is_int($d) || abs($d) > 3600000 || $d === 0) throw new HttpErreur(400, 'Correction invalide');
            $actif = $e['actif'] ?? null;
            $enCours = $actif && $actif['groupeId'] === $g['id'] ? $t - $actif['depuis'] : 0;
            $g['ecouleMs'] = max(-$enCours, $g['ecouleMs'] + $d);
            return true;
        }
        case 'zeroGroupe': {
            $g = &groupe($e, $a['groupeId'] ?? null);
            $id = $g['id'];
            unset($g);
            if (($e['actif']['groupeId'] ?? null) === $id) { cloreIntervention($e, $t); $e['actif'] = null; }
            foreach ($e['groupes'] as $i => $x) if ($x['id'] === $id) $e['groupes'][$i]['ecouleMs'] = 0;
            return true;
        }
        case 'nouvelleSeance': {
            cloreIntervention($e, $t);
            $e['actif'] = null;
            archiver($e);
            foreach ($e['groupes'] as $i => $x) { $e['groupes'][$i]['ecouleMs'] = 0; $e['groupes'][$i]['prochainOrateur'] = ''; }
            $e['journal'] = [];
            $e['seance'] = ['titre' => txt($a['titre'] ?? '', 120) ?: $e['seance']['titre'], 'debut' => null];
            return true;
        }
        case 'reglages': {
            $titre = txt($a['titre'] ?? '', 120);
            $liste = $a['groupes'] ?? null;
            if (!is_array($liste) || !array_is_list($liste) || count($liste) < 1 || count($liste) > 8) throw new HttpErreur(400, 'Entre 1 et 8 groupes');
            $suivants = [];
            foreach ($liste as $i => $x) {
                if (!is_array($x)) throw new HttpErreur(400, 'Groupe invalide');
                $ancien = isset($x['id']) && is_string($x['id']) ? chercheGroupe($e, $x['id']) : null;
                $nom = txt($x['nom'] ?? '', 60);
                if ($nom === '') throw new HttpErreur(400, 'Nom manquant pour le groupe ' . ($i + 1));
                $alloue = $x['alloueS'] ?? null;
                if (!is_int($alloue) || $alloue < 0 || $alloue > 36000) throw new HttpErreur(400, "Temps alloué invalide ($nom)");
                $sieges = $x['sieges'] ?? null;
                if (!is_int($sieges) || $sieges < 0 || $sieges > 99) throw new HttpErreur(400, "Nombre d'élus invalide ($nom)");
                $couleur = in_array($x['couleur'] ?? null, PALETTE, true) ? $x['couleur'] : PALETTE[$i % count(PALETTE)];
                $elus = [];
                if (isset($x['elus']) && is_array($x['elus'])) {
                    foreach ($x['elus'] as $n) { $n = txt($n, 80); if ($n !== '') $elus[] = $n; }
                    $elus = array_slice($elus, 0, 80);
                }
                $suivants[] = [
                    'id' => $ancien ? $ancien['id'] : bin2hex(random_bytes(6)),
                    'nom' => $nom, 'tete' => txt($x['tete'] ?? '', 80),
                    'role' => ($x['role'] ?? '') === 'majorite' ? 'majorite' : 'opposition',
                    'sieges' => $sieges, 'couleur' => $couleur, 'alloueS' => $alloue, 'elus' => $elus,
                    'ecouleMs' => $ancien ? $ancien['ecouleMs'] : 0,
                    'prochainOrateur' => $ancien ? ($ancien['prochainOrateur'] ?? '') : '',
                ];
            }
            $actif = $e['actif'] ?? null;
            if ($actif && !in_array($actif['groupeId'], array_column($suivants, 'id'), true)) { cloreIntervention($e, $t); $e['actif'] = null; }
            $e['groupes'] = $suivants;
            if ($titre !== '') $e['seance']['titre'] = $titre;
            return true;
        }
        default:
            throw new HttpErreur(400, 'Action inconnue');
    }
}

// ─── Code opérateur et sessions ─────────────────────────────────────────────
function secret(): string {
    global $DATA;
    $s = (string) getenv('SESSION_SECRET');
    if (strlen($s) >= 32) return $s;
    $f = "$DATA/secret";
    $s = @file_get_contents($f);
    if ($s) return trim($s);
    $s = rtrim(strtr(base64_encode(random_bytes(48)), '+/', '-_'), '=');
    if (@file_put_contents($f, $s, LOCK_EX) !== false) @chmod($f, 0600);
    return trim((string) @file_get_contents($f)) ?: $s;
}

function codeOperateur(): string {
    global $PROD;
    $c = (string) getenv('CODE_OPERATEUR');
    if ($c === '' || ($PROD && strlen($c) < 8)) throw new HttpErreur(503, 'Appli non configurée : CODE_OPERATEUR manquant ou trop court (8 caractères minimum).');
    return $c;
}

// Clé de signature dérivée du code : changer CODE_OPERATEUR déconnecte tous les appareils.
function cleSignature(): string { return hash_hmac('sha256', codeOperateur(), secret(), true); }
function b64u(string $s): string { return rtrim(strtr(base64_encode($s), '+/', '-_'), '='); }
function signer(string $p): string { return b64u(hash_hmac('sha256', $p, cleSignature(), true)); }

function creerJeton(int $gen): string {
    $p = b64u(json_encode(['exp' => maintenant() + SESSION_HEURES * 3600000, 'gen' => $gen, 'n' => bin2hex(random_bytes(8))]));
    return $p . '.' . signer($p);
}

function estOperateur(): bool {
    global $COOKIE;
    $t = $_COOKIE[$COOKIE] ?? '';
    if (!is_string($t) || $t === '' || strlen($t) > 400 || substr_count($t, '.') !== 1) return false;
    [$p, $s] = explode('.', $t);
    try { if (!hash_equals(signer($p), $s)) return false; } catch (HttpErreur) { return false; }
    $o = json_decode((string) base64_decode(strtr($p, '-_', '+/')), true);
    if (!is_array($o) || !isset($o['exp'], $o['gen'])) return false;
    return $o['exp'] > maintenant() && $o['gen'] === lireEtat()['sessionGen'];
}

function poserCookie(string $valeur, int $maxAge): void {
    global $COOKIE, $PROD;
    setcookie($COOKIE, $valeur, [
        'expires' => $maxAge ? time() + $maxAge : 1, 'path' => '/',
        'secure' => $PROD || estHttps(), 'httponly' => true, 'samesite' => 'Strict',
    ]);
}

// ─── Anti force brute (fichier partagé entre processus) ─────────────────────
function essais(callable $fn) {
    global $DATA;
    dossierPret($DATA);
    $h = fopen("$DATA/essais.json", 'c+');
    flock($h, LOCK_EX);
    try {
        $d = json_decode((string) stream_get_contents($h), true) ?: [];
        $t = time();
        foreach ($d as $k => $l) { $d[$k] = array_values(array_filter($l, fn($x) => $t - $x < FENETRE_ESSAIS)); if (!$d[$k]) unset($d[$k]); }
        $res = $fn($d);
        ftruncate($h, 0); rewind($h); fwrite($h, json_encode($d));
        return $res;
    } finally { flock($h, LOCK_UN); fclose($h); }
}

// ─── Requête ─────────────────────────────────────────────────────────────────
function ipClient(): string {
    global $TRUST_PROXY;
    $xff = $_SERVER['HTTP_X_FORWARDED_FOR'] ?? '';
    if ($TRUST_PROXY && $xff !== '') {
        $parts = array_values(array_filter(array_map('trim', explode(',', $xff))));
        if ($parts) return substr(end($parts), 0, 64);
    }
    return $_SERVER['REMOTE_ADDR'] ?? '?';
}
function estHttps(): bool {
    global $TRUST_PROXY;
    if ($TRUST_PROXY && isset($_SERVER['HTTP_X_FORWARDED_PROTO'])) return trim(explode(',', $_SERVER['HTTP_X_FORWARDED_PROTO'])[0]) === 'https';
    return ($_SERVER['HTTPS'] ?? '') === 'on';
}
function origineAttendue(): string {
    global $PUBLIC_ORIGIN;
    if ($PUBLIC_ORIGIN !== '') return $PUBLIC_ORIGIN;
    return (estHttps() ? 'https' : 'http') . '://' . ($_SERVER['HTTP_HOST'] ?? '');
}

function lireJson(int $limite = 32768): array {
    if (!preg_match('#^application/json\b#i', $_SERVER['CONTENT_TYPE'] ?? '')) throw new HttpErreur(415, 'JSON attendu');
    if ((int) ($_SERVER['CONTENT_LENGTH'] ?? 0) > $limite) throw new HttpErreur(413, 'Requête trop grosse');
    $brut = (string) file_get_contents('php://input', false, null, 0, $limite + 1);
    if (strlen($brut) > $limite) throw new HttpErreur(413, 'Requête trop grosse');
    $o = json_decode($brut === '' ? '{}' : $brut, true);
    if (!is_array($o) || (array_is_list($o) && $o !== [])) throw new HttpErreur(400, 'JSON invalide');
    return $o;
}

function cellule($v): string {
    $s = (string) $v;
    if (preg_match('/^[=+\-@\t\r]/', $s)) $s = "'" . $s; // anti injection de formules
    return '"' . str_replace('"', '""', $s) . '"';
}
function duree(int $ms): string { $s = (int) round($ms / 1000); return intdiv($s, 60) . ':' . str_pad((string) ($s % 60), 2, '0', STR_PAD_LEFT); }
function heure(int $ms): string { return (new DateTime('@' . intdiv($ms, 1000)))->setTimezone(new DateTimeZone('Europe/Paris'))->format('H:i:s'); }

function csv(array $e): string {
    $lignes = [['Groupe', 'Orateur', 'Début', 'Fin', 'Durée (min:s)', 'Durée (s)']];
    foreach ($e['journal'] as $j) $lignes[] = [$j['groupe'], $j['orateur'], heure($j['debut']), heure($j['fin']), duree($j['dureeMs']), (int) round($j['dureeMs'] / 1000)];
    $lignes[] = [];
    $lignes[] = ['Total par groupe', '', '', '', 'Utilisé', 'Alloué (s)'];
    $t = maintenant();
    foreach ($e['groupes'] as $g) {
        $u = $g['ecouleMs'] + (($e['actif']['groupeId'] ?? null) === $g['id'] ? $t - $e['actif']['depuis'] : 0);
        $lignes[] = [$g['nom'], '', '', '', duree($u), $g['alloueS']];
    }
    return "\u{FEFF}" . implode("\r\n", array_map(fn($l) => implode(';', array_map('cellule', $l)), $lignes));
}

// Flux temps réel (Server-Sent Events). Chaque connexion dure ~50 s puis le navigateur se reconnecte seul.
function flux(): void {
    global $DATA;
    set_time_limit(0);
    ignore_user_abort(false);
    while (ob_get_level()) ob_end_clean();
    header('Content-Type: text/event-stream; charset=utf-8');
    header('Cache-Control: no-store');
    header('X-Accel-Buffering: no');
    $envoyer = function (string $evt, string $data) { echo "event: $evt\ndata: $data\n\n"; flush(); };
    echo "retry: 1500\n";
    $e = lireEtat();
    $rev = $e['rev'] ?? 0;
    $envoyer('etat', json_encode(etatPublic($e), JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES));
    $debut = time(); $ping = time();
    while (time() - $debut < 50) {
        usleep(200000);
        if (connection_aborted()) return;
        $r = (int) @file_get_contents("$DATA/rev");
        if ($r !== $rev) {
            $e = lireEtat();
            $rev = $e['rev'] ?? 0;
            $envoyer('etat', json_encode(etatPublic($e), JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES));
        } elseif (time() - $ping >= 15) {
            $ping = time();
            $envoyer('ping', (string) maintenant());
        }
    }
}

function router(): void {
    global $COOKIE;
    entetesSecurite();
    $methode = $_SERVER['REQUEST_METHOD'] ?? 'GET';
    $chemin = parse_url($_SERVER['REQUEST_URI'] ?? '/', PHP_URL_PATH) ?: '/';

    if ($chemin === '/healthz') { repondre(200, ['ok' => true]); return; }

    if ($methode === 'POST' && ($_SERVER['HTTP_ORIGIN'] ?? '') !== origineAttendue()) throw new HttpErreur(403, 'Origine refusée');

    if ($chemin === '/api/etat' && $methode === 'GET') { repondre(200, etatPublic(lireEtat())); return; }
    if ($chemin === '/api/flux' && $methode === 'GET') { flux(); return; }
    if ($chemin === '/api/session' && $methode === 'GET') { repondre(200, ['operateur' => estOperateur()]); return; }

    if ($chemin === '/api/connexion' && $methode === 'POST') {
        $ip = ipClient();
        $bloque = essais(function (&$d) use ($ip) {
            $total = array_sum(array_map('count', $d));
            return count($d[$ip] ?? []) >= 5 || $total >= 40;
        });
        if ($bloque) throw new HttpErreur(429, 'Trop d’essais. Réessayez dans 15 minutes.');
        $corps = lireJson(2048);
        $donne = is_string($corps['code'] ?? null) ? substr($corps['code'], 0, 200) : '';
        $cle = secret();
        if (!hash_equals(hash_hmac('sha256', codeOperateur(), $cle), hash_hmac('sha256', $donne, $cle))) {
            essais(function (&$d) use ($ip) { $d[$ip][] = time(); });
            usleep(600000);
            throw new HttpErreur(401, 'Code incorrect');
        }
        essais(function (&$d) use ($ip) { unset($d[$ip]); });
        poserCookie(creerJeton(lireEtat()['sessionGen']), SESSION_HEURES * 3600);
        repondre(200, ['ok' => true]);
        return;
    }

    if ($chemin === '/api/deconnexion' && $methode === 'POST') { poserCookie('', 0); repondre(200, ['ok' => true]); return; }

    if (str_starts_with($chemin, '/api/')) {
        if (!estOperateur()) throw new HttpErreur(401, 'Connexion opérateur requise');

        if ($chemin === '/api/action' && $methode === 'POST') {
            $a = lireJson();
            [$etat] = avecEtat(function (&$e) use ($a) { return appliquer($e, $a); });
            repondre(200, etatPublic($etat));
            return;
        }
        if ($chemin === '/api/deconnecter-tout' && $methode === 'POST') {
            avecEtat(function (&$e) { $e['sessionGen']++; return true; });
            repondre(200, ['ok' => true]);
            return;
        }
        if ($chemin === '/api/journal.csv' && $methode === 'GET') {
            $jour = (new DateTime('now', new DateTimeZone('Europe/Paris')))->format('Y-m-d');
            header('Content-Type: text/csv; charset=utf-8');
            header("Content-Disposition: attachment; filename=\"temps-de-parole-$jour.csv\"");
            header('Cache-Control: no-store');
            echo csv(lireEtat());
            return;
        }
        throw new HttpErreur(404, 'Introuvable');
    }
    throw new HttpErreur(404, 'Introuvable');
}

try {
    router();
} catch (HttpErreur $x) {
    if (!headers_sent()) repondre($x->statut, ['erreur' => $x->getMessage()]);
} catch (Throwable $x) {
    error_log((string) $x);
    if (!headers_sent()) repondre(500, ['erreur' => 'Erreur serveur']);
}
