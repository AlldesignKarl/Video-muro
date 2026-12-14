// Modo juego: la tablet en pequeño para tenerla encima de ER:LC mientras juegas.
// ER:LC (de Police Roleplay Community) no deja meter pantallas propias dentro del juego, así que la
// tablet se pone ENCIMA: ventana flotante siempre visible (Picture-in-Picture de documentos, en
// Chrome y Edge), ventana pequeña, app instalada o el móvil al lado.
import { state, api, post } from '../api.js';

export const DOWNLOAD = '/descargas/CastelldefelsRP-Boton.cmd';  // general, para compartir
export const MY_DOWNLOAD = '/auth/boton';                         // personal, entra ya con tu cuenta
import { html, icon, toast, timeAgo, confirmDialog } from '../ui.js';
import { afterCommand } from './erlc.js';

const TEAM_ICON = { Civilian: 'user', Police: 'shield', Sheriff: 'star', Fire: 'flame', DOT: 'wrench', Jail: 'lock' };
const W = 420, H = 760;
let installEvt = null;
let bubble = null;   // ventana del botón flotante
let fullWin = null;  // ventana de la tablet a pantalla completa
window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); installEvt = e; });

/** Abre la tablet en una ventana flotante que se queda encima de todo (o en una ventana pequeña). */
export async function openFloating() {
  const url = `${location.origin}/#/juego`;
  if ('documentPictureInPicture' in window) {
    try {
      const pip = await window.documentPictureInPicture.requestWindow({ width: W, height: H });
      pip.document.title = `${deviceName()} · Castelldefels RP`;
      const st = pip.document.createElement('style');
      st.textContent = 'html,body{margin:0;height:100%;background:#05070b}iframe{border:0;width:100%;height:100%;display:block}';
      pip.document.head.append(st);
      const fr = pip.document.createElement('iframe');
      fr.src = url; fr.allow = 'clipboard-write; autoplay';
      pip.document.body.append(fr);
      toast('Tablet flotante abierta: se queda encima del juego. Muévela donde quieras.', 'success', { iconName: 'sparkles' });
      return 'pip';
    } catch { /* sin permiso o no disponible: ventana normal */ }
  }
  const win = window.open(url, 'crp-tablet', `popup=yes,width=${W},height=${H},left=${Math.max(0, screen.availWidth - W - 20)},top=40`);
  if (!win) { toast('El navegador ha bloqueado la ventana. Permite las ventanas emergentes para esta web.', 'error'); return null; }
  return 'popup';
}

const TAB_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="2.5" width="16" height="19" rx="2.5"/><path d="M10 18.5h4"/></svg>';
const X_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"><path d="M6 6l12 12M18 6 6 18"/></svg>';
export const isService = () => { const p = state.perms || {}; return !!(p.police || p.emergency || p.tow || p.hospital || p.joint || p.admin); };
/** Ven el MDT con todas las unidades y las llamadas (igual que en el servidor). */
export const mapService = () => { const p = state.perms || {}; return !!(p.police || p.emergency || p.tow || p.hospital || p.joint || p.admin || p.mainOwner); };
/** Los servicios llevan la «Tablet»; los ciudadanos, la «PDA» (DNI, multas, banco...). */
export const deviceName = () => (isService() ? 'Tablet' : 'PDA');

/** Abre o cierra la tablet a pantalla completa (desde el botón flotante). */
function toggleFull(from) {
  if (fullWin && !fullWin.closed) { fullWin.close(); fullWin = null; return false; }
  const feat = `popup=yes,left=0,top=0,width=${screen.availWidth},height=${screen.availHeight}`;
  const url = `${location.origin}/?full=1#/${isService() ? 'erlc/mapa' : 'inicio'}`;
  fullWin = (from && from.open(url, 'crp-tablet-full', feat)) || window.open(url, 'crp-tablet-full', feat);
  try { fullWin?.focus(); } catch { /* nada */ }
  return !!fullWin;
}

/** Botón flotante pequeño, siempre encima del juego (Chrome/Edge). Al pulsarlo abre la tablet a
 *  pantalla completa; al pulsarlo otra vez la cierra. Muestra si estás en el juego y las llamadas. */
export async function openBubble() {
  if (bubble && !bubble.closed) { try { bubble.focus(); } catch { /* nada */ } return 'open'; }
  if (!('documentPictureInPicture' in window)) {
    // Sin ventana flotante (Firefox, Safari): ventanita normal con el botón.
    const w = window.open(`${location.origin}/?full=1#/juego`, 'crp-bubble', 'popup=yes,width=180,height=180');
    if (!w) toast('Permite las ventanas emergentes para esta web.', 'error');
    else toast('Tu navegador no deja ventanas siempre encima: usa Chrome o Edge para el botón flotante.', 'info', { duration: 8000 });
    return w ? 'popup' : null;
  }
  let pip;
  try { pip = await window.documentPictureInPicture.requestWindow({ width: 112, height: 112, disallowReturnToOpener: true }); }
  catch { try { pip = await window.documentPictureInPicture.requestWindow({ width: 112, height: 112 }); } catch (e) { toast('No se pudo abrir el botón flotante: pulsa otra vez.', 'error'); return null; } }
  bubble = pip;
  const d = pip.document;
  const NAME = deviceName();
  d.title = NAME;
  const st = d.createElement('style');
  st.textContent = `
    html,body{margin:0;height:100%;background:#05070b;font-family:system-ui,-apple-system,Segoe UI,sans-serif;overflow:hidden;user-select:none}
    body{display:flex;align-items:center;justify-content:center}
    #b{position:relative;width:min(78vw,78vh,92px);height:min(78vw,78vh,92px);border-radius:50%;border:3px solid #fff;cursor:pointer;color:#fff;
       display:grid;place-items:center;background:var(--c,#4f46e5);box-shadow:0 6px 20px rgba(0,0,0,.6);transition:transform .15s}
    #b:hover{transform:scale(1.06)} #b:active{transform:scale(.95)}
    #b svg{width:46%;height:46%}
    #b.idle{--c:#334155;border-color:#64748b}
    #b.open{--c:#dc2626}
    #b.pulse::after{content:"";position:absolute;inset:-6px;border-radius:50%;border:3px solid var(--c,#4f46e5);animation:p 1.4s ease-out infinite}
    @keyframes p{from{transform:scale(.9);opacity:1}to{transform:scale(1.35);opacity:0}}
    #n{position:absolute;top:-4px;right:-4px;min-width:22px;height:22px;border-radius:11px;background:#ef4444;border:2px solid #fff;font:700 12px/18px system-ui;text-align:center;padding:0 4px;box-sizing:border-box}
    #n:empty{display:none}
    #t{position:fixed;bottom:2px;left:0;right:0;text-align:center;font-size:10px;color:#94a3b8;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;padding:0 4px}
    @media (max-height:100px){#t{display:none}}`;
  d.head.append(st);
  d.body.innerHTML = `<button id="b" class="idle" title="Abrir o cerrar la ${NAME}">${TAB_SVG}<span id="n"></span></button><div id="t">${NAME}</div>`;
  const b = d.getElementById('b'), n = d.getElementById('n'), t = d.getElementById('t');
  let team = null, calls = 0, inGame = false;
  const paint = () => {
    const open = fullWin && !fullWin.closed;
    b.innerHTML = `${open ? X_SVG : TAB_SVG}<span id="n">${!open && calls ? calls : ''}</span>`;
    b.className = open ? 'open' : inGame ? (calls ? 'pulse' : '') : 'idle';
    b.style.setProperty('--c', open ? '#dc2626' : team?.color || '#4f46e5');
    t.textContent = open ? `Cerrar ${NAME}` : inGame && isService() ? `${team.name}${team.callsign ? ` · ${team.callsign}` : ''}` : NAME;
  };
  b.onclick = () => { toggleFull(pip); paint(); };
  const load = async () => {
    if (!state.me?.erlc) { paint(); return; }
    try {
      const m = await api('/erlc/map');
      const mine = m.ok && m.players.find((x) => x.me);
      inGame = !!mine; team = mine ? { name: mine.teamName, color: mine.teamColor, callsign: mine.callsign } : null;
      calls = m.full ? (m.calls || []).length : 0;
    } catch { /* se reintenta */ }
    paint();
  };
  paint(); load();
  const t1 = setInterval(load, 4000), t2 = setInterval(paint, 1000);
  pip.addEventListener('pagehide', () => { clearInterval(t1); clearInterval(t2); bubble = null; });
  toast(`Botón flotante listo: déjalo en una esquina encima del juego. Púlsalo para abrir o cerrar la ${NAME}.`, 'success', { iconName: 'sparkles', duration: 8000 });
  return 'pip';
}

/** Todos (servicios y civiles): cuando la tablet ve que has entrado en ER:LC, te ofrece el botón flotante. */
let watching = false;
export function startServiceWatch() {
  if (watching) return; watching = true;
  let wasIn = null;
  const tick = async () => {
    if (!state.me?.erlc || document.hidden || (bubble && !bubble.closed)) return;
    try {
      const d = await api('/erlc/status');
      const now = !!d.me?.inGame;
      if (now && wasIn === false || now && wasIn === null && !sessionStorage.getItem('crp_bubble_offer')) {
        sessionStorage.setItem('crp_bubble_offer', '1');
        toast(`Estás en ER:LC${d.me.teamName ? ` (${d.me.teamName})` : ''}. Pulsa aquí para poner el botón de tu ${deviceName()} encima del juego.`, 'info', { title: isService() ? 'Tablet de servicio' : 'Tu PDA', iconName: 'sparkles', urgent: true, duration: 15000, onClick: () => { location.hash = '#/juego'; } });
      }
      wasIn = now;
    } catch { /* se reintenta */ }
  };
  setTimeout(tick, 4000);
  setInterval(tick, 30000);
}

/** Botón de pánico de policía y sanitarios (pide confirmación). */
export async function pressPanic() {
  if (!(await confirmDialog({ title: '¿Pulsar el botón de pánico?', message: 'Suena al momento en las tablets de policía, sanitarios y hospital con tu posición del juego. Úsalo solo si necesitas ayuda urgente.', confirmText: '¡PÁNICO!', danger: true, iconName: 'alert' }))) return null;
  try {
    const r = await post('/erlc/panic', {});
    toast(r.located ? 'Aviso enviado con tu posición. Ya vienen.' : 'Aviso enviado (sin posición: no estás en el servidor o aún no carga).', 'danger', { title: 'BOTÓN DE PÁNICO', iconName: 'alert', urgent: true });
    return r;
  } catch (e) { toast(e.message, 'danger'); return null; }
}

export async function gameView(el, _p, ctx) {
  const me = state.me, p = state.perms;
  // Solo se esconden los botones dentro de la ventanita flotante (iframe / Picture-in-Picture) y en el móvil.
  const embedded = window.self !== window.top || matchMedia('(display-mode: picture-in-picture)').matches || (matchMedia('(pointer: coarse)').matches && window.innerWidth <= 820);
  const quick = [
    ...(me.erlc || p.admin ? [mapService() ? ['erlc/mapa', 'MDT', 'map', '#4ade80'] : ['gps', 'GPS', 'map', '#4ade80']] : []),
    ['mensajes', 'Mensajes', 'message', '#34d399'],
    ['112', '112', 'alert', '#f87171'],
    ['dni', 'DNI', 'card', '#7c9bff'],
    ['multas', 'Multas', 'file', '#fbbf24'],
    ['banco', 'Banco', 'wallet', '#22c55e'],
    ...(p.police ? [['policia', 'Policía', 'shield', '#3b82f6']] : []),
    ...(p.emergency ? [['emergencias', 'Emergencias', 'flame', '#ef4444']] : []),
    ...(p.tow ? [['taller', 'Taller', 'truck', '#a78bfa']] : []),
    ...(p.joint ? [['conjunta', 'Radio', 'radio', '#2dd4bf']] : []),
    ...(me.erlc || p.admin ? [['servidor', 'Servidor', 'gamepad', '#818cf8']] : []),
  ];
  el.innerHTML = html`
    <div class="gm">
      <div class="gm-hero">
        <div class="gm-kicker">${icon('sparkles', 'i-sm')} Modo juego</div>
        <h1>La ${deviceName()} encima de ER:LC</h1>
        <p>Un botón pequeño encima de Roblox: lo pulsas y se abre la ${deviceName()} a pantalla completa (DNI, multas, banco...); lo vuelves a pulsar y se cierra.</p>
        ${embedded ? '' : html`<div class="gm-actions">
          <a class="btn btn-primary btn-lg" id="gm-dl" href="${MY_DOWNLOAD}">${icon('download')} Descargar el botón para ER:LC (Windows)</a>
          <button class="btn btn-lg" id="gm-bubble">${icon('sparkles')} Botón en el navegador</button>
          <button class="btn btn-lg" id="gm-float">${icon('phone')} ${deviceName()} en ventana pequeña</button>
          <button class="btn btn-lg" id="gm-install">${icon('package')} Instalar como app</button>
        </div>`}
      </div>
      ${embedded ? '' : html`<div class="card gm-dlcard">
        <div class="card-head"><h2>${icon('gamepad')} El botón dentro de ER:LC, para todos</h2></div>
        <ol class="cx-steps">
          <li><span class="cx-n">1</span><div><b>Descarga el botón</b><span>Pulsa <b>Descargar el botón para ER:LC</b>. Es un archivo pequeño de Castelldefels RP, hecho para tu cuenta: la ${deviceName()} se abre ya con tu sesión, sin volver a entrar con Discord. No hay que instalar nada. <b>Es solo tuyo: no lo pases a nadie</b> (cada uno lo descarga desde su ${deviceName()}).</span></div></li>
          <li><span class="cx-n">2</span><div><b>Ábrelo con doble clic</b><span>Si Windows avisa («Windows protegió su PC»), pulsa <b>Más información</b> → <b>Ejecutar de todas formas</b>. Solo hace falta una vez: después arranca solo con Windows.</span></div></li>
          <li><span class="cx-n">3</span><div><b>Entra en ER:LC</b><span>Sale un botón redondo encima del juego. Clic: se abre tu ${deviceName()} a pantalla completa. Otro clic: se cierra y vuelves a jugar. Arrástralo donde quieras; clic derecho para opciones.</span></div></li>
        </ol>
        <p class="hint">Se abre en tu navegador de siempre (Chrome, Edge o Brave) y entra solo con tu cuenta: tu DNI, banco y todo lo demás siguen ahí. Si ya tenías el botón, descárgalo otra vez y ábrelo: sustituye al anterior. Funciona en PC con Windows 10/11; en el móvil, abre la web al lado.</p>
        ${p.admin || p.owner || p.mainOwner ? html`<div class="gm-actions">
          <button class="btn" id="gm-copy">${icon('copy')} Copiar enlace de descarga (para Discord)</button>
          ${me.erlc ? html`<button class="btn" id="gm-announce">${icon('megaphone')} Avisar a todos en ER:LC</button>` : ''}
        </div>` : ''}
      </div>`}
      <div class="gm-me card" id="gm-me"><div class="skeleton-line"></div></div>
      ${p.police || p.emergency || p.hospital ? html`<button class="btn-panic-big" id="gm-panic">${icon('alert')}<span><b>BOTÓN DE PÁNICO</b><small>Avisa al momento a policía, sanitarios y hospital con tu posición</small></span></button>` : ''}
      <div class="gm-apps">${quick.map(([path, label, ic, c]) => html`<button class="gm-app" data-go="${path}" style="--c:${c}"><span>${icon(ic)}</span>${label}</button>`)}</div>
      <div class="card gm-calls" id="gm-calls" hidden></div>
      ${embedded ? '' : html`<div class="card gm-guide">
        <div class="card-head"><h2>${icon('list')} Cómo tenerla encima del juego</h2></div>
        <ol class="cx-steps">
          <li><span class="cx-n">1</span><div><b>${icon('sparkles', 'i-sm')} Botón en el navegador (sin descargar)</b><span>Pulsa <b>Botón en el navegador</b> en Chrome o Edge: sale un botón pequeño que se queda <b>siempre encima</b>, también encima de Roblox. Arrástralo a una esquina. Al pulsarlo se abre la ${deviceName()} a <b>pantalla completa</b>; al pulsarlo otra vez, se cierra y vuelves al juego. La tablet te lo ofrece sola al entrar en ER:LC (a los servicios con la Tablet y a los civiles con la PDA).</span></div></li>
          <li><span class="cx-n">2</span><div><b>${icon('gamepad', 'i-sm')} Roblox en ventana</b><span>Si Roblox está en pantalla completa y la tapa, pulsa <b>F11</b> en Roblox para ponerlo en ventana grande.</span></div></li>
          <li><span class="cx-n">3</span><div><b>${icon('package', 'i-sm')} Como app</b><span><b>Instalar como app</b> la deja en el escritorio con su propia ventana. En Windows, con PowerToys, <b>Win + Ctrl + T</b> la deja siempre visible.</span></div></li>
          <li><span class="cx-n">4</span><div><b>${icon('phone', 'i-sm')} En el móvil</b><span>Abre <b>${location.host}</b> en el móvil y ponlo al lado del teclado: va igual.</span></div></li>
        </ol>
        <p class="hint">ER:LC no deja meter pantallas de fuera dentro del propio juego (ni con pases): por eso la tablet va encima, como las CAD y MDT externos que ves en los vídeos.</p>
      </div>`}
    </div>`;

  el.querySelector('#gm-panic')?.addEventListener('click', () => pressPanic());
  el.querySelector('#gm-float')?.addEventListener('click', () => openFloating());
  el.querySelector('#gm-bubble')?.addEventListener('click', () => openBubble());
  el.querySelector('#gm-dl')?.addEventListener('click', () => toast('Ábrelo con doble clic. Si Windows avisa: «Más información» → «Ejecutar de todas formas».', 'info', { iconName: 'download', duration: 9000 }));
  el.querySelector('#gm-copy')?.addEventListener('click', async () => {
    const link = `${location.origin}${DOWNLOAD}`;
    try { await navigator.clipboard.writeText(`📱 Botón de la PDA/Tablet para ER:LC (Windows): ${link}\nDoble clic y listo: sale encima del juego.`); toast('Enlace copiado: pégalo en Discord.', 'success'); }
    catch { toast(link, 'info', { duration: 12000 }); }
  });
  el.querySelector('#gm-announce')?.addEventListener('click', async (e) => {
    const btn = e.currentTarget; btn.disabled = true;
    try { afterCommand(await post('/erlc/command', { command: ':m PDA y Tablet de Castelldefels RP: descarga el boton en la web del servidor (Modo juego) y te sale encima del juego.' }), 'El aviso para todos', 'Aviso enviado a todos en ER:LC.'); }
    catch (err) { toast(err.message, 'error'); } finally { btn.disabled = false; }
  });
  el.querySelector('#gm-install')?.addEventListener('click', async () => {
    if (installEvt) { installEvt.prompt(); const r = await installEvt.userChoice.catch(() => null); if (r?.outcome === 'accepted') toast('¡Tablet instalada!', 'success'); installEvt = null; return; }
    toast('En Chrome o Edge: menú ⋮ → «Enviar, guardar y compartir» → «Instalar página como aplicación». En el móvil: «Añadir a pantalla de inicio».', 'info', { duration: 9000 });
  });

  const box = el.querySelector('#gm-me'), calls = el.querySelector('#gm-calls');
  const load = async () => {
    if (!me.erlc) {
      box.innerHTML = String(html`<div class="gm-status off">${icon('gamepad')}<div><b>Servidor de ER:LC sin conectar</b><span>${p.admin ? 'Conéctalo en «Conectar ER:LC».' : 'Cuando un moderador lo conecte verás aquí dónde estás.'}</span></div></div>`);
      return;
    }
    let d;
    try { d = await api('/erlc/map'); } catch { return; }
    if (!d.ok) { box.innerHTML = String(html`<div class="gm-status off">${icon('alert')}<div><b>${d.code === 'offline' ? 'Servidor apagado' : 'Sin conexión con ER:LC'}</b><span>${d.error || ''}</span></div></div>`); return; }
    const mine = d.players.find((x) => x.me);
    box.innerHTML = String(mine
      ? html`<div class="gm-status" style="--c:${mine.teamColor}"><span class="gm-ico">${icon(TEAM_ICON[mine.team] || 'user')}</span>
          <div class="grow"><b><span class="live-dot"></span> En el juego · ${mine.teamName}${mine.callsign ? ` · ${mine.callsign}` : ''}</b>
          <span>${icon('pin', 'i-sm')} ${mine.hasLocation ? `${mine.street || 'Sin calle'}${mine.postal ? ` · CP ${mine.postal}` : ''}` : 'Cargando posición...'}</span></div>
          ${mine.wantedStars ? html`<em class="gm-wanted">${'★'.repeat(Math.min(5, mine.wantedStars))}</em>` : ''}</div>`
      : html`<div class="gm-status off">${icon('gamepad')}<div><b>No estás en el servidor</b><span>${me.roblox ? `Entra en ER:LC con @${me.roblox}: el código del servidor está en Inicio.` : 'Pon tu usuario de Roblox en el DNI para que la tablet te encuentre.'}</span></div></div>`);
    if (d.full && d.calls.length) {
      calls.hidden = false;
      calls.innerHTML = String(html`<div class="card-head"><h2>${icon('bell')} Llamadas al 112 del juego</h2><button class="btn btn-sm" data-go="erlc/mapa">${icon('map', 'i-sm')} Ver en el mapa</button></div>
        ${d.calls.slice(0, 4).map((c) => html`<div class="gm-call" style="--c:${c.teamColor}"><b>${c.number ?? ''}</b><div class="grow"><span>${c.description || 'Sin descripción'}</span><small>${c.where || ''}${c.at ? ` · ${timeAgo(c.at)}` : ''}${c.teamName ? ` · ${c.teamName}` : ''}</small></div></div>`)}`);
    } else calls.hidden = true;
  };
  await load();
  const timer = setInterval(() => { if (!document.hidden) load(); }, 3000);
  ctx.cleanup = () => clearInterval(timer);
}
