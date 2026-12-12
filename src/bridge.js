// Puente de comandos de ER:LC.
//
// ER:LC solo acepta comandos (:h, :pm, :kick...) que lleguen desde una IP de confianza, y Vercel no
// tiene IP fija. El puente es un programita que el propietario principal deja abierto en su PC: pide
// a la tablet los comandos pendientes y los manda a ER:LC desde su conexión (la IP que ha puesto
// como IP de confianza en ER:LC). No hace falta abrir puertos: es el PC el que llama a la tablet.
//
// - La tablet solo guarda una huella (hash) del código del puente, nunca el código ni la IP del PC.
// - Los comandos esperan en memoria unos segundos: si el puente no los recoge, se avisa de que está apagado.
import crypto from 'node:crypto';
import { db } from './db.js';
import { readFresh } from './store.js';

const SETTING = 'erlc_bridge';
const WAIT_MS = 20000;      // el puente espera hasta 20 s a que haya comandos (una petición cada 20 s)
const PICKUP_MS = 10000;    // si nadie recoge el comando en 10 s, el puente está apagado
const RESULT_MS = 8000;     // recogido: lo normal es saber cómo fue en 1-2 s
const ONLINE_MS = 45000;

const hash = (t) => crypto.createHash('sha256').update(String(t)).digest('hex');

function stored() {
  try {
    const v = db.prepare('SELECT value FROM app_settings WHERE key = ?').get(SETTING)?.value;
    return v ? JSON.parse(v) : null;
  } catch { return null; }
}

/** ¿Está puesto el puente? (entonces los comandos van por él). */
export const bridgeConfigured = () => !!stored()?.hash;

let lastSeen = 0;
/** Estado para la pantalla del propietario principal. Sin IPs ni códigos. */
export function bridgeInfo() {
  const s = stored();
  return { configured: !!s?.hash, createdAt: s?.createdAt || null, online: Date.now() - lastSeen < ONLINE_MS, lastSeen: lastSeen || null };
}

/** Crea un código nuevo (el anterior deja de valer). Devuelve el código una sola vez. */
export function createBridge(by) {
  const token = `crp_${crypto.randomBytes(24).toString('base64url')}`;
  db.prepare(`INSERT INTO app_settings (key, value, updated_at, updated_by) VALUES (?, ?, ?, ?)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at, updated_by = excluded.updated_by`)
    .run(SETTING, JSON.stringify({ hash: hash(token), createdAt: Date.now() }), Date.now(), by || null);
  lastSeen = 0;
  return token;
}

export function deleteBridge() {
  db.prepare('DELETE FROM app_settings WHERE key = ?').run(SETTING);
  lastSeen = 0;
  for (const j of jobs.splice(0)) j.fail();
}

/* ---------- Cola en memoria ---------- */
let seq = 0;
const jobs = [];             // pendientes de recoger
const inflight = new Map();  // recogidos, esperando el resultado
const pollers = new Set();   // puentes esperando comandos

/**
 * Manda un comando por el puente. Resuelve con { status, body } de ER:LC, con null si el puente lo
 * recogió pero no contestó a tiempo (se da por enviado), o rechaza con 'off' si nadie lo recoge.
 */
export function sendViaBridge(command, serverKey) {
  return new Promise((resolve, reject) => {
    const id = `${Date.now().toString(36)}${(++seq).toString(36)}`;
    const job = { id, command, key: serverKey };
    const pickup = setTimeout(() => {
      const i = jobs.indexOf(job);
      if (i >= 0) jobs.splice(i, 1);
      reject(new Error('off'));
    }, PICKUP_MS);
    job.fail = () => { clearTimeout(pickup); reject(new Error('off')); };
    job.taken = () => {
      clearTimeout(pickup);
      const t = setTimeout(() => { inflight.delete(id); resolve(null); }, RESULT_MS);
      inflight.set(id, (r) => { clearTimeout(t); inflight.delete(id); resolve(r); });
    };
    jobs.push(job);
    for (const wake of pollers) wake();
  });
}

let lastRefresh = 0;
async function tokenOk(token) {
  const want = () => stored()?.hash;
  const check = (h) => !!h && h.length === 64 && crypto.timingSafeEqual(Buffer.from(h), Buffer.from(hash(token)));
  if (check(want())) return true;
  // Puede que el código se acabe de crear en otra copia del servidor: se recargan los datos (como mucho cada 30 s).
  if (Date.now() - lastRefresh < 30000) return false;
  lastRefresh = Date.now();
  try { return await readFresh(() => check(want())); } catch { return false; }
}

/**
 * POST /api/bridge/poll (con «Authorization: Bearer <código>»). Va fuera de la cola de la base de datos:
 * puede esperar 20 s sin parar al resto. Recibe los resultados de lo anterior y devuelve lo pendiente.
 */
export async function bridgePoll(req, res) {
  const token = String(req.get('authorization') || '').replace(/^Bearer\s+/i, '').trim();
  if (!token || token.length > 200 || !(await tokenOk(token))) {
    return res.status(401).json({ error: 'Este puente ya no vale: descarga uno nuevo desde la tablet.' });
  }
  lastSeen = Date.now();
  const results = Array.isArray(req.body?.results) ? req.body.results : req.body?.results ? [req.body.results] : [];
  for (const r of results.slice(0, 50)) {
    const done = inflight.get(String(r?.id || ''));
    if (done) done({ status: Number(r.status) || 0, body: String(r.body ?? '').slice(0, 4000) });
  }
  let gone = false;
  req.on('close', () => { gone = true; });
  if (!jobs.length && req.query.wait !== '0') {
    await new Promise((resolve) => {
      const wake = () => { clearTimeout(t); pollers.delete(wake); resolve(); };
      const t = setTimeout(wake, WAIT_MS);
      pollers.add(wake);
      req.on('close', wake);
    });
  }
  lastSeen = Date.now();
  if (gone) return res.end();
  const out = jobs.splice(0, 5);
  for (const j of out) j.taken();
  res.set('Cache-Control', 'no-store').json({ jobs: out.map((j) => ({ id: j.id, command: j.command, key: j.key })) });
}

/** Para las pruebas. */
export function _resetBridge() { jobs.length = 0; inflight.clear(); pollers.clear(); lastSeen = 0; lastRefresh = 0; }

/* ---------- Programa para Windows ---------- */
const ps = (s) => String(s).replace(/'/g, "''");

/** El .bat que se descarga: un archivo con PowerShell dentro (viene con Windows, no hay que instalar nada). */
export function bridgeScript({ tabletUrl, token, apiBase }) {
  const lines = [
    '@echo off',
    'chcp 65001 >nul',
    'title Puente ER:LC - Castelldefels RP',
    'set "PUENTE_FILE=%~f0"',
    'powershell -NoProfile -ExecutionPolicy Bypass -Command "iex ((Get-Content -LiteralPath $env:PUENTE_FILE -Raw -Encoding UTF8) -split \'#\\#PUENTE\\#\\#\',2)[1]"',
    'pause',
    'exit /b',
    '##PUENTE##',
    '# Puente de comandos de ER:LC para la tablet de Castelldefels RP.',
    '# NO compartas este archivo: lleva el codigo secreto de tu puente.',
    `$Tablet = '${ps(tabletUrl)}'`,
    `$Token = '${ps(token)}'`,
    `$Api = '${ps(apiBase)}/server/command'`,
    "$ErrorActionPreference = 'Stop'",
    'try { [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12 } catch {}',
    'Add-Type -AssemblyName System.Net.Http',
    '$http = New-Object System.Net.Http.HttpClient',
    '$http.Timeout = [TimeSpan]::FromSeconds(60)',
    'function Send-Json($url, $json, $headers) {',
    '  $req = New-Object System.Net.Http.HttpRequestMessage([System.Net.Http.HttpMethod]::Post, $url)',
    '  foreach ($k in $headers.Keys) { [void]$req.Headers.TryAddWithoutValidation($k, [string]$headers[$k]) }',
    "  $req.Content = New-Object System.Net.Http.StringContent($json, [System.Text.Encoding]::UTF8, 'application/json')",
    '  $res = $http.SendAsync($req).GetAwaiter().GetResult()',
    '  $text = $res.Content.ReadAsStringAsync().GetAwaiter().GetResult()',
    '  return @{ status = [int]$res.StatusCode; body = [string]$text }',
    '}',
    "Write-Host ''",
    "Write-Host '  PUENTE DE COMANDOS ER:LC - Castelldefels RP' -ForegroundColor Cyan",
    "Write-Host '  Deja esta ventana abierta mientras haya gente jugando.'",
    "Write-Host ''",
    'try {',
    "  $ip = $http.GetStringAsync('https://api.ipify.org').GetAwaiter().GetResult()",
    "  Write-Host \"  Tu IP publica es: $ip\" -ForegroundColor Yellow",
    "  Write-Host '  (solo se ve aqui, en tu PC; la tablet no la guarda ni la ensena)'",
    "  Write-Host '  Ponla en api.erlc.gg/server-owners como IP de confianza de tu servidor.'",
    "} catch { Write-Host '  No se ha podido mirar tu IP publica ahora mismo.' }",
    "Write-Host ''",
    '$results = @()',
    '$last = [DateTime]::MinValue',
    '$ok = $false',
    'while ($true) {',
    '  try {',
    '    $payload = ConvertTo-Json @{ results = @($results); v = 1 } -Depth 5 -Compress',
    '    $q = \'\'; if (-not $ok) { $q = \'?wait=0\' }',
    '    $r = Send-Json "$Tablet/api/bridge/poll$q" $payload @{ Authorization = "Bearer $Token" }',
    '    $results = @()',
    "    if ($r.status -eq 401) { Write-Host '  La tablet no reconoce este puente (se ha cambiado o borrado). Descarga uno nuevo desde la tablet.' -ForegroundColor Red; $ok = $false; Start-Sleep 60; continue }",
    "    if ($r.status -ne 200) { Write-Host \"  La tablet no responde (error $($r.status)). Reintentando...\" -ForegroundColor DarkYellow; $ok = $false; Start-Sleep 5; continue }",
    "    if (-not $ok) { Write-Host '  Conectado con la tablet. Esperando comandos...' -ForegroundColor Green; $ok = $true }",
    '    $data = $r.body | ConvertFrom-Json',
    '    foreach ($job in @($data.jobs)) {',
    '      if (-not $job) { continue }',
    '      $wait = 5200 - ((Get-Date) - $last).TotalMilliseconds',
    '      if ($wait -gt 0) { Start-Sleep -Milliseconds ([int]$wait) }',
    '      $last = Get-Date',
    '      $cmd = ConvertTo-Json @{ command = [string]$job.command } -Compress',
    "      try { $e = Send-Json $Api $cmd @{ 'Server-Key' = [string]$job.key } } catch { $e = @{ status = 0; body = [string]$_.Exception.Message } }",
    "      $color = 'Green'; if ($e.status -ne 200) { $color = 'Red' }",
    "      Write-Host (\"  \" + (Get-Date -Format 'HH:mm:ss') + '  ' + [string]$job.command + '  -> ' + $e.status) -ForegroundColor $color",
    '      $body = [string]$e.body',
    '      if ($body.Length -gt 2000) { $body = $body.Substring(0, 2000) }',
    '      $results += @{ id = [string]$job.id; status = $e.status; body = $body }',
    '    }',
    '  } catch {',
    "    Write-Host (\"  Sin conexion: \" + $_.Exception.Message + ' Reintentando...') -ForegroundColor DarkYellow",
    '    $ok = $false',
    '    Start-Sleep 5',
    '  }',
    '}',
  ];
  return lines.join('\r\n') + '\r\n';
}
