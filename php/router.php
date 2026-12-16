<?php
// Développement uniquement : php -S 127.0.0.1:8080 php/router.php (imite la config Apache).
$p = parse_url($_SERVER['REQUEST_URI'], PHP_URL_PATH);
if ($p === '/healthz' || str_starts_with($p, '/api/')) { require __DIR__ . '/api.php'; return true; }
$racine = realpath(__DIR__ . '/../public');
$f = realpath($racine . ($p === '/' ? '/index.html' : ($p === '/ecran' ? '/ecran.html' : $p)));
if (!$f || !str_starts_with($f, $racine . DIRECTORY_SEPARATOR) || !is_file($f)) { http_response_code(404); return true; }
$types = ['html' => 'text/html; charset=utf-8', 'css' => 'text/css', 'js' => 'text/javascript', 'png' => 'image/png', 'webmanifest' => 'application/manifest+json'];
header('Content-Type: ' . ($types[pathinfo($f, PATHINFO_EXTENSION)] ?? 'application/octet-stream'));
readfile($f);
return true;
