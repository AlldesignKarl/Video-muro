// Piezas compartidas entre zonas.
import { state, post } from '../api.js';
import { html, icon, money, timeAgo, dateTime, toast } from '../ui.js';

// Cada servicio lleva su logo (la grúa, el de Mapfre).
export const SERVICE_ICON = { policia: 'logo:cnp', bomberos: 'logo:bombers', sanitarios: 'logo:sem', grua: 'logo:mapfre' };
export const FACTION_ICON = { user: 'user', shield: 'shield', flame: 'flame', cross: 'cross', wrench: 'wrench', car: 'car', truck: 'truck', hospital: 'hospital', briefcase: 'briefcase', gun: 'gun' };
/** Icono (o logo oficial) de un empleo. */
export function factionIcon(key) {
  const f = state.config.factions[key];
  return f?.logo ? `logo:${f.logo}` : FACTION_ICON[f?.icon] || 'briefcase';
}

/* ---------- Estado de servicio (cada uno el suyo) ---------- */
export const DUTY = {
  disponible: { label: 'Disponible', color: '#22c55e', icon: 'check' },
  ocupado: { label: 'Ocupado', color: '#f59e0b', icon: 'clock' },
  fuera: { label: 'Fuera de servicio', color: '#64748b', icon: 'ban' },
};
export const dutyPill = (d) => { const x = DUTY[d] || DUTY.fuera; return html`<span class="pill pill-c duty-pill" style="--c:${x.color}"><span class="duty-dot"></span>${x.label}</span>`; };

/** Selector «Mi estado» (solo para quien trabaja en un servicio). */
export function dutySwitch() {
  if (!state.me.job.zone) return '';
  const cur = state.me.duty || 'fuera';
  return html`<div class="duty-switch" role="group" aria-label="Mi estado de servicio">
    ${Object.entries(DUTY).map(([k, x]) => html`<button type="button" class="${k === cur ? 'on' : ''}" data-duty="${k}" style="--c:${x.color}"><span class="duty-dot"></span>${x.label}</button>`)}
  </div>`;
}
/** Cambia mi estado de servicio (lo llama el menú al pulsar cualquier botón data-duty). */
export async function changeDuty(btn) {
  const status = btn.dataset.duty;
  if (!DUTY[status] || status === state.me.duty) return null;
  const all = document.querySelectorAll('.duty-switch [data-duty]');
  all.forEach((x) => { x.disabled = true; });
  try {
    const unit = await post('/my/duty', { status });
    state.me.duty = status;
    document.querySelectorAll('.duty-switch [data-duty]').forEach((x) => x.classList.toggle('on', x.dataset.duty === status));
    toast(`Tu estado: ${DUTY[status].label}`, 'success', { iconName: DUTY[status].icon, color: DUTY[status].color });
    return unit;
  } catch (e) {
    toast(e.message, 'danger');
    return null;
  } finally {
    document.querySelectorAll('.duty-switch [data-duty]').forEach((x) => { x.disabled = false; });
  }
}

/** Lo de la derecha del cartel de cada zona: rango, nombre y «Mi estado». */
export function zoneEnd(inZone) {
  const j = state.me.job;
  return html`<span class="pill pill-c" style="--c:${inZone ? j.color : '#f2b84b'}">${inZone ? `${j.rankName} · ${j.short}` : 'Administración'}</span><div style="margin-top:6px">${state.me.name}</div>${inZone ? html`<div style="margin-top:8px">${dutySwitch()}</div>` : ''}`;
}

export function zoneBanner({ color, iconName, title, subtitle, end = '' }) {
  return html`<div class="zone-banner" style="--zone:${color}">
    <div class="zb-ico">${icon(iconName)}</div>
    <div><h1>${title}</h1><p>${subtitle}</p></div>
    <div class="zb-end">${end}</div>
  </div>`;
}

/** Pestañas que navegan (data-go) o que cambian estado (data-tab). */
export function tabs(items, active, attr = 'go') {
  return html`<div class="tabs">${items.map((t) => html`
    <button class="tab ${t.key === active ? 'active' : ''}" data-${attr}="${t.key}">${t.icon ? icon(t.icon) : ''}${t.label}${t.count ? html`<span class="count">${t.count}</span>` : ''}</button>`)}
  </div>`;
}

/** Pestaña del mapa en directo de ER:LC dentro de cada zona de servicio (si el servidor está conectado). */
export const mapTab = (key) => (state.me?.erlc || state.perms?.admin ? [{ key, label: 'Mapa en directo', icon: 'map' }] : []);

export function policeTabs(active) {
  const f = state.config.factions[state.me.job.faction];
  return tabs([
    { key: 'policia', label: 'Panel', icon: 'grid' },
    ...(state.me.job.zone === 'police' && f ? [{ key: 'policia/canal', label: 'Canal Policía' }] : []),
    { key: 'policia/avisos', label: 'Avisos 112', icon: 'siren' },
    { key: 'policia/denuncias', label: 'Denuncias', icon: 'gavel' },
    { key: 'policia/buscar', label: 'Buscar persona', icon: 'search' },
    { key: 'policia/busca-captura', label: 'Busca y captura', icon: 'target' },
    { key: 'policia/vehiculos', label: 'Vehículos buscados', icon: 'car' },
    { key: 'policia/agentes', label: 'Agentes', icon: 'users' },
    ...mapTab('policia/mapa'),
    { key: 'conjunta', label: 'Radio conjunta', icon: 'radio' },
  ], active);
}

export const emergencyTabs = (active) => tabs([
  { key: 'emergencias', label: 'Avisos 112', icon: 'siren' },
  { key: 'emergencias/personal', label: 'Personal', icon: 'users' },
  ...mapTab('emergencias/mapa'),
  { key: 'conjunta', label: 'Radio conjunta', icon: 'radio' },
], active);

export const towTabs = (active) => tabs([
  { key: 'taller', label: 'Avisos de grúa', icon: 'truck' },
  { key: 'taller/personal', label: 'Gruistas', icon: 'users' },
  ...mapTab('taller/mapa'),
  { key: 'conjunta', label: 'Radio conjunta', icon: 'radio' },
], active);

export function emergencyBanner() {
  const j = state.me.job;
  const inService = j.zone === 'emergency';
  return zoneBanner({
    color: inService ? j.color : '#ef4444',
    iconName: j.faction === 'sanitarios' ? 'logo:sem' : 'logo:bombers',
    title: 'Zona de Emergencias · Central 112',
    subtitle: inService ? `Avisos para ${j.factionName}. Atiende y cierra los avisos de los ciudadanos.` : 'Avisos de todos los servicios de emergencia.',
    end: zoneEnd(inService),
  });
}

export function towBanner() {
  const j = state.me.job;
  const inService = j.zone === 'tow';
  return zoneBanner({
    color: '#a855f7', iconName: 'logo:mapfre', title: 'Zona Grúa · Taller',
    subtitle: 'Avisos de grúa de los ciudadanos: vehículos averiados, accidentados o mal aparcados.',
    end: zoneEnd(inService),
  });
}

export function policeBanner() {
  const j = state.me.job;
  const inForce = j.zone === 'police';
  return zoneBanner({
    // Cada agente ve el logo de su cuerpo (CNP, Mossos o Policía Local).
    color: '#2f6bff', iconName: inForce && state.config.factions[j.faction]?.logo ? factionIcon(j.faction) : 'logo:cnp', title: 'Zona Policial',
    subtitle: 'Acceso restringido · Uso exclusivo de agentes de la autoridad',
    end: zoneEnd(inForce),
  });
}

const STATUS = {
  pendiente: ['Pendiente', 'pill-danger'],
  en_curso: ['En curso', 'pill-warn'],
  cerrada: ['Cerrado', 'pill-ok'],
};

export function alertCard(a, { actions = true } = {}) {
  const s = state.config.services[a.service] || { name: a.service, color: '#7c9bff' };
  const [stLabel, stCls] = STATUS[a.status] || [a.status, ''];
  const mine = a.assignedTo === state.me.id;
  return html`<div class="alert-card ${a.status}" style="--c:${s.color}">
    <div class="alert-top">
      <span class="pill pill-c" style="--c:${s.color}">${icon(SERVICE_ICON[a.service])} ${s.name}</span>
      <span class="pill ${stCls} ${a.status === 'pendiente' ? 'pulse-red' : ''}">${stLabel}</span>
      <span class="pill">#${a.id}</span>
      <span class="time" title="${dateTime(a.createdAt)}">${icon('clock', 'i-sm')} ${timeAgo(a.createdAt)}</span>
    </div>
    <div class="alert-msg">${a.message}</div>
    <div class="alert-meta">
      <span class="flex">${icon('pin', 'i-sm')} <b style="color:var(--text)">${a.location}</b></span>
      ${a.caller ? html`<span class="flex"><img src="${a.caller.avatar}" alt="" referrerpolicy="no-referrer"> ${a.caller.name} ${a.caller.roblox ? html`<span class="dim">· ${a.caller.roblox}</span>` : ''}</span>` : ''}
      ${a.assignedLabel ? html`<span class="flex">${icon('user', 'i-sm')} ${a.assignedLabel}</span>` : ''}
      ${actions ? html`<div class="alert-actions">
        ${a.status === 'pendiente' ? html`<button class="btn btn-sm btn-warn" data-alert="${a.id}" data-status="en_curso">${icon('car')} Atender</button>` : ''}
        ${a.status === 'en_curso' && !mine ? html`<button class="btn btn-sm" data-alert="${a.id}" data-status="en_curso">${icon('user')} Asignarme</button>` : ''}
        ${a.status !== 'cerrada' ? html`<button class="btn btn-sm btn-ok" data-alert="${a.id}" data-status="cerrada">${icon('check')} Cerrar</button>` : html`<button class="btn btn-sm btn-ghost" data-alert="${a.id}" data-status="pendiente">${icon('refresh')} Reabrir</button>`}
      </div>` : ''}
    </div>
  </div>`;
}

export function personCard(p) {
  return html`<div class="person-card ${p.wanted ? 'is-wanted' : ''}" data-go="policia/persona/${p.id}">
    <img class="avatar avatar-lg avatar-sq gray" src="${p.avatar}" alt="" referrerpolicy="no-referrer">
    <div class="pc-main">
      <b>${p.name}</b>
      <div class="pc-sub"><span class="mono">${p.dni}</span>${p.roblox ? html`<span>· ${p.roblox}</span>` : ''}</div>
      <div class="pc-sub" style="margin-top:7px">
        <span class="pill pill-c" style="--c:${p.job.color}">${p.job.short}</span>
        ${p.wanted ? html`<span class="pill pill-danger">${icon('target')} Busca y captura</span>` : ''}
        ${p.license?.suspended ? html`<span class="pill pill-danger">${icon('car')} Sin carnet</span>` : p.license && p.license.points < p.license.max ? html`<span class="pill">${icon('car')} ${p.license.points} pts</span>` : ''}
        ${p.unpaid ? html`<span class="pill pill-warn">${money(p.unpaid)}</span>` : ''}
        ${p.matchedPlate ? html`<span class="pill pill-c" style="--c:#2f6bff">${icon('car')} ${p.matchedPlate}</span>` : ''}
      </div>
    </div>
    ${icon('chevron')}
  </div>`;
}

export function fineStatus(f) {
  if (f.status === 'pagada') return html`<span class="pill pill-ok">${icon('check')} Pagada</span>`;
  if (f.status === 'anulada') return html`<span class="pill">Anulada</span>`;
  return html`<span class="pill pill-danger">Pendiente</span>`;
}

export function recordsTable(kind, rows, { admin = false } = {}) {
  if (!rows.length) {
    const t = { fines: ['receipt', 'Sin multas'], arrests: ['gavel', 'Sin arrestos'], seizures: ['package', 'Sin incautaciones'] }[kind];
    return html`<div class="empty">${icon(t[0])}<b>${t[1]}</b>No hay registros.</div>`;
  }
  const head = {
    fines: html`<th>Fecha</th><th>Motivo</th><th>Agente</th><th class="num">Importe</th><th>Estado</th>`,
    arrests: html`<th>Fecha</th><th>Motivo</th><th>Agente</th><th class="num">Meses</th>`,
    seizures: html`<th>Fecha</th><th>Artículo</th><th>Motivo</th><th>Agente</th>`,
  }[kind];
  return html`<div class="table-wrap"><table class="table"><thead><tr>${head}${admin ? html`<th></th>` : ''}</tr></thead><tbody>
    ${rows.map((r) => html`<tr>
      <td class="muted" style="white-space:nowrap">${dateTime(r.created_at)}<div class="dim" style="font-size:11.5px">#${r.id}</div></td>
      ${kind === 'seizures' ? html`<td><b>${r.quantity}× ${r.item}</b></td>` : ''}
      <td><b>${r.reason}</b>${r.description ? html`<div class="desc">${r.description}</div>` : ''}</td>
      <td class="muted">${r.officer_label || '—'}</td>
      ${kind === 'fines' ? html`<td class="num money">${money(r.amount)}</td><td>${fineStatus(r)}</td>` : ''}
      ${kind === 'arrests' ? html`<td class="num"><b>${r.months}</b> meses</td>` : ''}
      ${admin ? html`<td class="num">
        ${kind === 'fines' && r.status === 'pendiente' ? html`<button class="btn btn-sm btn-ghost" data-annul="${r.id}" title="Anular multa">${icon('ban')}</button>` : ''}
        <button class="btn btn-sm btn-ghost" data-del="${kind}:${r.id}" title="Borrar registro">${icon('trash')}</button>
      </td>` : ''}
    </tr>`)}
  </tbody></table></div>`;
}

/* ---------- Carnet de conducir por puntos ---------- */
/** Medidor de puntos (12 casillas) con el estado del carnet. */
export function licenseMeter(lic, { compact = false } = {}) {
  if (!lic) return '';
  if (lic.has === false) return html`<div class="lic-meter ${compact ? 'compact' : ''} is-void" style="--c:#94a3b8">
    <div class="lm-top"><span class="lm-ico">${icon('car')}</span>
      <div class="lm-title"><b>Permiso de conducir</b><span>SIN CARNET · no ha aprobado el examen</span></div>
      <div class="lm-points"><b>—</b><span>sin carnet</span></div></div></div>`;
  const color = lic.suspended ? '#ef4444' : lic.points <= 4 ? '#f59e0b' : '#22c55e';
  return html`<div class="lic-meter ${compact ? 'compact' : ''} ${lic.suspended ? 'is-void' : ''}" style="--c:${color}">
    <div class="lm-top">
      <span class="lm-ico">${icon('car')}</span>
      <div class="lm-title"><b>Permiso de conducir</b><span>${lic.suspended ? 'RETIRADO · no puede conducir' : lic.points === lic.max ? 'En vigor · todos los puntos' : 'En vigor'}</span></div>
      <div class="lm-points"><b>${lic.points}</b><span>/ ${lic.max} puntos</span></div>
    </div>
    <div class="lm-bar">${Array.from({ length: lic.max }, (_, i) => html`<i class="${i < lic.points ? 'on' : ''}"></i>`)}</div>
  </div>`;
}

/** Historial de puntos quitados y recuperados. */
export function pointsList(rows) {
  if (!rows?.length) return html`<div class="empty">${icon('car')}<b>Sin cambios de puntos</b>Conserva todos sus puntos.</div>`;
  return html`<div class="list">${rows.map((r) => html`<div class="row-item pts-row ${r.points > 0 ? 'plus' : 'minus'}">
    <div class="pts-badge">${r.points > 0 ? '+' : ''}${r.points}</div>
    <div class="row-main"><b>${r.reason}</b><span>${dateTime(r.createdAt)}${r.officerLabel ? ` · ${r.officerLabel}` : ''}</span></div>
  </div>`)}</div>`;
}
