// Hospital de Viladecans: tarjeta sanitaria, citas médicas e historial (ciudadano)
// y el panel del personal (citas, pacientes, informes y personal de servicio).
import { state, api, post } from '../api.js';
import { html, raw, icon, date, dateTime, timeAgo, toast, emptyState, loading, confirmDialog, modal, debounce, age } from '../ui.js';
import { tabs, zoneBanner, zoneEnd, mapTab } from './common.js';
import { unitsBoard } from './units.js';

const GREEN = '#10b981';
const H = () => state.config.hospital;
const spOf = (id) => H().specialties.find((s) => s.id === id) || { id, name: id, icon: 'stetho', color: GREEN };

const STATUS = {
  pendiente: ['Pendiente de fecha', 'pill-warn'],
  confirmada: ['Confirmada', 'pill-ok'],
  atendida: ['Atendida', 'pill-c'],
  cancelada: ['Anulada', ''],
  rechazada: ['Rechazada', 'pill-danger'],
};
const statusPill = (s) => { const [l, c] = STATUS[s] || [s, '']; return html`<span class="pill ${c}" style="--c:#7c9bff">${l}</span>`; };
const when = (ts) => { const t = new Date(ts).toLocaleString('es-ES', { weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' }); return t[0].toUpperCase() + t.slice(1); };
const isToday = (ts) => ts && new Date(ts).toDateString() === new Date().toDateString();
const dmy = (d) => { const x = new Date(d); return Number.isNaN(x.getTime()) ? '—' : x.toLocaleDateString('es-ES', { day: '2-digit', month: '2-digit', year: 'numeric' }); };

/* =========================================================
   Tarjeta sanitaria (anverso y reverso, se gira al pulsarla)
   ========================================================= */
export function healthCard(person, c, { preview = false } = {}) {
  const card = c || {};
  const anulada = card.status === 'anulada';
  const bars = Array.from({ length: 46 }, (_, i) => `<i style="width:${1 + ((i * 7 + (card.number || 'x').charCodeAt(i % (card.number || 'x').length)) % 3)}px"></i>`).join('');
  return html`<div class="hc-wrap ${anulada ? 'is-void' : ''}" data-hcflip title="Pulsa para girar">
    <div class="hc-inner">
      <div class="hc hc-front">
        <svg class="hc-waves" viewBox="0 0 400 250" preserveAspectRatio="none" aria-hidden="true">
          <path d="M0 175 C 90 130, 160 220, 260 170 S 380 120, 400 140 L400 250 L0 250 Z" fill="rgba(255,255,255,.10)"/>
          <path d="M0 205 C 110 165, 190 245, 290 200 S 380 170, 400 185 L400 250 L0 250 Z" fill="rgba(255,255,255,.10)"/>
          <circle cx="345" cy="38" r="88" fill="rgba(255,255,255,.06)"/>
        </svg>
        <div class="hc-top">
          <div class="hc-logo">${icon('hospital')}</div>
          <div class="hc-title"><b>TARJETA SANITARIA</b><span>Hospital de Viladecans · Castelldefels RP</span></div>
          <div class="hc-chip"></div>
        </div>
        <div class="hc-body">
          <img class="hc-photo" src="${person.avatar}" alt="" referrerpolicy="no-referrer">
          <div class="hc-data">
            <label>Titular</label><b class="hc-name">${person.name || 'Tu nombre'}</b>
            <label>Código de identificación (CIP)</label><b class="hc-num">${card.number || (preview ? 'XXXX 0 000000 000' : '—')}</b>
            <div class="hc-row">
              <div><label>DNI</label><b>${person.dni || '—'}</b></div>
              <div><label>Nacimiento</label><b>${dmy(person.birthDate)}</b></div>
            </div>
          </div>
        </div>
        <div class="hc-foot">
          <span class="hc-blood">${icon('drop', 'i-sm')} ${card.bloodType || '—'}</span>
          ${card.donor ? html`<span class="hc-donor">${icon('heart', 'i-sm')} Donante</span>` : ''}
          ${card.allergies ? html`<span class="hc-alert">${icon('alert', 'i-sm')} Alergias</span>` : ''}
          <span class="hc-since">${anulada ? 'ANULADA' : card.createdAt ? `Desde ${dmy(card.createdAt)}` : 'Sin expedir'}</span>
        </div>
        <div class="hc-shine"></div>
      </div>
      <div class="hc hc-back">
        <div class="hc-stripe"></div>
        <div class="hc-bfields">
          <div class="hc-bf ${card.allergies ? 'warn' : ''}"><label>Alergias</label><div>${card.allergies || 'Ninguna conocida'}</div></div>
          <div class="hc-bf"><label>Enfermedades</label><div>${card.conditions || 'Ninguna'}</div></div>
          <div class="hc-bf"><label>Medicación habitual</label><div>${card.medication || 'Ninguna'}</div></div>
          <div class="hc-bf"><label>Contacto de emergencia</label><div>${card.contactName || '—'}${card.contactPhone ? ` · ${card.contactPhone}` : ''}</div></div>
        </div>
        <div class="hc-bfoot">
          <div class="hc-bars">${raw(bars)}</div>
          <span>${icon('siren', 'i-sm')} Urgencias: 112 · Uso personal e intransferible</span>
        </div>
      </div>
    </div>
  </div>`;
}

function bindFlip(root) {
  root.querySelectorAll('[data-hcflip]').forEach((w) => { w.onclick = () => w.classList.toggle('flipped'); });
}

/* Formulario de los datos médicos (para sacar la tarjeta o cambiarla). */
function cardFields(c = {}, { blood = true } = {}) {
  return html`
    ${blood ? html`<div class="field"><span>Grupo sanguíneo</span>
      <div class="blood-pick">${H().bloodTypes.map((b) => html`<label><input type="radio" name="bloodType" value="${b}" ${c.bloodType === b ? raw('checked') : ''} required><span>${b}</span></label>`)}</div></div>` : ''}
    <div class="field"><span>Alergias <em>(opcional)</em></span><input class="input" name="allergies" maxlength="120" value="${c.allergies || ''}" placeholder="Ej: penicilina, frutos secos..."></div>
    <div class="form-row">
      <div class="field"><span>Enfermedades <em>(opcional)</em></span><input class="input" name="conditions" maxlength="160" value="${c.conditions || ''}" placeholder="Ej: asma, diabetes..."></div>
      <div class="field"><span>Medicación habitual <em>(opcional)</em></span><input class="input" name="medication" maxlength="160" value="${c.medication || ''}" placeholder="Ej: inhalador"></div>
    </div>
    <div class="form-row">
      <div class="field"><span>Contacto de emergencia <em>(opcional)</em></span><input class="input" name="contactName" maxlength="40" value="${c.contactName || ''}" placeholder="Nombre"></div>
      <div class="field"><span>Teléfono <em>(opcional)</em></span><input class="input" name="contactPhone" maxlength="20" value="${c.contactPhone || ''}" placeholder="600 000 000" inputmode="tel"></div>
    </div>
    <label class="check-row donor-row"><input type="checkbox" name="donor" ${c.donor ? raw('checked') : ''}><span>${icon('heart', 'i-sm')} Soy donante de órganos</span></label>`;
}
const readForm = (form) => {
  const d = Object.fromEntries(new FormData(form).entries());
  d.donor = !!form.querySelector('[name=donor]')?.checked;
  return d;
};

/* =========================================================
   Ciudadano · Hospital de Viladecans
   ========================================================= */
export async function hospitalView(el, _p, ctx) {
  el.innerHTML = loading();
  let data = await api('/hospital/me');
  let tab = sessionStorage.getItem('crp_hv_tab') || 'tarjeta';
  const me = () => ({ name: state.me.name, dni: state.me.dni?.dni, birthDate: state.me.dni?.birthDate, avatar: state.me.avatar });
  const reload = async () => { data = await api('/hospital/me'); draw(); };

  const hero = () => html`
    <div class="hv-hero">
      <div class="hv-ico">${icon('hospital')}</div>
      <div class="grow"><h1>Hospital de Viladecans</h1><p>Tarjeta sanitaria, citas médicas e historial clínico</p></div>
      <div class="hv-duty"><span class="duty-dot" style="--c:${data.onDuty ? '#22c55e' : '#64748b'}"></span>${data.onDuty ? `${data.onDuty} sanitario${data.onDuty > 1 ? 's' : ''} de servicio` : 'Sin personal de servicio ahora'}</div>
    </div>
    <div class="form-info mb">${icon('siren')} <span>¿Es una urgencia? No pidas cita: llama al <a data-go="112"><b>112</b></a> y te mandan una ambulancia.</span></div>`;

  const draw = () => {
    const card = data.card?.status === 'activa' ? data.card : null;
    if (!card) return drawNoCard();
    const open = data.appointments.filter((a) => a.status === 'pendiente' || a.status === 'confirmada');
    el.innerHTML = html`
      ${hero()}
      ${tabs([
        { key: 'tarjeta', label: 'Mi tarjeta', icon: 'card' },
        { key: 'citas', label: 'Citas', icon: 'calendar', count: open.length },
        { key: 'historial', label: 'Historial', icon: 'file' },
      ], tab, 'tab')}
      <div id="hv-tab"></div>`;
    const box = el.querySelector('#hv-tab');
    if (tab === 'tarjeta') drawCard(box, card);
    else if (tab === 'citas') drawAppointments(box, open);
    else drawHistory(box);
    el.querySelectorAll('[data-tab]').forEach((b) => { b.onclick = () => { tab = b.dataset.tab; sessionStorage.setItem('crp_hv_tab', tab); draw(); }; });
    bindFlip(el);
  };

  const drawNoCard = () => {
    const prev = data.card;
    el.innerHTML = html`
      ${hero()}
      ${prev?.status === 'anulada' ? html`<div class="form-error mb">${icon('ban')} Tu tarjeta sanitaria fue anulada por el hospital. Puedes volver a sacártela (conservas el mismo número).</div>` : ''}
      <div class="grid grid-2">
        <div class="card" style="--c:${GREEN}">
          <div class="card-head"><h2>${icon('card')} Sacar la tarjeta sanitaria</h2><span class="card-sub">Gratis</span></div>
          <form class="form" id="hc-form" autocomplete="off">
            ${cardFields(prev || {})}
            <div class="form-error" hidden></div>
            <button class="btn btn-lg btn-hv">${icon('check')} Expedir mi tarjeta sanitaria</button>
            <p class="hint" style="margin:0">Con la tarjeta puedes pedir cita y el hospital guardará tu historial. El grupo sanguíneo solo lo puede cambiar después el personal del hospital.</p>
          </form>
        </div>
        <div>
          <div class="card-head"><h2>${icon('eye')} Así será tu tarjeta</h2></div>
          <div id="hc-prev">${healthCard(me(), { ...(prev || {}), status: 'activa', number: prev?.number }, { preview: true })}</div>
          <p class="hint center">Pulsa la tarjeta para verla por detrás.</p>
        </div>
      </div>`;
    const form = el.querySelector('#hc-form');
    const prevBox = el.querySelector('#hc-prev');
    const update = debounce(() => {
      const flipped = prevBox.querySelector('.hc-wrap')?.classList.contains('flipped');
      prevBox.innerHTML = healthCard(me(), { ...readForm(form), number: prev?.number, status: 'activa' }, { preview: true }).toString();
      if (flipped) prevBox.querySelector('.hc-wrap').classList.add('flipped');
      bindFlip(prevBox);
    }, 120);
    form.addEventListener('input', update);
    form.addEventListener('change', update);
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const err = form.querySelector('.form-error');
      const btn = form.querySelector('button');
      err.hidden = true;
      const d = readForm(form);
      if (!d.bloodType) { err.textContent = 'Elige tu grupo sanguíneo.'; err.hidden = false; return; }
      btn.disabled = true;
      try {
        await post('/hospital/card', d);
        toast('Ya tienes tu tarjeta sanitaria. Ahora puedes pedir cita.', 'success', { title: 'Hospital de Viladecans', iconName: 'hospital', color: GREEN });
        tab = 'tarjeta';
        await reload();
      } catch (ex) { err.textContent = ex.message; err.hidden = false; btn.disabled = false; }
    });
    bindFlip(el);
  };

  const drawCard = (box, card) => {
    const last = data.reports[0];
    const next = data.appointments.filter((a) => a.status === 'confirmada').sort((a, b) => a.scheduledAt - b.scheduledAt)[0];
    box.innerHTML = html`
      <div class="grid grid-2">
        <div>
          ${healthCard(me(), card)}
          <p class="hint center">Pulsa la tarjeta para girarla.</p>
        </div>
        <div class="grid" style="align-content:start">
          <div class="card">
            <div class="card-head"><h2>${icon('heart')} Mis datos médicos</h2><button class="btn btn-sm" id="hc-edit">${icon('wrench')} Cambiar</button></div>
            <div class="hc-facts">
              <div><label>Grupo sanguíneo</label><b class="blood">${card.bloodType}</b></div>
              <div><label>Donante</label><b>${card.donor ? 'Sí' : 'No'}</b></div>
              <div class="wide ${card.allergies ? 'warn' : ''}"><label>Alergias</label><b>${card.allergies || 'Ninguna conocida'}</b></div>
              <div class="wide"><label>Enfermedades</label><b>${card.conditions || 'Ninguna'}</b></div>
              <div class="wide"><label>Medicación</label><b>${card.medication || 'Ninguna'}</b></div>
              <div class="wide"><label>Contacto de emergencia</label><b>${card.contactName || '—'}${card.contactPhone ? ` · ${card.contactPhone}` : ''}</b></div>
            </div>
          </div>
          <div class="card">
            <div class="card-head"><h2>${icon('calendar')} Próxima cita</h2><button class="btn btn-sm btn-hv" data-tabgo="citas">${icon('plus')} Pedir cita</button></div>
            ${next ? apptRow(next) : html`<p class="muted" style="margin:0">No tienes ninguna cita confirmada.</p>`}
          </div>
          <div class="card">
            <div class="card-head"><h2>${icon('file')} Último informe</h2>${data.reports.length ? html`<button class="btn btn-sm" data-tabgo="historial">Ver historial (${data.reports.length})</button>` : ''}</div>
            ${last ? reportItem(last) : html`<p class="muted" style="margin:0">Aún no tienes informes médicos.</p>`}
          </div>
        </div>
      </div>`;
    box.querySelectorAll('[data-tabgo]').forEach((b) => { b.onclick = () => { tab = b.dataset.tabgo; sessionStorage.setItem('crp_hv_tab', tab); draw(); }; });
    box.querySelector('#hc-edit').onclick = () => modal({
      title: 'Mis datos médicos', iconName: 'heart', color: GREEN, wide: true,
      body: html`<div class="form">${cardFields(card, { blood: false })}<p class="hint" style="margin:0">El grupo sanguíneo (${card.bloodType}) solo lo puede cambiar el personal del hospital.</p></div>`,
      onSubmit: async (_d, form) => { await post('/hospital/card/update', readForm(form)); toast('Datos guardados', 'success'); await reload(); },
    });
  };

  const drawAppointments = (box, open) => {
    const closed = data.appointments.filter((a) => !open.includes(a));
    const max = H().maxOpenAppointments;
    box.innerHTML = html`
      <div class="grid grid-2">
        <div class="card" style="--c:${GREEN}">
          <div class="card-head"><h2>${icon('plus')} Pedir cita</h2><span class="card-sub">${open.length} / ${max} abiertas</span></div>
          <form class="form" id="appt-form" autocomplete="off">
            <div class="field"><span>Especialidad</span>
              <div class="sp-pick">${H().specialties.map((s, i) => html`<label style="--c:${s.color}"><input type="radio" name="specialty" value="${s.id}" ${i === 0 ? raw('checked') : ''}><span><i>${icon(s.icon)}</i>${s.name}</span></label>`)}</div>
            </div>
            <div class="field"><span>¿Qué te pasa?</span><textarea class="input" name="reason" maxlength="400" required placeholder="Ej: Me duele la rodilla desde que me caí de la moto..."></textarea></div>
            <div class="field"><span>¿Cuándo te va bien? <em>(opcional)</em></span><input class="input" name="preferred" maxlength="60" placeholder="Ej: Esta tarde, mañana a partir de las 18:00..."></div>
            <div class="form-error" hidden></div>
            <button class="btn btn-lg btn-hv" ${open.length >= max ? raw('disabled') : ''}>${icon('calendar')} Pedir cita</button>
            <p class="hint" style="margin:0">El hospital te dará día, hora y consulta. Te llegará un aviso a la tablet.</p>
          </form>
        </div>
        <div class="card">
          <div class="card-head"><h2>${icon('calendar')} Mis citas</h2></div>
          ${open.length ? html`<div class="list">${open.map((a) => apptRow(a, { cancel: true }))}</div>` : emptyState('calendar', 'Sin citas', 'Pide una cita con el formulario.')}
          ${closed.length ? html`<div class="card-head mt"><h2 class="muted" style="font-size:14px">Anteriores</h2></div><div class="list">${closed.slice(0, 10).map((a) => apptRow(a))}</div>` : ''}
        </div>
      </div>`;
    const form = box.querySelector('#appt-form');
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const err = form.querySelector('.form-error');
      err.hidden = true;
      try {
        const d = Object.fromEntries(new FormData(form).entries());
        await post('/hospital/appointments', d);
        toast(`Cita de ${spOf(d.specialty).name} pedida. Te avisaremos cuando tenga fecha.`, 'success', { title: 'Hospital de Viladecans', iconName: 'calendar', color: GREEN });
        await reload();
      } catch (ex) { err.textContent = ex.message; err.hidden = false; }
    });
    box.querySelectorAll('[data-cancel]').forEach((b) => {
      b.onclick = async () => {
        if (!await confirmDialog({ title: 'Anular cita', message: '¿Seguro que quieres anular esta cita?', confirmText: 'Anular cita', danger: true, iconName: 'calendar' })) return;
        try { await post(`/hospital/appointments/${b.dataset.cancel}/cancel`); toast('Cita anulada', 'success'); await reload(); } catch (ex) { toast(ex.message, 'danger'); }
      };
    });
  };

  const drawHistory = (box) => {
    box.innerHTML = html`<div class="card">
      <div class="card-head"><h2>${icon('file')} Historial clínico</h2><span class="card-sub">${data.reports.length} informe${data.reports.length === 1 ? '' : 's'}</span></div>
      ${data.reports.length ? html`<div class="med-timeline">${data.reports.map((r) => reportItem(r))}</div>` : emptyState('file', 'Sin informes', 'Cuando el hospital te atienda, el informe aparecerá aquí.')}
    </div>`;
  };

  draw();
  ctx.onEvent = async (type) => {
    if (type !== 'hospital:you' && type !== 'me') return;
    if (el.querySelector('#hc-form [name=allergies]')?.value || el.querySelector('#appt-form [name=reason]')?.value) return;
    await reload();
  };
}

function apptRow(a, { cancel = false } = {}) {
  const sp = spOf(a.specialty);
  return html`<div class="appt-row st-${a.status}" style="--c:${sp.color}">
    <div class="appt-ico">${icon(sp.icon)}</div>
    <div class="row-main">
      <div class="flex wrap" style="gap:6px"><b style="display:inline">${sp.name}</b>${statusPill(a.status)}${isToday(a.scheduledAt) && a.status === 'confirmada' ? html`<span class="pill pill-danger">Hoy</span>` : ''}</div>
      ${a.scheduledAt && a.status === 'confirmada' ? html`<div class="appt-when">${icon('clock', 'i-sm')} ${when(a.scheduledAt)}${a.room ? html` · ${icon('pin', 'i-sm')} ${a.room}` : ''}</div>` : ''}
      <span>${a.reason}</span>
      ${a.staffLabel && a.status !== 'pendiente' ? html`<span class="dim" style="display:block;font-size:12px">${a.status === 'atendida' ? 'Atendido por' : 'Gestionada por'} ${a.staffLabel}</span>` : ''}
      ${a.note ? html`<span class="appt-note">${icon('info', 'i-sm')} ${a.note}</span>` : ''}
      <span class="dim" style="display:block;font-size:11.5px">Pedida ${timeAgo(a.createdAt)}${a.preferred ? ` · Prefería: ${a.preferred}` : ''}</span>
    </div>
    ${cancel ? html`<button class="btn btn-sm btn-ghost" data-cancel="${a.id}" title="Anular cita">${icon('x')}</button>` : ''}
  </div>`;
}

function reportItem(r, { del = false, patient = false } = {}) {
  const sp = r.specialty ? spOf(r.specialty) : null;
  const oc = r.outcome ? H().outcomes[r.outcome] : null;
  return html`<div class="med-report" style="--c:${sp?.color || GREEN}">
    ${patient && r.patient ? html`<div class="mr-patient" data-go="hv/paciente/${r.patient.id}">
      <img class="avatar" src="${r.patient.avatar}" alt="" referrerpolicy="no-referrer">
      <div><b>${r.patient.name}</b><span class="mono">${r.patient.dni}</span></div>${icon('chevron')}
    </div>` : ''}
    <div class="mr-head">
      <span class="pill pill-c" style="--c:${sp?.color || GREEN}">${icon(sp?.icon || 'file', 'i-sm')} ${r.kindName}${sp ? ` · ${sp.name}` : ''}</span>
      ${oc ? html`<span class="pill pill-c" style="--c:${oc.color}">${oc.name}</span>` : ''}
      <span class="dim" title="${dateTime(r.createdAt)}">${date(r.createdAt)} · ${timeAgo(r.createdAt)}</span>
      ${del ? html`<button class="btn btn-sm btn-ghost" data-delrep="${r.id}" title="Borrar informe" style="margin-left:auto">${icon('trash')}</button>` : ''}
    </div>
    ${r.complaint ? html`<div class="mr-k">Motivo / síntomas</div><div class="mr-v">${r.complaint}</div>` : ''}
    <div class="mr-k">Diagnóstico · lo que tiene</div><div class="mr-v mr-diag">${r.diagnosis}</div>
    ${r.treatment ? html`<div class="mr-k">Tratamiento · lo que se le ha hecho</div><div class="mr-v">${icon(r.kind === 'cirugia' ? 'scalpel' : 'stetho', 'i-sm')} ${r.treatment}</div>` : ''}
    ${r.medication ? html`<div class="mr-k">Medicación y recuperación</div><div class="mr-v">${icon('pill', 'i-sm')} ${r.medication}</div>` : ''}
    <div class="mr-by">${icon('stetho', 'i-sm')} ${r.staffLabel} · Informe nº ${r.id}</div>
  </div>`;
}

/* =========================================================
   Personal del hospital
   ========================================================= */
const canReport = () => state.me.job.rank >= H().reportRank;
const isChief = () => state.me.job.rank >= H().chiefRank;
const rankName = (i) => state.config.factions.hospital?.ranks[i]?.name || '';

export function hvBanner() {
  return zoneBanner({
    color: GREEN, iconName: 'hospital', title: 'Hospital de Viladecans · Personal',
    subtitle: 'Citas, pacientes, informes médicos y personal de servicio.',
    end: zoneEnd(state.me.job.zone === 'hospital'),
  });
}
export const hvTabs = (active, pending = 0) => tabs([
  { key: 'hv', label: 'Citas', icon: 'calendar', count: pending },
  { key: 'hv/informes', label: 'Informes médicos', icon: 'file' },
  { key: 'hv/pacientes', label: 'Pacientes', icon: 'users' },
  { key: 'hv/personal', label: 'Personal', icon: 'stetho' },
  ...mapTab('hv/mapa'),
], active);

/* Modales del personal */
function nextSlot() {
  const d = new Date(Date.now() + 30 * 60e3);
  d.setMinutes(d.getMinutes() < 30 ? 30 : 60, 0, 0);
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
const ROOMS = ['Consulta 1', 'Consulta 2', 'Consulta 3', 'Consulta 4', 'Box de urgencias', 'Traumatología', 'Laboratorio', 'Quirófano 1', 'Planta 2 · Hab. 204'];

function confirmModal(a, done) {
  const local = a.scheduledAt ? new Date(a.scheduledAt - new Date().getTimezoneOffset() * 60e3).toISOString().slice(0, 16) : nextSlot();
  modal({
    title: `${a.status === 'confirmada' ? 'Cambiar' : 'Dar'} cita · ${a.specialtyName}`, iconName: 'calendar', color: GREEN,
    body: html`<div class="form">
      <p class="muted" style="margin:0"><b style="color:var(--text)">${a.patient?.name}</b> · ${a.reason}${a.preferred ? html`<br><span class="dim">Le va bien: ${a.preferred}</span>` : ''}</p>
      <div class="form-row">
        <div class="field"><span>Día y hora</span><input class="input" type="datetime-local" name="when" value="${local}" required></div>
        <div class="field"><span>Consulta</span><input class="input" name="room" list="hv-rooms" maxlength="30" value="${a.room || 'Consulta 1'}"><datalist id="hv-rooms">${ROOMS.map((r) => html`<option value="${r}">`)}</datalist></div>
      </div>
      <div class="field"><span>Nota para el paciente <em>(opcional)</em></span><input class="input" name="note" maxlength="200" value="${a.note || ''}" placeholder="Ej: Ven en ayunas, trae el informe anterior..."></div>
    </div>`,
    submitText: 'Confirmar cita', submitClass: 'btn-hv',
    onSubmit: async (d) => {
      const ts = new Date(d.when).getTime();
      if (!ts) throw new Error('Elige el día y la hora.');
      await post(`/hospital/staff/appointments/${a.id}/confirm`, { when: ts, room: d.room, note: d.note });
      toast(`Cita confirmada para ${a.patient?.name}`, 'success', { iconName: 'calendar', color: GREEN });
      await done();
    },
  });
}

function rejectModal(a, done) {
  modal({
    title: 'Rechazar cita', iconName: 'x', color: '#ef4444',
    body: html`<div class="form"><div class="field"><span>Motivo (lo verá el paciente)</span><input class="input" name="note" maxlength="200" required placeholder="Ej: Es una urgencia: llama al 112. / Esa especialidad no está disponible..."></div></div>`,
    submitText: 'Rechazar', submitClass: 'btn-solid-danger',
    onSubmit: async (d) => { await post(`/hospital/staff/appointments/${a.id}/reject`, d); toast('Cita rechazada', 'success'); await done(); },
  });
}

function reportModal({ patient, appointment } = {}, done) {
  const sp = appointment?.specialty || '';
  let chosen = patient || null;
  const chosenLine = (p) => html`<div class="rp-chosen">
    <img class="avatar" src="${p.avatar}" alt="" referrerpolicy="no-referrer">
    <div class="grow"><b>${p.name}</b><span class="mono">${p.dni}</span></div>
    ${patient ? '' : html`<button type="button" class="btn btn-sm btn-ghost" id="rp-change">${icon('swap')} Cambiar</button>`}
  </div>`;
  modal({
    title: appointment ? `Atender · ${appointment.specialtyName}` : 'Nuevo informe médico', iconName: 'file', color: GREEN, wide: true,
    body: html`<div class="form">
      <div class="field"><span>Paciente</span>
        <div id="rp-patient">${chosen ? chosenLine(chosen) : ''}</div>
        <div id="rp-search" ${chosen ? raw('hidden') : ''}>
          <div class="input-icon">${icon('search')}<input class="input" id="rp-q" placeholder="Busca al paciente por nombre, DNI o nº de tarjeta..." autocomplete="off"></div>
          <div class="rp-results" id="rp-results"></div>
        </div>
      </div>
      ${appointment ? html`<p class="muted" style="margin:0">Cita: ${appointment.reason}</p>` : ''}
      <div class="form-row">
        <div class="field"><span>Tipo de informe</span><select class="input" name="kind">${Object.entries(H().reportKinds).map(([k, v]) => html`<option value="${k}" ${k === (appointment ? (sp === 'certificado' ? 'certificado' : 'consulta') : 'urgencia') ? raw('selected') : ''}>${v}</option>`)}</select></div>
        <div class="field"><span>Especialidad</span><select class="input" name="specialty"><option value="">—</option>${H().specialties.map((s) => html`<option value="${s.id}" ${s.id === sp ? raw('selected') : ''}>${s.name}</option>`)}</select></div>
      </div>
      <div class="field"><span>Motivo / síntomas <em>(por qué viene)</em></span><textarea class="input" name="complaint" maxlength="400" rows="2" placeholder="Ej: Accidente de moto, dolor en la pierna derecha y herida en el brazo...">${appointment?.reason || ''}</textarea></div>
      <div class="field"><span>Diagnóstico <em>(lo que tiene)</em></span><textarea class="input" name="diagnosis" maxlength="800" required placeholder="Ej: Fractura de tibia derecha y herida inciso-contusa de 4 cm en el antebrazo..."></textarea></div>
      <div class="field"><span>Tratamiento <em>(lo que se le ha hecho: cirugía, sutura, escayola...)</em></span><textarea class="input" name="treatment" maxlength="1000" placeholder="Ej: Cirugía para fijar la fractura con placa y tornillos. Sutura del brazo con 6 puntos..."></textarea></div>
      <div class="field"><span>Medicación y recuperación <em>(lo que debe tomar y hacer)</em></span><textarea class="input" name="medication" maxlength="800" placeholder="Ej: Ibuprofeno 600 mg cada 8 h durante 5 días. Muletas y reposo 3 semanas. Revisión en 15 días..."></textarea></div>
      <div class="field"><span>Estado al salir</span><div class="oc-pick">${Object.entries(H().outcomes).map(([k, o], i) => html`<label style="--c:${o.color}"><input type="radio" name="outcome" value="${k}" ${i === 0 ? raw('checked') : ''}><span>${o.name}</span></label>`)}</div></div>
    </div>`,
    submitText: appointment ? 'Guardar y dar por atendida' : 'Guardar informe', submitClass: 'btn-hv',
    onOpen: (form) => {
      const box = form.querySelector('#rp-patient'), search = form.querySelector('#rp-search'), results = form.querySelector('#rp-results'), q = form.querySelector('#rp-q');
      const bindChange = () => form.querySelector('#rp-change')?.addEventListener('click', () => {
        chosen = null; box.innerHTML = ''; search.hidden = false; q.value = ''; results.innerHTML = ''; q.focus();
      });
      bindChange();
      let gen = 0;
      q?.addEventListener('input', debounce(async () => {
        const my = ++gen, term = q.value.trim();
        if (term.length < 2) { results.innerHTML = ''; return; }
        const rows = await api(`/hospital/staff/patients?q=${encodeURIComponent(term)}`);
        if (my !== gen) return;
        results.innerHTML = String(rows.length ? html`${rows.slice(0, 6).map((p, i) => html`<button type="button" class="rp-res" data-i="${i}">
          <img class="avatar" src="${p.avatar}" alt="" referrerpolicy="no-referrer"><span><b>${p.name}</b><em class="mono">${p.dni}${p.card?.status === 'activa' ? ` · ${p.card.number}` : ' · sin tarjeta'}</em></span></button>`)}`
          : html`<p class="muted" style="margin:6px 2px">Nadie con ese nombre o DNI.</p>`);
        results.querySelectorAll('[data-i]').forEach((b) => { b.onclick = () => {
          chosen = rows[Number(b.dataset.i)];
          box.innerHTML = String(chosenLine(chosen)); search.hidden = true; bindChange();
        }; });
      }, 220));
    },
    onSubmit: async (d) => {
      if (!chosen) throw new Error('Elige primero al paciente.');
      if (appointment) await post(`/hospital/staff/appointments/${appointment.id}/attend`, d);
      else await post(`/hospital/staff/patients/${chosen.id}/reports`, d);
      toast(`Informe guardado en el historial de ${chosen.name}`, 'success', { iconName: 'file', color: GREEN });
      await done();
    },
  });
}

function staffApptCard(a) {
  const sp = spOf(a.specialty);
  const p = a.patient || {};
  return html`<div class="appt-card st-${a.status}" style="--c:${sp.color}">
    <div class="appt-ico">${icon(sp.icon)}</div>
    <div class="appt-main">
      <div class="appt-top"><b>${sp.name}</b>${statusPill(a.status)}${isToday(a.scheduledAt) && a.status === 'confirmada' ? html`<span class="pill pill-danger">Hoy</span>` : ''}<span class="dim">#${a.id} · ${timeAgo(a.createdAt)}</span></div>
      <div class="appt-patient" data-go="hv/paciente/${p.id}">
        <img src="${p.avatar}" alt="" referrerpolicy="no-referrer">
        <div><b>${p.name}</b><span class="mono">${p.dni}</span>${a.card ? html` · <span class="mono">${a.card.number}</span> · <b class="blood">${a.card.bloodType}</b>` : html` · <span class="pill pill-warn">Sin tarjeta</span>`}</div>
        ${a.card?.allergies ? html`<span class="pill pill-danger" title="Alergias">${icon('alert', 'i-sm')} ${a.card.allergies}</span>` : ''}
      </div>
      <div class="appt-reason">${a.reason}</div>
      <div class="appt-meta">
        ${a.preferred && a.status === 'pendiente' ? html`<span>${icon('clock', 'i-sm')} Le va bien: <b>${a.preferred}</b></span>` : ''}
        ${a.scheduledAt && a.status !== 'pendiente' ? html`<span>${icon('calendar', 'i-sm')} <b>${when(a.scheduledAt)}</b>${a.room ? ` · ${a.room}` : ''}</span>` : ''}
        ${a.staffLabel && a.status !== 'pendiente' ? html`<span>${icon('user', 'i-sm')} ${a.staffLabel}</span>` : ''}
        ${a.note ? html`<span>${icon('info', 'i-sm')} ${a.note}</span>` : ''}
      </div>
      ${a.status === 'pendiente' || a.status === 'confirmada' ? html`<div class="appt-actions">
        <button class="btn btn-sm btn-hv" data-act="confirm" data-id="${a.id}">${icon('calendar')} ${a.status === 'pendiente' ? 'Dar cita' : 'Cambiar hora'}</button>
        <button class="btn btn-sm btn-ok" data-act="attend" data-id="${a.id}" ${canReport() ? '' : raw(`disabled title="Desde ${rankName(H().reportRank)}"`)}>${icon('stetho')} Atender</button>
        <button class="btn btn-sm btn-ghost" data-act="reject" data-id="${a.id}">${icon('x')} Rechazar</button>
      </div>` : ''}
    </div>
  </div>`;
}

/** Citas del hospital (pendientes, confirmadas y las últimas cerradas). */
export async function staffAppointmentsView(el, _p, ctx) {
  el.innerHTML = loading();
  let data = await api('/hospital/staff/appointments');
  let show = 'abiertas';
  const load = async () => { data = await api('/hospital/staff/appointments'); draw(); };
  const draw = () => {
    const pending = data.open.filter((a) => a.status === 'pendiente');
    const confirmed = data.open.filter((a) => a.status === 'confirmada');
    el.innerHTML = html`
      ${hvBanner()}
      ${hvTabs('hv', data.stats.pending)}
      <div class="grid grid-4 mb">
        <div class="card stat" style="--c:#f59e0b"><div class="stat-ico">${icon('clock')}</div><div class="stat-val">${data.stats.pending}</div><div class="stat-lbl">Citas sin fecha</div></div>
        <div class="card stat" style="--c:${GREEN}"><div class="stat-ico">${icon('calendar')}</div><div class="stat-val">${data.stats.confirmed}</div><div class="stat-lbl">Citas confirmadas</div></div>
        <div class="card stat" style="--c:#7c9bff"><div class="stat-ico">${icon('stetho')}</div><div class="stat-val">${data.stats.attendedToday}</div><div class="stat-lbl">Atendidas hoy</div></div>
        <div class="card stat" style="--c:#ec4899"><div class="stat-ico">${icon('card')}</div><div class="stat-val">${data.stats.cards}</div><div class="stat-lbl">Tarjetas sanitarias</div></div>
      </div>
      ${canReport() ? '' : html`<div class="form-info mb">${icon('info')} <span>Como ${state.me.job.rankName} puedes dar y rechazar citas. Los informes y «Atender» son desde <b>${rankName(H().reportRank)}</b>.</span></div>`}
      ${tabs([{ key: 'abiertas', label: 'Abiertas', icon: 'calendar', count: pending.length }, { key: 'cerradas', label: 'Últimas cerradas', icon: 'check' }], show, 'show')}
      ${show === 'abiertas' ? html`
        <div class="grid grid-2">
          <div><div class="card-head"><h2>${icon('clock')} Sin fecha · por orden de llegada</h2><span class="card-sub">${pending.length}</span></div>
            <div class="list">${pending.length ? pending.map(staffApptCard) : emptyState('check', 'Todo al día', 'No hay citas esperando fecha.')}</div></div>
          <div><div class="card-head"><h2>${icon('calendar')} Agenda</h2><span class="card-sub">${confirmed.length}</span></div>
            <div class="list">${confirmed.length ? confirmed.map(staffApptCard) : emptyState('calendar', 'Agenda vacía', 'Las citas confirmadas aparecerán aquí por hora.')}</div></div>
        </div>`
      : html`<div class="list">${data.closed.length ? data.closed.map(staffApptCard) : emptyState('calendar', 'Nada todavía', '')}</div>`}`;
    el.querySelectorAll('[data-show]').forEach((b) => { b.onclick = () => { show = b.dataset.show; draw(); }; });
    el.querySelectorAll('[data-act]').forEach((b) => {
      b.onclick = () => {
        const a = data.open.find((x) => x.id === Number(b.dataset.id));
        if (!a) return;
        if (b.dataset.act === 'confirm') confirmModal(a, load);
        else if (b.dataset.act === 'reject') rejectModal(a, load);
        else reportModal({ patient: a.patient, appointment: a }, load);
      };
    });
  };
  draw();
  ctx.onEvent = (type) => { if (type === 'hospital:new' || type === 'hospital:update') { if (!document.querySelector('.modal-backdrop')) load(); } };
  const t = setInterval(() => { if (!document.querySelector('.modal-backdrop')) load(); }, 30000);
  ctx.cleanup = () => clearInterval(t);
}

/** Todos los informes médicos en un sitio. */
let repFilter = { q: '', kind: '', mine: false };
export async function staffReportsView(el, _p, ctx) {
  el.innerHTML = html`
    ${hvBanner()}
    ${hvTabs('hv/informes')}
    <div id="rp-stats"></div>
    <div class="flex wrap mb" style="gap:10px;align-items:center">
      <div class="input-icon grow" style="min-width:240px">${icon('search')}<input class="input" id="rp-filter" placeholder="Buscar por paciente, DNI, diagnóstico, medicación o médico..." value="${repFilter.q}"></div>
      ${canReport() ? html`<button class="btn btn-hv" id="rp-new">${icon('plus')} Nuevo informe</button>` : ''}
    </div>
    <div class="chips mb" id="rp-kinds">
      <button class="chip ${!repFilter.kind && !repFilter.mine ? 'on' : ''}" data-k="">Todos</button>
      <button class="chip ${repFilter.mine ? 'on' : ''}" data-k="__mine">${icon('user', 'i-sm')} Mis informes</button>
      ${Object.entries(H().reportKinds).map(([k, v]) => html`<button class="chip ${repFilter.kind === k ? 'on' : ''}" data-k="${k}">${v}</button>`)}
    </div>
    <div id="rp-list">${loading()}</div>`;
  const list = el.querySelector('#rp-list'), stats = el.querySelector('#rp-stats');
  let gen = 0;
  const load = async () => {
    const my = ++gen;
    const qs = new URLSearchParams({ q: repFilter.q, kind: repFilter.kind, ...(repFilter.mine ? { mine: '1' } : {}) });
    const data = await api(`/hospital/staff/reports?${qs}`);
    if (my !== gen) return;
    const t = data.totals;
    stats.innerHTML = String(html`<div class="grid grid-4 mb">
      <div class="card stat" style="--c:${GREEN}"><div class="stat-ico">${icon('file')}</div><div class="stat-val">${t.all}</div><div class="stat-lbl">Informes guardados</div></div>
      <div class="card stat" style="--c:#0ea5e9"><div class="stat-ico">${icon('calendar')}</div><div class="stat-val">${t.today}</div><div class="stat-lbl">Hoy</div></div>
      <div class="card stat" style="--c:#ef4444"><div class="stat-ico">${icon('scalpel')}</div><div class="stat-val">${t.surgeries}</div><div class="stat-lbl">Operaciones</div></div>
      <div class="card stat" style="--c:#a855f7"><div class="stat-ico">${icon('stetho')}</div><div class="stat-val">${t.mine}</div><div class="stat-lbl">Escritos por mí</div></div>
    </div>`);
    list.innerHTML = String(data.reports.length
      ? html`<div class="med-timeline rp-grid">${data.reports.map((r) => reportItem(r, { patient: true, del: isChief() }))}</div>`
      : emptyState('file', repFilter.q || repFilter.kind || repFilter.mine ? 'Sin resultados' : 'Aún no hay informes', repFilter.q || repFilter.kind || repFilter.mine ? 'Prueba con otra búsqueda o filtro.' : 'Cuando el personal escriba informes aparecerán todos aquí.'));
    list.querySelectorAll('[data-delrep]').forEach((b) => {
      b.onclick = async (e) => {
        e.stopPropagation();
        if (!await confirmDialog({ title: 'Borrar informe', message: '¿Borrar este informe? No se puede deshacer.', confirmText: 'Borrar', danger: true, iconName: 'trash' })) return;
        try { await post(`/hospital/staff/reports/${b.dataset.delrep}/delete`); toast('Informe borrado', 'success'); await load(); } catch (ex) { toast(ex.message, 'danger'); }
      };
    });
  };
  el.querySelector('#rp-filter').addEventListener('input', debounce((e) => { repFilter.q = e.target.value; load(); }, 250));
  el.querySelectorAll('#rp-kinds [data-k]').forEach((b) => { b.onclick = () => {
    const k = b.dataset.k;
    if (k === '__mine') { repFilter.mine = !repFilter.mine; repFilter.kind = ''; } else { repFilter.kind = k; repFilter.mine = false; }
    el.querySelectorAll('#rp-kinds [data-k]').forEach((x) => x.classList.toggle('on', x.dataset.k === (repFilter.mine ? '__mine' : repFilter.kind)));
    load();
  }; });
  el.querySelector('#rp-new')?.addEventListener('click', () => reportModal({}, load));
  await load();
  ctx.onEvent = null;
}

/** Buscar pacientes. */
export async function staffPatientsView(el, _p, ctx) {
  let term = sessionStorage.getItem('crp_hv_q') || '';
  el.innerHTML = html`
    ${hvBanner()}
    ${hvTabs('hv/pacientes')}
    <div class="input-icon mb">${icon('search')}<input class="input" id="hv-q" placeholder="Buscar paciente por nombre, DNI, nº de tarjeta o Roblox..." value="${term}"></div>
    <div id="hv-list">${loading()}</div>`;
  const list = el.querySelector('#hv-list');
  let gen = 0;
  const search = async () => {
    const my = ++gen;
    const rows = await api(`/hospital/staff/patients?q=${encodeURIComponent(term)}`);
    if (my !== gen) return;
    list.innerHTML = html`${term.trim().length < 2 ? html`<div class="card-head"><h2 class="muted" style="font-size:14px">Últimos pacientes con tarjeta</h2></div>` : ''}
      ${rows.length ? html`<div class="grid grid-auto">${rows.map((p) => html`
        <div class="person-card" data-go="hv/paciente/${p.id}">
          <img class="avatar avatar-lg avatar-sq" src="${p.avatar}" alt="" referrerpolicy="no-referrer">
          <div class="pc-main">
            <b>${p.name}</b>
            <div class="pc-sub"><span class="mono">${p.dni}</span><span>· ${age(p.birthDate)} años</span></div>
            <div class="pc-sub" style="margin-top:7px">${p.card?.status === 'activa'
              ? html`<span class="pill pill-c" style="--c:${GREEN}">${icon('card', 'i-sm')} ${p.card.number}</span><span class="pill pill-danger">${p.card.bloodType}</span>${p.card.allergies ? html`<span class="pill pill-warn">${icon('alert', 'i-sm')} Alergias</span>` : ''}`
              : html`<span class="pill">Sin tarjeta sanitaria</span>`}</div>
          </div>
          ${icon('chevron')}
        </div>`)}</div>` : emptyState('search', 'Sin resultados', term ? 'Prueba con otro nombre o DNI.' : 'Todavía nadie se ha sacado la tarjeta sanitaria.')}`;
  };
  el.querySelector('#hv-q').addEventListener('input', debounce((e) => { term = e.target.value; sessionStorage.setItem('crp_hv_q', term); search(); }, 250));
  await search();
  ctx.onEvent = null;
}

/** Ficha de un paciente: tarjeta, historial y citas. */
export async function staffPatientView(el, params, ctx) {
  el.innerHTML = loading();
  let data = await api(`/hospital/staff/patients/${encodeURIComponent(params.id)}`);
  const load = async () => { data = await api(`/hospital/staff/patients/${encodeURIComponent(params.id)}`); draw(); };
  const draw = () => {
    const p = data.patient;
    const card = data.card?.status === 'activa' ? data.card : null;
    el.innerHTML = html`
      ${hvBanner()}
      ${hvTabs('hv/pacientes')}
      <div class="flex wrap mb" style="gap:8px">
        <button class="btn btn-sm btn-ghost" data-go="hv/pacientes">${icon('back')} Pacientes</button>
        <div class="grow"></div>
        ${canReport() ? html`<button class="btn btn-sm btn-hv" id="pt-report">${icon('file')} Nuevo informe</button>` : ''}
        ${canReport() && card ? html`<button class="btn btn-sm" id="pt-card">${icon('heart')} Datos médicos</button>` : ''}
        ${isChief() && card ? html`<button class="btn btn-sm btn-ghost" id="pt-revoke" style="color:#fca5a5">${icon('ban')} Anular tarjeta</button>` : ''}
      </div>
      <div class="grid grid-2">
        <div>
          ${card ? healthCard(p, card) : html`<div class="card">${emptyState('card', data.card?.status === 'anulada' ? 'Tarjeta anulada' : 'Sin tarjeta sanitaria', `${p.name} · ${p.dni} · ${age(p.birthDate)} años`)}</div>`}
          ${card ? html`<p class="hint center">Pulsa la tarjeta para ver alergias y contacto.</p>` : ''}
          <div class="card mt">
            <div class="card-head"><h2>${icon('calendar')} Citas</h2><span class="card-sub">${data.appointments.length}</span></div>
            ${data.appointments.length ? html`<div class="list">${data.appointments.slice(0, 12).map((a) => apptRow(a))}</div>` : html`<p class="muted" style="margin:0">Sin citas.</p>`}
          </div>
        </div>
        <div class="card">
          <div class="card-head"><h2>${icon('file')} Historial clínico</h2><span class="card-sub">${data.reports.length} informe${data.reports.length === 1 ? '' : 's'}</span></div>
          ${data.reports.length ? html`<div class="med-timeline">${data.reports.map((r) => reportItem(r, { del: isChief() }))}</div>` : emptyState('file', 'Sin informes', 'Aún no hay informes de este paciente.')}
        </div>
      </div>`;
    bindFlip(el);
    el.querySelector('#pt-report')?.addEventListener('click', () => reportModal({ patient: p }, load));
    el.querySelector('#pt-card')?.addEventListener('click', () => modal({
      title: `Datos médicos · ${p.name}`, iconName: 'heart', color: GREEN, wide: true,
      body: html`<div class="form">${cardFields(card)}</div>`,
      onSubmit: async (_d, form) => { await post(`/hospital/staff/patients/${p.id}/card`, readForm(form)); toast('Datos médicos guardados', 'success'); await load(); },
    }));
    el.querySelector('#pt-revoke')?.addEventListener('click', async () => {
      if (!await confirmDialog({ title: 'Anular tarjeta sanitaria', message: `¿Anular la tarjeta de ${p.name}? No podrá pedir citas hasta que se la vuelva a sacar. El historial se conserva.`, confirmText: 'Anular tarjeta', danger: true, iconName: 'ban' })) return;
      try { await post(`/hospital/staff/patients/${p.id}/card/revoke`); toast('Tarjeta anulada', 'success'); await load(); } catch (ex) { toast(ex.message, 'danger'); }
    });
    el.querySelectorAll('[data-delrep]').forEach((b) => {
      b.onclick = async () => {
        if (!await confirmDialog({ title: 'Borrar informe', message: '¿Borrar este informe del historial? No se puede deshacer.', confirmText: 'Borrar', danger: true, iconName: 'trash' })) return;
        try { await post(`/hospital/staff/reports/${b.dataset.delrep}/delete`); toast('Informe borrado', 'success'); await load(); } catch (ex) { toast(ex.message, 'danger'); }
      };
    });
  };
  draw();
  ctx.onEvent = null;
}

export async function staffUnitsView(el, _p, ctx) {
  await unitsBoard(el, ctx, { zone: 'hospital', header: () => html`${hvBanner()}${hvTabs('hv/personal')}` });
}
