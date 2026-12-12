// Modo juego: la tablet en pequeño para tenerla encima de ER:LC mientras juegas.
// ER:LC (de Police Roleplay Community) no deja meter pantallas propias dentro del juego, así que la
// tablet se pone ENCIMA: ventana flotante siempre visible (Picture-in-Picture de documentos, en
// Chrome y Edge), ventana pequeña, app instalada o el móvil al lado.
import { state, api } from '../api.js';
import { html, icon, toast, timeAgo } from '../ui.js';

const TEAM_ICON = { Civilian: 'user', Police: 'shield', Sheriff: 'star', Fire: 'flame', DOT: 'wrench', Jail: 'lock' };
const W = 420, H = 760;
let installEvt = null;
window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); installEvt = e; });

/** Abre la tablet en una ventana flotante que se queda encima de todo (o en una ventana pequeña). */
export async function openFloating() {
  const url = `${location.origin}/#/juego`;
  if ('documentPictureInPicture' in window) {
    try {
      const pip = await window.documentPictureInPicture.requestWindow({ width: W, height: H });
      pip.document.title = 'Tablet · Castelldefels RP';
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

export async function gameView(el, _p, ctx) {
  const me = state.me, p = state.perms;
  const embedded = window.self !== window.top || window.opener || matchMedia('(display-mode: standalone), (display-mode: picture-in-picture)').matches || window.innerWidth <= 520;
  const quick = [
    ...(me.erlc || p.mainOwner ? [['erlc/mapa', 'Mapa', 'map', '#4ade80']] : []),
    ['mensajes', 'Mensajes', 'message', '#34d399'],
    ['112', '112', 'alert', '#f87171'],
    ['dni', 'DNI', 'card', '#7c9bff'],
    ['multas', 'Multas', 'file', '#fbbf24'],
    ['banco', 'Banco', 'wallet', '#22c55e'],
    ...(p.police ? [['policia', 'Policía', 'shield', '#3b82f6']] : []),
    ...(p.emergency ? [['emergencias', 'Emergencias', 'flame', '#ef4444']] : []),
    ...(p.tow ? [['taller', 'Taller', 'truck', '#a78bfa']] : []),
    ...(p.joint ? [['conjunta', 'Radio', 'radio', '#2dd4bf']] : []),
    ...(me.erlc || p.mainOwner ? [['servidor', 'Servidor', 'gamepad', '#818cf8']] : []),
  ];
  el.innerHTML = html`
    <div class="gm">
      <div class="gm-hero">
        <div class="gm-kicker">${icon('sparkles', 'i-sm')} Modo juego</div>
        <h1>La tablet encima de ER:LC</h1>
        <p>Ábrela flotante y juega con ella siempre a mano: mapa, avisos, mensajes y tu servicio.</p>
        ${embedded ? '' : html`<div class="gm-actions">
          <button class="btn btn-primary btn-lg" id="gm-float">${icon('sparkles')} Abrir tablet flotante</button>
          <button class="btn btn-lg" id="gm-install">${icon('package')} Instalar como app</button>
        </div>`}
      </div>
      <div class="gm-me card" id="gm-me"><div class="skeleton-line"></div></div>
      <div class="gm-apps">${quick.map(([path, label, ic, c]) => html`<button class="gm-app" data-go="${path}" style="--c:${c}"><span>${icon(ic)}</span>${label}</button>`)}</div>
      <div class="card gm-calls" id="gm-calls" hidden></div>
      ${embedded ? '' : html`<div class="card gm-guide">
        <div class="card-head"><h2>${icon('list')} Cómo tenerla encima del juego</h2></div>
        <ol class="cx-steps">
          <li><span class="cx-n">1</span><div><b>${icon('sparkles', 'i-sm')} Tablet flotante (lo mejor)</b><span>Pulsa <b>Abrir tablet flotante</b> en Chrome o Edge: sale una ventanita que se queda <b>siempre encima</b>, también encima de Roblox. Arrástrala a una esquina.</span></div></li>
          <li><span class="cx-n">2</span><div><b>${icon('gamepad', 'i-sm')} Roblox en ventana</b><span>Si Roblox está en pantalla completa y la tapa, pulsa <b>F11</b> en Roblox para ponerlo en ventana grande.</span></div></li>
          <li><span class="cx-n">3</span><div><b>${icon('package', 'i-sm')} Como app</b><span><b>Instalar como app</b> la deja en el escritorio con su propia ventana. En Windows, con PowerToys, <b>Win + Ctrl + T</b> la deja siempre visible.</span></div></li>
          <li><span class="cx-n">4</span><div><b>${icon('phone', 'i-sm')} En el móvil</b><span>Abre <b>${location.host}</b> en el móvil y ponlo al lado del teclado: va igual.</span></div></li>
        </ol>
        <p class="hint">ER:LC no deja meter pantallas de fuera dentro del propio juego (ni con pases): por eso la tablet va encima, como las CAD y MDT externos que ves en los vídeos.</p>
      </div>`}
    </div>`;

  el.querySelector('#gm-float')?.addEventListener('click', () => openFloating());
  el.querySelector('#gm-install')?.addEventListener('click', async () => {
    if (installEvt) { installEvt.prompt(); const r = await installEvt.userChoice.catch(() => null); if (r?.outcome === 'accepted') toast('¡Tablet instalada!', 'success'); installEvt = null; return; }
    toast('En Chrome o Edge: menú ⋮ → «Enviar, guardar y compartir» → «Instalar página como aplicación». En el móvil: «Añadir a pantalla de inicio».', 'info', { duration: 9000 });
  });

  const box = el.querySelector('#gm-me'), calls = el.querySelector('#gm-calls');
  const load = async () => {
    if (!me.erlc) {
      box.innerHTML = String(html`<div class="gm-status off">${icon('gamepad')}<div><b>Servidor de ER:LC sin conectar</b><span>${p.mainOwner ? 'Conéctalo en «Conectar ER:LC».' : 'Cuando el dueño lo conecte verás aquí dónde estás.'}</span></div></div>`);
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
      calls.innerHTML = String(html`<div class="card-head"><h2>${icon('bell')} Llamadas al 911 del juego</h2><button class="btn btn-sm" data-go="erlc/mapa">${icon('map', 'i-sm')} Ver en el mapa</button></div>
        ${d.calls.slice(0, 4).map((c) => html`<div class="gm-call" style="--c:${c.teamColor}"><b>${c.number ?? ''}</b><div class="grow"><span>${c.description || 'Sin descripción'}</span><small>${c.where || ''}${c.at ? ` · ${timeAgo(c.at)}` : ''}${c.teamName ? ` · ${c.teamName}` : ''}</small></div></div>`)}`);
    } else calls.hidden = true;
  };
  await load();
  const timer = setInterval(() => { if (!document.hidden) load(); }, 10000);
  ctx.cleanup = () => clearInterval(timer);
}
