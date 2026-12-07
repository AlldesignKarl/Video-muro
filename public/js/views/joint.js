// Radio conjunta: policía, bomberos, sanitarios y grúa se piden ayuda entre ellos.
import { state, api, post } from '../api.js';
import { html, icon, toast, timeAgo, dateTime, emptyState, loading } from '../ui.js';
import { SERVICE_ICON, zoneBanner, zoneEnd, tabs } from './common.js';

const COLOR = '#14b8a6';
const STATUS = {
  pendiente: ['Esperando respuesta', 'pill-danger'],
  en_camino: ['En camino', 'pill-warn'],
  resuelta: ['Resuelta', 'pill-ok'],
};
const myService = () => state.config.factions[state.me.job.faction]?.service || null;

function svc(key) {
  const s = state.config.services[key] || { name: key, color: '#7c9bff' };
  return { ...s, icon: SERVICE_ICON[key] || 'radio' };
}

function requestCard(r) {
  const to = svc(r.target);
  const [stLabel, stCls] = STATUS[r.status] || [r.status, ''];
  const mineSvc = myService() === r.target;
  const going = r.responders.some((x) => x.id === state.me.id);
  const canClose = r.status !== 'resuelta' && (r.from.id === state.me.id || mineSvc);
  return html`<div class="alert-card joint-card ${r.status === 'resuelta' ? 'cerrada' : 'pendiente'} ${r.urgent && r.status !== 'resuelta' ? 'is-urgent' : ''}" style="--c:${to.color}">
    <div class="alert-top">
      <span class="pill pill-c" style="--c:${r.from.color}">${icon(r.fromService ? SERVICE_ICON[r.fromService] : 'user')} ${r.from.short}</span>
      ${icon('chevron', 'i-sm')}
      <span class="pill pill-c" style="--c:${to.color}">${icon(to.icon)} ${to.name}</span>
      ${r.urgent ? html`<span class="pill pill-danger ${r.status !== 'resuelta' ? 'pulse-red' : ''}">${icon('alert')} Urgente</span>` : ''}
      <span class="pill ${stCls}">${stLabel}</span>
      <span class="time" title="${dateTime(r.createdAt)}">${icon('clock', 'i-sm')} ${timeAgo(r.createdAt)}</span>
    </div>
    <div class="alert-msg"><b>${r.kind}</b>${r.message ? html` — ${r.message}` : ''}</div>
    <div class="alert-meta">
      <span class="flex">${icon('pin', 'i-sm')} <b style="color:var(--text)">${r.location}</b></span>
      <span class="flex">${r.from.avatar ? html`<img src="${r.from.avatar}" alt="" referrerpolicy="no-referrer">` : ''} ${r.from.rankName ? `${r.from.rankName} ` : ''}${r.from.name}</span>
      ${r.responders.length ? html`<span class="flex">${icon('car', 'i-sm')} Van: ${r.responders.map((x) => `${x.name} (${x.short})`).join(', ')}</span>` : ''}
      ${r.status === 'resuelta' && r.closedBy ? html`<span class="flex dim">${icon('check', 'i-sm')} Cerrada por ${r.closedBy}</span>` : ''}
      <div class="alert-actions">
        ${mineSvc && r.status !== 'resuelta' ? (going
          ? html`<button class="btn btn-sm btn-ghost" data-jgo="${r.id}" data-v="0">${icon('x')} Ya no voy</button>`
          : html`<button class="btn btn-sm btn-warn" data-jgo="${r.id}" data-v="1">${icon('car')} Voy en camino</button>`) : ''}
        ${canClose ? html`<button class="btn btn-sm btn-ok" data-jclose="${r.id}">${icon('check')} Resuelta</button>` : ''}
      </div>
    </div>
  </div>`;
}

export async function jointView(el, _p, ctx) {
  el.innerHTML = loading();
  let list = (await api('/joint')).requests;
  let filter = sessionStorage.getItem('crp_joint_f') || 'activas';
  let target = sessionStorage.getItem('crp_joint_t') || Object.keys(state.config.jointHelp).find((k) => k !== myService()) || 'policia';
  const help = state.config.jointHelp;

  const backTo = { police: 'policia', emergency: 'emergencias', tow: 'taller' }[state.me.job.zone];
  const header = () => html`
    ${zoneBanner({
      color: COLOR, iconName: 'radio', title: 'Radio conjunta',
      subtitle: 'Coordinación entre Policía, Bomberos, Sanitarios y Grúa: pide ayuda a otro servicio y mira quién va de camino.',
      end: zoneEnd(true),
    })}
    ${backTo ? html`<div class="mb"><button class="btn btn-sm btn-ghost" data-go="${backTo}">${icon('back')} Volver a mi zona</button></div>` : ''}`;

  const draw = () => {
    const mine = myService();
    const active = list.filter((r) => r.status !== 'resuelta');
    const shown = filter === 'resueltas' ? list.filter((r) => r.status === 'resuelta')
      : filter === 'mias' ? active.filter((r) => r.target === mine)
        : active;
    const forMe = active.filter((r) => r.target === mine).length;
    el.innerHTML = html`
      ${header()}
      <div class="grid joint-grid">
        <div class="card" style="--c:${COLOR}">
          <div class="card-head"><h2>${icon('radio')} Pedir ayuda</h2><span class="card-sub">Le llega al momento al servicio que elijas</span></div>
          <form class="form" id="joint-form" autocomplete="off">
            <div class="field"><span>¿A quién se la pides?</span>
              <div class="service-pick joint-pick">
                ${Object.keys(help).map((k) => { const s = svc(k); return html`<label><input type="radio" name="target" value="${k}" ${k === target ? 'checked' : ''}><div class="sp" style="--c:${s.color}"><div class="sp-ico">${icon(s.icon)}</div>${s.name}</div></label>`; })}
              </div>
            </div>
            <div class="form-row">
              <div class="field"><span>Tipo de ayuda</span><select class="input" name="kind">${help[target].map((x) => html`<option>${x}</option>`)}</select></div>
              <div class="field"><span>Ubicación</span><div class="input-icon">${icon('pin')}<input class="input" name="location" maxlength="60" required placeholder="Código postal o calle"></div></div>
            </div>
            <div class="field"><span>Detalles <em>(opcional)</em></span><textarea class="input" name="message" maxlength="300" placeholder="Ej: Accidente con dos heridos, uno atrapado en el vehículo."></textarea></div>
            <label class="check-row"><input type="checkbox" name="urgent" value="1"> <span>${icon('alert')} Es urgente (suena la alarma)</span></label>
            <div class="form-error" hidden></div>
            <button class="btn btn-lg" style="background:${COLOR};color:#fff;border-color:${COLOR}">${icon('send')} Enviar por la radio</button>
          </form>
        </div>
        <div class="card">
          <div class="card-head"><h2>${icon('list')} Peticiones</h2><span class="card-sub">${active.length} activas</span></div>
          <div class="mb">${tabs([
            { key: 'activas', label: 'Activas', icon: 'siren' },
            ...(mine ? [{ key: 'mias', label: `Para ${svc(mine).name}${forMe ? ` (${forMe})` : ''}`, icon: svc(mine).icon }] : []),
            { key: 'resueltas', label: 'Resueltas', icon: 'check' },
          ], filter, 'jf')}</div>
          <div class="list">${shown.length ? shown.map(requestCard) : emptyState('radio', filter === 'resueltas' ? 'Nada resuelto aún' : 'Sin peticiones', filter === 'resueltas' ? 'Las peticiones resueltas se guardan 3 días.' : 'Cuando un servicio pida ayuda aparecerá aquí al instante.')}</div>
        </div>
      </div>`;

    const form = el.querySelector('#joint-form');
    form.querySelectorAll('input[name=target]').forEach((r) => {
      r.onchange = () => {
        target = r.value; sessionStorage.setItem('crp_joint_t', target);
        form.kind.innerHTML = help[target].map((x) => html`<option>${x}</option>`).map(String).join('');
      };
    });
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const err = form.querySelector('.form-error');
      const btn = form.querySelector('button.btn-lg');
      err.hidden = true;
      const b = Object.fromEntries(new FormData(form).entries());
      if (b.kind === 'Otro' && !b.message.trim()) { err.textContent = 'Explica en los detalles qué ayuda necesitas.'; err.hidden = false; return; }
      btn.disabled = true;
      try {
        const r = await post('/joint', { target: b.target, kind: b.kind, location: b.location, message: b.message, urgent: !!b.urgent });
        list = [r, ...list.filter((x) => x.id !== r.id)];
        toast(`Petición enviada a ${svc(r.target).name}.`, 'success', { title: 'Radio conjunta', iconName: 'radio', color: COLOR });
        filter = 'activas';
        draw();
      } catch (ex) {
        err.textContent = ex.message; err.hidden = false;
      } finally { btn.disabled = false; }
    });
    el.querySelectorAll('[data-jf]').forEach((b) => { b.onclick = () => { filter = b.dataset.jf; sessionStorage.setItem('crp_joint_f', filter); draw(); }; });
    el.querySelectorAll('[data-jgo]').forEach((b) => {
      b.onclick = async () => {
        b.disabled = true;
        try { upsert(await post(`/joint/${b.dataset.jgo}/respond`, { going: b.dataset.v === '1' })); } catch (ex) { toast(ex.message, 'danger'); b.disabled = false; }
      };
    });
    el.querySelectorAll('[data-jclose]').forEach((b) => {
      b.onclick = async () => {
        b.disabled = true;
        try { upsert(await post(`/joint/${b.dataset.jclose}/close`)); toast('Petición marcada como resuelta.', 'success'); } catch (ex) { toast(ex.message, 'danger'); b.disabled = false; }
      };
    });
  };

  function upsert(r) {
    const i = list.findIndex((x) => x.id === r.id);
    if (i >= 0) list[i] = r; else list.unshift(r);
    // conserva lo que el usuario está escribiendo en el formulario
    const form = el.querySelector('#joint-form');
    const keep = form ? Object.fromEntries(new FormData(form).entries()) : null;
    draw();
    if (keep) {
      const f = el.querySelector('#joint-form');
      f.kind.value = keep.kind; f.location.value = keep.location || ''; f.message.value = keep.message || ''; f.urgent.checked = !!keep.urgent;
    }
  }

  draw();
  ctx.onEvent = (type, data) => { if (type === 'joint:new' || type === 'joint:update') upsert(data); };
}
