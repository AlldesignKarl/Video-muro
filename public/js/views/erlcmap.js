// MDT de ER:LC (servicios) y GPS (civiles): el mapa oficial de Liberty County con cada jugador en directo, las llamadas al 112
// del juego y la lista de unidades. Pensado para tenerlo abierto al lado del juego.
//
// Coordenadas: cada jugador va en el píxel (X, Z) de la imagen oficial, contando desde la esquina de
// arriba a la izquierda (1 unidad = 1 píxel). Se coloca en porcentaje del tamaño real de la imagen.
import { state, api } from '../api.js';
import { html, icon, emptyState, loading, timeAgo, debounce, toast, modal } from '../ui.js';
import { post } from '../api.js';
import { pressPanic } from './game.js';
import { notConnected, manualCommand } from './erlc.js';

const TEAM_ICON = { Civilian: 'user', Police: 'shield', Sheriff: 'star', Fire: 'flame', DOT: 'wrench', Jail: 'lock' };
const LIVE_MS = 1500; // cada cuánto se refresca el mapa (y lo que tarda un punto en llegar a su sitio nuevo)
const STAGE = 1000; // ancho interno del lienzo (px CSS) antes del zoom
const SEASONS = { fall: ['Otoño', 'sun'], snow: ['Invierno', 'sparkles'], spring: ['Primavera', 'heart'], summer: ['Verano', 'sun'] };
const PREF = 'crp_map_prefs';
const prefs = () => { try { return { season: 'fall', postals: true, ...JSON.parse(localStorage.getItem(PREF) || '{}') }; } catch { return { season: 'fall', postals: true }; } };
const savePrefs = (p) => { try { localStorage.setItem(PREF, JSON.stringify(p)); } catch { /* sin almacenamiento */ } };


/** El mapa dentro de una zona de servicio (Zona Policial, Emergencias, Grúa, Hospital), bajo sus pestañas. */
export const zoneMap = (header) => async (el, p, ctx) => {
  el.innerHTML = html`${header()}<div class="zone-map"></div>`;
  await mapView(el.querySelector('.zone-map'), p, ctx);
};

export async function mapView(el, _p, ctx) {
  el.innerHTML = loading();
  let d = await api('/erlc/map');
  const P = prefs();
  let team = '', filter = '', tab = 'units', selected = null;
  let trail = null; // { name, points } del jugador seleccionado
  const SERVICE_TEAMS = ['Police', 'Sheriff', 'Fire', 'DOT'];
  let k = 1, tx = 0, ty = 0; // zoom y desplazamiento
  let fitted = false;
  // Los civiles tienen su GPS: solo se ven a sí mismos (el servidor no les manda a nadie más ni las llamadas).
  const gps = !d.full;
  const TITLE = gps ? 'GPS · Mi ubicación' : 'MDT · Mapa en directo';

  const MW = () => d.map?.width || 4096, MH = () => d.map?.height || 4096;
  const SH = () => Math.round(STAGE * MH() / MW()); // alto del lienzo
  const px = (x) => (Number(x) / MW()) * 100, py = (z) => (Number(z) / MH()) * 100;
  const seasons = () => (d.map?.seasons?.length ? d.map.seasons : ['fall', 'snow']);
  if (!seasons().includes(P.season)) P.season = seasons()[0];
  const mapUrl = () => `${d.mapsBase}/${P.season}_${P.postals ? 'postals' : 'blank'}.png`;

  const shell = () => {
    if (!d.configured) { el.innerHTML = html`<div class="page-head"><div><h1>${TITLE}</h1><p>El servidor de ER:LC en el mapa</p></div></div>${notConnected()}`; return false; }
    el.innerHTML = html`
      <div class="mp-head">
        <div class="mp-title"><span class="mp-ico">${icon('map')}</span><div><h1>${TITLE}</h1><p id="mp-sub"></p></div></div>
        <div class="mp-tools">
          <div class="mseg" id="mp-season">${seasons().map((k) => html`<button class="${P.season === k ? 'on' : ''}" data-s="${k}">${icon((SEASONS[k] || ['', 'map'])[1], 'i-sm')} ${(SEASONS[k] || [k])[0]}</button>`)}</div>
          <button class="btn btn-sm ${P.postals ? 'on' : ''}" id="mp-postals">${icon('layers', 'i-sm')} Códigos postales</button>
          ${d.canPanic ? html`<button class="btn btn-sm btn-panic" id="mp-panic">${icon('alert', 'i-sm')} PÁNICO</button>` : ''}
        </div>
      </div>
      <div class="mp-layout">
        <div class="mp-wrap" id="mp-wrap">
          <div class="mp-stage loadimg" id="mp-stage" style="width:${MW()}px;height:${MH()}px;background-size:${Math.round(50 * MW() / STAGE)}px ${Math.round(50 * MW() / STAGE)}px">
            <img class="mp-img" id="mp-img" alt="Mapa de Liberty County" draggable="false" src="${mapUrl()}">
            <div class="mp-noimg">${icon('map')}<b>No se pudo cargar el mapa oficial</b><span>Los puntos siguen siendo correctos.</span></div>
            <div class="mp-loading"><span class="mp-spin"></span><b>Cargando el mapa oficial...</b><span>La primera vez tarda un poco (es muy grande).</span></div>
            <svg class="mp-trail" id="mp-trail" viewBox="0 0 ${MW()} ${MH()}" preserveAspectRatio="none"></svg>
            <div class="mp-layer" id="mp-layer"></div>
          </div>
          <div class="mp-zoom">
            <button class="icon-btn" id="mp-in" title="Acercar">${icon('plus')}</button>
            <button class="icon-btn" id="mp-out" title="Alejar">${icon('minus')}</button>
            <button class="icon-btn" id="mp-fit" title="Ver todo">${icon('grid')}</button>
            <button class="icon-btn" id="mp-me" title="Dónde estoy">${icon('target')}</button>
          </div>
          <div class="mp-legend" id="mp-legend"></div>
          <div class="mp-card" id="mp-card" hidden></div>
          <div class="mp-msg" id="mp-msg" hidden></div>
        </div>
        <aside class="mp-side card">
          <div id="mp-panics"></div>
          ${gps ? html`<div id="mp-gps"></div>` : ''}
          <div class="mseg mseg-full" id="mp-tabs" ${gps ? 'hidden' : ''}>
            <button data-t="units" class="on">${icon('users', 'i-sm')} Unidades</button>
            ${d.full ? html`<button data-t="calls">${icon('bell', 'i-sm')} Llamadas <em id="mp-ncalls"></em></button>` : ''}
          </div>
          <div class="input-icon mt" id="mp-search">${icon('search')}<input class="input" id="mp-q" placeholder="Buscar jugador, nombre de rol, calle o indicativo..."></div>
          <div class="chips mt" id="mp-teams"></div>
          <div class="mp-list" id="mp-list"></div>
        </aside>
      </div>`;
    return true;
  };

  /* ---------- zoom y arrastre ---------- */
  const wrap = () => el.querySelector('#mp-wrap');
  const apply = () => {
    const st = el.querySelector('#mp-stage'); if (!st) return;
    // El lienzo mide lo mismo que la imagen oficial (píxeles reales): así al acercar se ve nítido.
    const s = k * STAGE / MW();
    st.style.transform = `translate(${tx}px, ${ty}px) scale(${s})`;
    st.style.setProperty('--k', s);
  };
  const clampView = () => {
    const w = wrap(); if (!w) return;
    const W = w.clientWidth, H = w.clientHeight, SW = STAGE * k, SHh = SH() * k;
    const m = 80;
    tx = SW < W ? (W - SW) / 2 : Math.min(m, Math.max(W - SW - m, tx));
    ty = SHh < H ? (H - SHh) / 2 : Math.min(m, Math.max(H - SHh - m, ty));
  };
  // Como mucho, 2 píxeles de pantalla por cada píxel del mapa oficial (más allá la imagen no tiene más detalle).
  const maxK = () => Math.max(4, (2 * MW()) / STAGE);
  const fit = () => { const w = wrap(); if (!w) return; k = Math.min(w.clientWidth / STAGE, w.clientHeight / SH()); tx = 0; ty = 0; clampView(); apply(); };
  const zoomAt = (factor, cx, cy) => {
    const w = wrap(); const min = Math.min(w.clientWidth / STAGE, w.clientHeight / SH()) * 0.9;
    const nk = Math.min(maxK(), Math.max(min, k * factor));
    tx = cx - (cx - tx) * (nk / k); ty = cy - (cy - ty) * (nk / k); k = nk;
    clampView(); apply();
  };
  const centerOn = (x, z, zoom = Math.max(k, 2.2)) => {
    const w = wrap();
    k = Math.min(maxK(), zoom);
    const cx = (px(x) / 100) * STAGE * k, cy = (py(z) / 100) * SH() * k;
    tx = w.clientWidth / 2 - cx; ty = w.clientHeight / 2 - cy;
    clampView(); apply();
  };
  const bindPan = () => {
    const w = wrap();
    const pts = new Map(); let last = null, pinch = null, moved = false, downOn = null;
    w.addEventListener('wheel', (e) => { e.preventDefault(); const r = w.getBoundingClientRect(); zoomAt(e.deltaY < 0 ? 1.2 : 1 / 1.2, e.clientX - r.left, e.clientY - r.top); }, { passive: false });
    w.addEventListener('pointerdown', (e) => {
      if (e.target.closest('.mp-zoom, .mp-card, .mp-legend')) return;
      pts.set(e.pointerId, { x: e.clientX, y: e.clientY }); moved = false; downOn = e.target;
      if (pts.size === 1) last = { x: e.clientX, y: e.clientY };
      if (pts.size === 2) { const [a, b] = [...pts.values()]; pinch = { dist: Math.hypot(a.x - b.x, a.y - b.y) }; }
      w.setPointerCapture?.(e.pointerId);
    });
    w.addEventListener('pointermove', (e) => {
      if (!pts.has(e.pointerId)) return;
      pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pts.size === 2 && pinch) {
        const [a, b] = [...pts.values()]; const dist = Math.hypot(a.x - b.x, a.y - b.y); const r = w.getBoundingClientRect();
        zoomAt(dist / pinch.dist, (a.x + b.x) / 2 - r.left, (a.y + b.y) / 2 - r.top); pinch.dist = dist; moved = true; return;
      }
      if (last) { const dx = e.clientX - last.x, dy = e.clientY - last.y; if (Math.abs(dx) + Math.abs(dy) > 3) moved = true; tx += dx; ty += dy; last = { x: e.clientX, y: e.clientY }; clampView(); apply(); }
    });
    const up = (e) => {
      pts.delete(e.pointerId); if (pts.size < 2) pinch = null;
      if (pts.size === 1) last = { ...[...pts.values()][0] }; else last = null;
      if (!moved && e.type === 'pointerup') {
        const t = downOn || e.target; downOn = null;
        const m = t.closest?.('[data-pl], [data-call], [data-panic]');
        if (m) select(m.dataset.pl ? { type: 'pl', id: m.dataset.pl } : m.dataset.panic ? { type: 'panic', id: m.dataset.panic } : { type: 'call', id: m.dataset.call }, false);
        else if (!t.closest?.('.mp-card, .mp-zoom, .mp-legend')) select(null);
      }
    };
    w.addEventListener('pointerup', up); w.addEventListener('pointercancel', up);
    el.querySelector('#mp-in').onclick = () => zoomAt(1.4, w.clientWidth / 2, w.clientHeight / 2);
    el.querySelector('#mp-out').onclick = () => zoomAt(1 / 1.4, w.clientWidth / 2, w.clientHeight / 2);
    el.querySelector('#mp-fit').onclick = fit;
    el.querySelector('#mp-me').onclick = () => {
      const me = (d.players || []).find((p) => p.me && p.hasLocation);
      if (me) { centerOn(me.x, me.z, 3); select({ type: 'pl', id: me.name }, false); } else showMsg(state.me.roblox ? `@${state.me.roblox} no está ahora en el servidor.` : 'Pon tu usuario de Roblox en el DNI para verte en el mapa.');
    };
  };
  let msgTimer = null;
  const showMsg = (t) => { const m = el.querySelector('#mp-msg'); m.textContent = t; m.hidden = false; clearTimeout(msgTimer); msgTimer = setTimeout(() => { m.hidden = true; }, 3500); };

  /* ---------- dibujar ---------- */
  const visible = () => (d.players || []).filter((p) => (!team || p.team === team) && (!filter || `${p.name} ${p.rpName || ''} ${p.callsign || ''} ${p.street || ''} ${p.postal || ''}`.toLowerCase().includes(filter)));

  // Los puntos no se vuelven a dibujar: se mueven (con una transición tan larga como el refresco),
  // así se ve a la gente desplazarse por el mapa en lugar de saltar.
  const drawMarkers = () => {
    const layer = el.querySelector('#mp-layer'); if (!layer) return;
    const ps = visible().filter((p) => p.hasLocation);
    const calls = (d.calls || []);
    const want = [
      ...(d.panics || []).filter((k) => k.x != null).map((k) => ({ key: `k:${k.id}`, x: k.x, z: k.z, html: String(html`<button class="mp-panic ${selected?.type === 'panic' && String(selected.id) === String(k.id) ? 'sel' : ''}" data-panic="${k.id}" title="Pánico · ${k.label}">
        <span class="mp-ring"></span><span class="mp-panic-dot">${icon('alert', 'i-sm')}</span><span class="mp-tag">PÁNICO · ${k.label}</span></button>`) })),
      ...calls.map((c) => ({ key: `c:${c.number}`, x: c.x, z: c.z, html: String(html`<button class="mp-call ${selected?.type === 'call' && String(selected.id) === String(c.number) ? 'sel' : ''}" data-call="${c.number}" style="--c:${c.teamColor}" title="Llamada ${c.number}">
        <span class="mp-ring"></span><span class="mp-call-dot">${icon('bell', 'i-sm')}</span></button>`) })),
      ...ps.map((p) => ({ key: `p:${p.name}`, x: p.x, z: p.z, html: String(html`<button class="mp-pin ${p.me ? 'me' : ''} ${p.wantedStars ? 'wanted' : ''} ${selected?.type === 'pl' && selected.id === p.name ? 'sel' : ''}" data-pl="${p.name}" style="--c:${p.teamColor}">
        <span class="mp-dot">${icon(TEAM_ICON[p.team] || 'user', 'i-sm')}</span>
        <span class="mp-tag">${p.callsign || p.rpName || p.name}</span></button>`) })),
    ];
    const have = new Map([...layer.children].map((n) => [n.dataset.k, n]));
    const keep = new Set();
    for (const w of want) {
      keep.add(w.key);
      let n = have.get(w.key);
      if (!n || n.dataset.h !== w.html) {
        const t = document.createElement('template'); t.innerHTML = w.html.trim();
        const fresh = t.content.firstElementChild; fresh.dataset.k = w.key; fresh.dataset.h = w.html;
        if (n) { fresh.style.left = n.style.left; fresh.style.top = n.style.top; n.replaceWith(fresh); } else { fresh.classList.add('mp-new'); layer.append(fresh); }
        n = fresh;
      }
      const l = `${px(w.x)}%`, t2 = `${py(w.z)}%`;
      if (n.style.left !== l || n.style.top !== t2) {
        // Un salto grande (teletransporte, entrar en el servidor) no se anima.
        const far = n.classList.contains('mp-new') || Math.abs(parseFloat(n.style.left) - px(w.x)) > 8 || Math.abs(parseFloat(n.style.top) - py(w.z)) > 8;
        if (far) n.classList.add('mp-jump');
        n.style.left = l; n.style.top = t2;
        if (far) requestAnimationFrame(() => requestAnimationFrame(() => n.classList.remove('mp-jump', 'mp-new')));
      }
    }
    for (const [k, n] of have) if (!keep.has(k)) n.remove();
  };

  const teamsOf = () => {
    const t = {};
    for (const p of d.players || []) { t[p.team] ||= { key: p.team, name: p.teamName, color: p.teamColor, n: 0 }; t[p.team].n++; }
    return Object.values(t).sort((a, b) => b.n - a.n);
  };

  const drawSide = () => {
    const sub = el.querySelector('#mp-sub');
    if (sub) sub.innerHTML = d.ok ? String(gps ? html`<span class="live-dot"></span> Tu posición en <b>${d.server.name}</b> · ${d.stale ? 'sin actualizar' : 'actualizado'} ${timeAgo(d.updatedAt)}` : html`<span class="live-dot"></span> <b>${d.server.name}</b> · ${d.server.current}/${d.server.max || '—'} jugando · ${d.stale ? 'sin actualizar' : 'actualizado'} ${timeAgo(d.updatedAt)}`) : String(html`${icon('alert', 'i-sm')} ${d.error || 'Sin conexión con ER:LC'}`);
    if (gps) { drawGps(); return; }
    const nc = el.querySelector('#mp-ncalls'); if (nc) nc.textContent = d.calls?.length ? String(d.calls.length) : '';
    const pb = el.querySelector('#mp-panics');
    if (pb) pb.innerHTML = String(html`${(d.panics || []).map((k) => html`<div class="mp-panicrow" data-panic="${k.id}">
      <span class="mp-panicico">${icon('alert')}</span><div class="grow"><b>PÁNICO · ${k.label}</b><span>${k.street ? html`${k.street}${k.postal ? ` · CP ${k.postal}` : ''}` : 'Sin posición del juego'} · ${timeAgo(k.createdAt)}</span></div>
      <button class="btn btn-sm" data-resolve="${k.id}">${icon('check', 'i-sm')} Resuelto</button></div>`)}`);
    el.querySelectorAll('#mp-tabs [data-t]').forEach((b) => b.classList.toggle('on', b.dataset.t === tab));
    el.querySelector('#mp-search').hidden = tab !== 'units';
    const teamsBox = el.querySelector('#mp-teams'); teamsBox.hidden = tab !== 'units';
    const ts = teamsOf();
    teamsBox.innerHTML = String(html`<button class="chip ${!team ? 'on' : ''}" data-tm="">Todos <em>${(d.players || []).length}</em></button>${ts.map((t) => html`<button class="chip ${team === t.key ? 'on' : ''}" data-tm="${t.key}" style="--c:${t.color}">${icon(TEAM_ICON[t.key] || 'user', 'i-sm')} ${t.name} <em>${t.n}</em></button>`)}`);
    const legend = el.querySelector('#mp-legend');
    legend.innerHTML = String(html`${ts.map((t) => html`<span style="--c:${t.color}"><i></i>${t.name} ${t.n}</span>`)}${d.calls?.length ? html`<span style="--c:#ef4444"><i class="sq"></i>Llamadas ${d.calls.length}</span>` : ''}`);
    legend.hidden = !ts.length;
    const list = el.querySelector('#mp-list');
    if (!d.ok) { list.innerHTML = String(html`<div class="erlc-off err"><div class="eo-ico">${icon('alert')}</div><div class="grow"><b>${d.code === 'offline' ? 'Servidor apagado' : 'Sin conexión con ER:LC'}</b><span>${d.error || ''}</span></div></div>`); return; }
    if (tab === 'calls') {
      list.innerHTML = String(html`${d.calls?.length ? d.calls.map((c) => html`<button class="mp-row ${selected?.type === 'call' && String(selected.id) === String(c.number) ? 'sel' : ''}" data-call="${c.number}" style="--c:${c.teamColor}">
        <span class="mp-row-ico call">${icon('bell', 'i-sm')}</span>
        <div class="grow"><b>Llamada ${c.number ?? ''}${c.teamName ? ` · ${c.teamName}` : ''}</b><span>${c.description || 'Sin descripción'}</span><small>${c.where || ''}${c.at ? ` · ${timeAgo(c.at)}` : ''}${c.units ? ` · ${c.units} en camino` : ' · sin unidades'}</small>${c.assigned ? html`<small class="mp-asg">${icon('users', 'i-sm')} ${c.assigned.units.join(', ')}</small>` : ''}</div></button>`)
        : html`<div class="mp-none">${icon('bell')}<b>Sin llamadas al 112</b><span>Cuando alguien llame dentro del juego aparecerá aquí y en el mapa.</span></div>`}`);
    } else {
      const ps = visible();
      list.innerHTML = String(html`${ps.length ? ps.map((p) => html`<button class="mp-row ${p.hasLocation ? '' : 'noloc'} ${selected?.type === 'pl' && selected.id === p.name ? 'sel' : ''}" data-pl="${p.name}" style="--c:${p.teamColor}">
        <span class="mp-row-ico">${p.avatar ? html`<img src="${p.avatar}" alt="" referrerpolicy="no-referrer">` : icon(TEAM_ICON[p.team] || 'user', 'i-sm')}</span>
        <div class="grow"><b>${p.callsign ? html`<em class="mp-cs">${p.callsign}</em> ` : ''}${p.rpName || p.name}${p.me ? ' (tú)' : ''}</b><span>@${p.name} · ${p.teamName}</span>
        <small>${p.hasLocation ? html`${icon('pin', 'i-sm')} ${p.street || 'Sin calle'}${p.postal ? ` · CP ${p.postal}` : ''}` : 'Sin posición'}</small></div>
        ${p.wantedStars ? html`<span class="mp-stars">${'★'.repeat(Math.min(5, p.wantedStars))}</span>` : ''}</button>`)
        : (d.players || []).length ? emptyState('search', 'Nadie con ese filtro', 'Prueba con otro.')
        : html`<div class="mp-none">${icon('users')}<b>${d.full ? 'El servidor está vacío' : 'No estás en el servidor'}</b><span>${d.full ? 'Cuando entre gente aparecerá en el mapa.' : 'Entra en ER:LC con tu usuario de Roblox del DNI para verte en el mapa.'}</span></div>`}`);
    }
    if (d.withoutLocation && tab === 'units') list.insertAdjacentHTML('afterbegin', String(html`<p class="hint mp-hint">${d.withoutLocation} jugador(es) sin posición: ER:LC aún no la manda (cargando o en el menú).</p>`));
  };

  // GPS de los civiles: dónde estás tú y nada más.
  const drawGps = () => {
    ['#mp-search', '#mp-teams', '#mp-list'].forEach((q) => { const n = el.querySelector(q); if (n) n.hidden = true; });
    el.querySelector('#mp-legend').hidden = true;
    const box = el.querySelector('#mp-gps');
    if (!d.ok) { box.innerHTML = String(html`<div class="erlc-off err"><div class="eo-ico">${icon('alert')}</div><div class="grow"><b>${d.code === 'offline' ? 'Servidor apagado' : 'Sin conexión con ER:LC'}</b><span>${d.error || ''}</span></div></div>`); return; }
    const me = (d.players || []).find((p) => p.me);
    box.innerHTML = String(html`
      <div class="gps-me" style="--c:${me?.teamColor || '#4ade80'}">
        <span class="gps-ico">${icon(me ? (TEAM_ICON[me.team] || 'user') : 'map')}</span>
        ${me ? html`<div class="grow"><small>Estás en</small>
            <b>${me.hasLocation ? html`${me.building ? `${me.building} ` : ''}${me.street || 'Sin calle'}` : 'Cargando tu posición...'}</b>
            <span>${me.postal ? html`Código postal <b>${me.postal}</b> · ` : ''}${me.teamName}</span></div>`
          : html`<div class="grow"><b>No estás en el servidor</b><span>${state.me.roblox ? `Entra en ER:LC con @${state.me.roblox} y aparecerás aquí.` : 'Pon tu usuario de Roblox en el DNI para verte en el GPS.'}</span></div>`}
      </div>
      ${me?.vehicles?.length ? html`<div class="mp-veh mt">${me.vehicles.map((v) => html`<span>${icon('car', 'i-sm')} ${v.name}${v.color ? html` <i style="background:${v.color}" title="${v.colorName || ''}"></i>` : ''}</span>`)}</div>` : ''}
      ${me?.hasLocation ? html`<button class="btn btn-primary btn-block mt" id="gps-center">${icon('target', 'i-sm')} Centrar en mí</button>` : ''}
      <p class="hint mt">${icon('lock', 'i-sm')} En tu GPS solo apareces tú. Nadie más ve dónde estás desde aquí.</p>`);
    box.querySelector('#gps-center')?.addEventListener('click', () => { centerOn(me.x, me.z, Math.max(k, 3)); });
  };

  const drawCard = () => {
    const card = el.querySelector('#mp-card'); if (!card) return;
    if (!selected) { card.hidden = true; return; }
    if (selected.type === 'pl') {
      const p = (d.players || []).find((x) => x.name === selected.id);
      if (!p) { card.hidden = true; return; }
      card.style.setProperty('--c', p.teamColor);
      card.innerHTML = String(html`<button class="icon-btn mp-x" data-close>${icon('x')}</button>
        <div class="mp-card-head"><span class="mp-card-ava">${p.avatar ? html`<img src="${p.avatar}" alt="" referrerpolicy="no-referrer">` : icon(TEAM_ICON[p.team] || 'user')}</span>
        <div><b>${p.rpName || p.name}</b><span>@${p.name}</span></div></div>
        <div class="pl-tags"><span class="pl-team">${icon(TEAM_ICON[p.team] || 'user', 'i-sm')} ${p.teamName}</span>${p.callsign ? html`<span class="pl-tag">${p.callsign}</span>` : ''}${p.staff ? html`<span class="pl-tag staff">${icon('crown', 'i-sm')} ${p.staff}</span>` : ''}${p.wantedStars ? html`<span class="pl-tag warn">${'★'.repeat(Math.min(5, p.wantedStars))} Buscado</span>` : ''}</div>
        <div class="mp-addr">${icon('pin', 'i-sm')} ${p.hasLocation ? html`${p.building ? `${p.building} ` : ''}${p.street || 'Sin calle'}${p.postal ? html` · <b>CP ${p.postal}</b>` : ''}` : 'Sin posición ahora mismo'}</div>
        ${p.vehicles?.length ? html`<div class="mp-veh">${p.vehicles.map((v) => html`<span>${icon('car', 'i-sm')} ${v.name}${v.color ? html` <i style="background:${v.color}" title="${v.colorName || ''}"></i>` : ''}</span>`)}</div>` : ''}
        <div class="btn-row" style="margin:10px 0 0">
          <button class="btn btn-sm ${trail?.name === p.name ? 'on' : ''}" data-trail="${p.name}">${icon('map', 'i-sm')} ${trail?.name === p.name ? `Rastro: ${trail.points.length} puntos` : 'Ver rastro (10 min)'}</button>
          ${p.personId ? html`<button class="btn btn-sm" data-go="policia/persona/${p.personId}">${icon('file', 'i-sm')} Ficha policial</button>` : ''}</div>`);
    } else if (selected.type === 'call') {
      const c = (d.calls || []).find((x) => String(x.number) === String(selected.id));
      if (!c) { card.hidden = true; return; }
      card.style.setProperty('--c', c.teamColor);
      card.innerHTML = String(html`<button class="icon-btn mp-x" data-close>${icon('x')}</button>
        <div class="mp-card-head"><span class="mp-card-ava call">${icon('bell')}</span><div><b>Llamada ${c.number ?? ''}</b><span>${c.teamName || 'Emergencias'}${c.at ? ` · ${timeAgo(c.at)}` : ''}</span></div></div>
        <p class="mp-desc">${c.description || 'Sin descripción'}</p>
        <div class="mp-addr">${icon('pin', 'i-sm')} ${c.where || 'Sin dirección'}</div>
        <div class="hint">${c.units ? `${c.units} unidad(es) atendiendo en el juego` : 'Nadie la ha cogido todavía'}</div>
        ${c.assigned ? html`<div class="mp-asgbox">${icon('users', 'i-sm')} <span>Asignada a <b>${c.assigned.units.join(', ')}</b><small>por ${c.assigned.by} · ${timeAgo(c.assigned.at)}</small></span></div>` : ''}
        <button class="btn btn-sm btn-primary btn-block mt" data-assign="${c.number}">${icon('users', 'i-sm')} ${c.assigned ? 'Cambiar unidades' : 'Asignar unidades'}</button>`);
    } else {
      const k = (d.panics || []).find((x) => String(x.id) === String(selected.id));
      if (!k) { card.hidden = true; return; }
      card.style.setProperty('--c', '#ef4444');
      card.innerHTML = String(html`<button class="icon-btn mp-x" data-close>${icon('x')}</button>
        <div class="mp-card-head"><span class="mp-card-ava call">${icon('alert')}</span><div><b>¡PÁNICO!</b><span>${k.label} · ${timeAgo(k.createdAt)}</span></div></div>
        <div class="mp-addr">${icon('pin', 'i-sm')} ${k.street ? html`${k.street}${k.postal ? html` · <b>CP ${k.postal}</b>` : ''}` : 'Sin posición del juego'}</div>
        <button class="btn btn-sm btn-block mt" data-resolve="${k.id}">${icon('check', 'i-sm')} Marcar como resuelto</button>`);
    }
    card.hidden = false;
    card.querySelector('[data-close]').onclick = () => select(null);
  };

  const select = (s, center = true) => {
    if (!s || s.type !== 'pl' || s.id !== trail?.name) { trail = null; drawTrail(); }
    selected = s;
    if (s && center) {
      const it = s.type === 'pl' ? (d.players || []).find((p) => p.name === s.id) : s.type === 'panic' ? (d.panics || []).find((k) => String(k.id) === String(s.id)) : (d.calls || []).find((c) => String(c.number) === String(s.id));
      if (it && (it.hasLocation ?? true) && it.x != null) centerOn(it.x, it.z);
    }
    drawMarkers(); drawSide(); drawCard();
  };

  /* ---------- rastro, unidades y pánico ---------- */
  const drawTrail = () => {
    const svg = el.querySelector('#mp-trail'); if (!svg) return;
    if (!trail?.points?.length) { svg.innerHTML = ''; return; }
    const pl = (d.players || []).find((p) => p.name === trail.name);
    const pts = [...trail.points.map((p) => [p.x, p.z]), ...(pl?.hasLocation ? [[pl.x, pl.z]] : [])];
    const c = pl?.teamColor || '#38bdf8';
    svg.innerHTML = String(html`<polyline points="${pts.map((p) => p.join(',')).join(' ')}" fill="none" stroke="${c}" stroke-width="5" stroke-linecap="round" stroke-linejoin="round" stroke-dasharray="2 9" vector-effect="non-scaling-stroke" opacity=".95"/>
      ${pts.length ? html`<circle cx="${pts[0][0]}" cy="${pts[0][1]}" r="9" fill="${c}" stroke="#fff" stroke-width="2" vector-effect="non-scaling-stroke"/>` : ''}`);
  };
  const loadTrail = async (name) => {
    try { const r = await api(`/erlc/trail/${encodeURIComponent(name)}`); if (selected?.type === 'pl' && selected.id === name) { trail = { name, points: r.points, at: Date.now() }; drawTrail(); drawCard(); } } catch (e) { toast(e.message, 'danger'); }
  };
  const assign = (number) => {
    const c = (d.calls || []).find((x) => String(x.number) === String(number)); if (!c) return;
    const units = (d.players || []).filter((p) => SERVICE_TEAMS.includes(p.team));
    const prev = c.assigned?.units || [];
    const dist = (p) => (p.hasLocation ? Math.hypot(p.x - c.x, p.z - c.z) : Infinity);
    units.sort((a, b) => dist(a) - dist(b));
    modal({
      title: `Asignar unidades · Llamada ${c.number}`, iconName: 'users', color: c.teamColor || '#ef4444', submitText: 'Asignar',
      body: html`<p class="muted" style="margin-top:0">${c.description || 'Sin descripción'}${c.where ? ` · ${c.where}` : ''}</p>
        ${units.length ? html`<div class="asg-list">${units.map((p) => html`<label class="asg-row" style="--c:${p.teamColor}"><input type="checkbox" name="u" value="${p.name}" ${prev.some((n) => n.toLowerCase() === p.name.toLowerCase()) ? 'checked' : ''}>
            <span class="grow"><b>${p.callsign ? `${p.callsign} · ` : ''}${p.rpName || p.name}</b><small>@${p.name} · ${p.teamName}${Number.isFinite(dist(p)) ? ` · a ${Math.round(dist(p))} m` : ''}</small></span></label>`)}</div>
          <p class="hint">A los que marques les llega un privado en el juego con la llamada y, si tienen la tablet, un aviso. Están ordenados por cercanía.</p>`
          : html`<p>No hay nadie de servicio (Policía, Guardia Civil, Bomberos y SEM o Grúa) en el servidor ahora mismo.</p>`}`,
      onSubmit: async (_f, form) => {
        const sel = [...form.querySelectorAll('input[name=u]:checked')].map((i) => i.value);
        const r = await post('/erlc/calls/assign', { number: c.number, key: c.key, units: sel, previous: prev });
        c.assigned = r.assigned;
        toast(sel.length ? `Llamada ${c.number} asignada a ${sel.join(', ')}.${r.pm === true ? ' Se les ha avisado en el juego.' : typeof r.pm === 'string' ? ` (Aviso en el juego: ${r.pm})` : ''}` : `Llamada ${c.number} sin unidades asignadas.`, 'success', { iconName: 'users' });
        if (r.pm?.manual) manualCommand(r.pm.manual, 'El aviso a las unidades');
        drawSide(); drawCard();
      },
    });
  };
  const resolvePanic = async (id) => {
    try { await post(`/erlc/panic/${id}/resolve`, {}); d.panics = (d.panics || []).filter((k) => String(k.id) !== String(id)); if (selected?.type === 'panic') selected = null; drawMarkers(); drawSide(); drawCard(); toast('Aviso de pánico resuelto.', 'success'); } catch (e) { toast(e.message, 'danger'); }
  };
  const panic = async () => {
    const r = await pressPanic();
    if (r) { d.panics = [r.panic, ...(d.panics || []).filter((k) => k.id !== r.panic.id)]; drawMarkers(); drawSide(); }
  };

  const bindSide = () => {
    el.querySelector('#mp-panic')?.addEventListener('click', panic);
    el.querySelector('#mp-card').addEventListener('click', (e) => {
      const t = e.target.closest('[data-trail]'); if (t) { if (trail?.name === t.dataset.trail) { trail = null; drawTrail(); drawCard(); } else loadTrail(t.dataset.trail); return; }
      const a = e.target.closest('[data-assign]'); if (a) { assign(a.dataset.assign); return; }
      const r = e.target.closest('[data-resolve]'); if (r) resolvePanic(r.dataset.resolve);
    });
    el.querySelector('#mp-panics')?.addEventListener('click', (e) => {
      const r = e.target.closest('[data-resolve]'); if (r) { resolvePanic(r.dataset.resolve); return; }
      const k = e.target.closest('[data-panic]'); if (k) select({ type: 'panic', id: k.dataset.panic });
    });
    el.querySelector('#mp-tabs').onclick = (e) => { const b = e.target.closest('[data-t]'); if (b) { tab = b.dataset.t; drawSide(); } };
    el.querySelector('#mp-teams').onclick = (e) => { const b = e.target.closest('[data-tm]'); if (b) { team = b.dataset.tm; drawMarkers(); drawSide(); } };
    el.querySelector('#mp-q').addEventListener('input', debounce((e) => { filter = e.target.value.trim().toLowerCase(); drawMarkers(); drawSide(); }, 150));
    el.querySelector('#mp-list').onclick = (e) => {
      const b = e.target.closest('[data-pl], [data-call]'); if (!b) return;
      select(b.dataset.pl ? { type: 'pl', id: b.dataset.pl } : { type: 'call', id: b.dataset.call });
      if (window.matchMedia('(max-width: 900px)').matches) wrap().scrollIntoView({ behavior: 'smooth', block: 'start' });
    };
    el.querySelector('#mp-season').onclick = (e) => { const b = e.target.closest('[data-s]'); if (!b) return; P.season = b.dataset.s; savePrefs(P); el.querySelectorAll('#mp-season [data-s]').forEach((x) => x.classList.toggle('on', x === b)); setImg(); };
    el.querySelector('#mp-postals').onclick = (e) => { P.postals = !P.postals; savePrefs(P); e.currentTarget.classList.toggle('on', P.postals); setImg(); };
  };
  const setImg = () => {
    const img = el.querySelector('#mp-img'), st = el.querySelector('#mp-stage');
    st.classList.remove('noimg'); st.classList.add('loadimg');
    img.onerror = () => { st.classList.remove('loadimg'); st.classList.add('noimg'); };
    img.onload = () => { st.classList.remove('noimg', 'loadimg'); };
    img.src = mapUrl();
  };

  if (!shell()) return;
  setImg(); bindPan(); bindSide();
  drawMarkers(); drawSide();
  requestAnimationFrame(() => {
    fit(); fitted = true;
    const me = gps && (d.players || []).find((p) => p.me && p.hasLocation);
    if (me) centerOn(me.x, me.z, 3);
    // Desde un aviso: ?panic=ID o ?call=N abre ese punto.
    const qs = new URLSearchParams(location.hash.split('?')[1] || '');
    if (qs.get('panic') && (d.panics || []).some((k) => String(k.id) === qs.get('panic'))) select({ type: 'panic', id: qs.get('panic') });
    else if (qs.get('call') && (d.calls || []).some((c) => String(c.number) === qs.get('call'))) { tab = 'calls'; select({ type: 'call', id: qs.get('call') }); }
  });
  const onResize = debounce(() => { if (fitted) { clampView(); apply(); } }, 120);
  window.addEventListener('resize', onResize);

  let seenCalls = new Set((d.calls || []).map((c) => String(c.number)));
  // Casi en directo: se pregunta cada segundo y medio (el servidor lo comparte entre todas las tablets).
  let busy = false;
  const refresh = async () => {
    if (document.hidden || busy || !el.isConnected) return;
    busy = true;
    try { d = await api('/erlc/map'); } catch { return; } finally { busy = false; }
    if (!d.configured) { shell(); return; }
    // Llamada nueva al 112 del juego: aviso al momento a quien está mirando el mapa.
    const nums = new Set((d.calls || []).map((c) => String(c.number)));
    const nuevas = (d.calls || []).filter((c) => !seenCalls.has(String(c.number)));
    seenCalls = nums;
    if (!gps && nuevas.length) toast(`${nuevas[0].description || 'Sin descripción'}${nuevas[0].where ? ` · ${nuevas[0].where}` : ''}`, 'danger', { title: `Llamada al 112 · ${nuevas[0].number ?? ''}`, iconName: 'bell', urgent: true, duration: 8000, onClick: () => select({ type: 'call', id: String(nuevas[0].number) }) });
    drawMarkers(); drawSide(); drawCard();
    if (trail && Date.now() - (trail.at || 0) > 5000) { trail.at = Date.now(); loadTrail(trail.name); } else drawTrail();
  };
  const timer = setInterval(refresh, LIVE_MS);
  const onVis = () => { if (!document.hidden) refresh(); };
  document.addEventListener('visibilitychange', onVis);
  ctx.onEvent = (type, x) => {
    if (type === 'panic:new') { d.panics = [x, ...(d.panics || []).filter((k) => k.id !== x.id)]; drawMarkers(); drawSide(); }
    if (type === 'panic:resolved') { d.panics = (d.panics || []).filter((k) => k.id !== x.id); drawMarkers(); drawSide(); drawCard(); }
  };
  ctx.cleanup = () => { clearInterval(timer); window.removeEventListener('resize', onResize); document.removeEventListener('visibilitychange', onVis); };
}

