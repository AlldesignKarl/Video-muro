// Piezas compartidas entre zonas.
import { state } from '../api.js';
import { html, icon, money, timeAgo, dateTime } from '../ui.js';

export const SERVICE_ICON = { policia: 'shield', bomberos: 'flame', sanitarios: 'cross' };
export const FACTION_ICON = { user: 'user', shield: 'shield', flame: 'flame', cross: 'cross', wrench: 'wrench', car: 'car' };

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

export function policeTabs(active) {
  return tabs([
    { key: 'policia', label: 'Panel', icon: 'grid' },
    { key: 'policia/avisos', label: 'Avisos 112', icon: 'siren' },
    { key: 'policia/buscar', label: 'Buscar persona', icon: 'search' },
    { key: 'policia/busca-captura', label: 'Busca y captura', icon: 'target' },
    { key: 'policia/vehiculos', label: 'Vehículos buscados', icon: 'car' },
  ], active);
}

export function policeBanner() {
  const j = state.me.job;
  const inForce = j.zone === 'police';
  return zoneBanner({
    color: '#2f6bff', iconName: 'shield', title: 'Zona Policial',
    subtitle: 'Acceso restringido · Uso exclusivo de agentes de la autoridad',
    end: html`<span class="pill pill-c" style="--c:${inForce ? j.color : '#f2b84b'}">${inForce ? `${j.rankName} · ${j.short}` : 'Administración'}</span><div style="margin-top:6px">${state.me.name}</div>`,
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
        ${p.unpaid ? html`<span class="pill pill-warn">${money(p.unpaid)}</span>` : ''}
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
