// Personal de cada zona: quién está registrado, quién está en línea y su estado
// (disponible, ocupado o fuera de servicio). Cada uno solo puede cambiar el suyo.
import { state, api } from '../api.js';
import { html, icon, timeAgo, emptyState, loading } from '../ui.js';
import { tabs, DUTY, dutyPill, factionIcon } from './common.js';

const WORD = {
  police: ['agente', 'agentes'],
  emergency: ['miembro', 'miembros'],
  tow: ['gruista', 'gruistas'],
  hospital: ['sanitario', 'sanitarios'],
};

export async function unitsBoard(el, ctx, { zone, header }) {
  let data = null;
  let filter = sessionStorage.getItem(`crp_units_${zone}`) || '';
  const [one, many] = WORD[zone];

  const draw = () => {
    const all = data.units;
    const list = filter ? all.filter((u) => u.job.faction === filter) : all;
    const count = (fn) => all.filter(fn).length;
    const factions = [...new Set(all.map((u) => u.job.faction))];
    const mine = state.me.job.zone === zone;
    el.innerHTML = html`
      ${header()}
      <div class="grid grid-4 mb">
        <div class="card stat" style="--c:#7c9bff"><div class="stat-ico">${icon('users')}</div><div class="stat-val">${all.length}</div><div class="stat-lbl">${many[0].toUpperCase() + many.slice(1)} registrados · ${count((u) => u.online)} en línea</div></div>
        ${Object.entries(DUTY).map(([k, x]) => html`<div class="card stat" style="--c:${x.color}"><div class="stat-ico">${icon(x.icon)}</div><div class="stat-val">${count((u) => u.duty === k)}</div><div class="stat-lbl">${x.label}</div></div>`)}
      </div>
      ${mine ? '' : html`<div class="form-info mb">${icon('info')} Estás viendo esta zona como administración. Cada ${one} solo puede cambiar su propio estado.</div>`}
      ${factions.length > 1 ? html`<div class="mb">${tabs([{ key: '', label: 'Todos' }, ...factions.map((k) => ({ key: k, label: state.config.factions[k].name, icon: factionIcon(k) }))], filter, 'uf')}</div>` : ''}
      ${list.length ? html`<div class="units-grid">${list.map((u) => html`
        <div class="unit-card ${u.online ? 'is-online' : ''} duty-${u.duty}" style="--c:${DUTY[u.duty].color};--f:${u.job.color}">
          <div class="uc-photo"><img src="${u.avatar}" alt="" referrerpolicy="no-referrer"><span class="online-dot ${u.online ? 'on' : ''}" title="${u.online ? 'En línea' : 'Desconectado'}"></span></div>
          <div class="uc-main">
            <b>${u.name}${u.id === state.me.id ? html` <span class="dim">(tú)</span>` : ''}</b>
            <div class="uc-rank"><span class="uc-logo">${icon(factionIcon(u.job.faction), 'i-sm')}</span>${u.job.rankName} · ${u.job.short}</div>
            <div class="uc-foot">${dutyPill(u.duty)}<span class="dim">${u.online ? 'En línea' : 'Desconectado'}${u.dutyAt ? ` · ${timeAgo(u.dutyAt)}` : ''}</span></div>
          </div>
        </div>`)}</div>`
        : emptyState('users', `Sin ${many}`, `Cuando la administración dé de alta a ${many} aparecerán aquí.`)}`;
    el.querySelectorAll('[data-uf]').forEach((b) => { b.onclick = () => { filter = b.dataset.uf; sessionStorage.setItem(`crp_units_${zone}`, filter); draw(); }; });
  };
  const load = async () => { data = await api(`/units?zone=${zone}`); draw(); };

  el.innerHTML = loading();
  await load();
  ctx.onEvent = (type) => { if (type === 'duty:update') load(); };
  const t = setInterval(load, 30000);
  ctx.cleanup = () => clearInterval(t);
}
