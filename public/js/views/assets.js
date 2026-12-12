// Vistas del ciudadano: vehículos (matrículas), licencias de armas y llamar a la grúa.
import { state, api, post } from '../api.js';
import { html, raw, icon, money, date, timeAgo, toast, emptyState, loading, confirmDialog, modal, plate, colorSwatch } from '../ui.js';
import { alertCard, licenseMeter } from './common.js';

const COLORS = ['Blanco', 'Negro', 'Gris', 'Plata', 'Rojo', 'Azul', 'Verde', 'Amarillo', 'Naranja', 'Marrón', 'Morado', 'Rosa', 'Beige', 'Granate', 'Dorado', 'Celeste'];

/* =========================================================
   Mis vehículos · matriculación (DGT)
   ========================================================= */
export async function vehiclesView(el, _p, ctx) {
  const r = state.config.rules;
  el.innerHTML = loading();
  let data = await api('/my/vehicles');

  const draw = () => {
    const full = data.vehicles.length >= r.maxVehicles;
    el.innerHTML = html`
      <div class="page-head"><div><h1>Mis vehículos</h1><p>DGT · Matricula tus vehículos. La policía verá a nombre de quién está cada matrícula.</p></div>
        <span class="pill">${data.vehicles.length} / ${r.maxVehicles} vehículos · Saldo ${money(data.money)}</span></div>
      ${state.me.license?.suspended ? html`<div class="form-error mb">${icon('car')} <span>Tienes el <b>carnet retirado</b> (0 puntos): no puedes conducir. Paga la multa en <a data-go="multas"><b>Multas y antecedentes</b></a> para recuperarlo.</span></div>` : ''}
      ${state.me.license ? html`<div class="card mb">${licenseMeter(state.me.license, { compact: true })}</div>` : ''}
      <div class="grid grid-2">
        <div class="card">
          <div class="card-head"><h2>${icon('plus')} Matricular un vehículo</h2></div>
          <form class="form" id="veh-form" autocomplete="off">
            <div class="plate-preview" id="plate-prev">${plate('0000 XXX')}</div>
            <div class="form-row">
              <div class="field"><span>Tipo de vehículo</span><select class="input" name="type" required>${state.config.vehicleTypes.map((t) => html`<option>${t}</option>`)}</select></div>
              <div class="field"><span>Color</span><input class="input" name="color" list="veh-colors" maxlength="24" required placeholder="Ej: Negro"><datalist id="veh-colors">${COLORS.map((c) => html`<option value="${c}">`)}</datalist></div>
            </div>
            <div class="field"><span>Marca y modelo</span><input class="input" name="model" maxlength="40" required placeholder="Ej: Seat León, Falcon Stallion, Chevlon Camion..."></div>
            <div class="field"><span>Matrícula</span>
              <div class="seg">
                <label><input type="radio" name="kind" value="random" checked><span>Aleatoria · ${money(r.plateFee)}</span></label>
                <label><input type="radio" name="kind" value="custom"><span>Personalizada · ${money(r.customPlateFee)}</span></label>
              </div>
            </div>
            <div class="field" id="custom-box" hidden><span>Tu matrícula <em>(2 a 8 letras o números)</em></span><input class="input mono" name="plate" maxlength="10" placeholder="Ej: CRP 01" style="text-transform:uppercase;font-size:17px"></div>
            <div class="form-error" hidden></div>
            <button class="btn btn-primary btn-lg" ${full ? raw('disabled') : ''}>${icon('card')} <span id="veh-btn">Matricular por ${money(r.plateFee)}</span></button>
            ${full ? html`<p class="hint" style="margin:0">Has llegado al máximo de ${r.maxVehicles} vehículos. Da de baja alguno para matricular otro.</p>` : html`<p class="hint" style="margin:0">La matrícula aleatoria es como las españolas (4 números y 3 letras). Se cobra de tu cuenta del banco.</p>`}
          </form>
        </div>
        <div class="card">
          <div class="card-head"><h2>${icon('car')} Permisos de circulación</h2><span class="card-sub">${data.vehicles.length} a tu nombre</span></div>
          ${data.vehicles.length ? html`<div class="list">${data.vehicles.map((v) => html`
            <div class="veh-card">
              ${plate(v.plate)}
              <div class="row-main"><b>${v.model} ${colorSwatch(v.color)}</b><span>${v.type} · ${v.color}</span><span class="dim" style="font-size:12px">Matriculado el ${date(v.createdAt)}${v.custom ? ' · personalizada' : ''}</span></div>
              <button class="btn btn-sm btn-ghost" data-remove="${v.id}" title="Dar de baja">${icon('trash')}</button>
            </div>`)}</div>` : emptyState('car', 'Sin vehículos', 'Matricula tu primer vehículo con el formulario.')}
        </div>
      </div>`;

    const form = el.querySelector('#veh-form');
    const prev = el.querySelector('#plate-prev');
    const custom = () => form.kind.value === 'custom';
    const update = () => {
      el.querySelector('#custom-box').hidden = !custom();
      el.querySelector('#veh-btn').textContent = `Matricular por ${money(custom() ? r.customPlateFee : r.plateFee)}`;
      prev.innerHTML = plate(custom() ? (form.plate.value.trim().toUpperCase() || 'TU MATRÍCULA') : '0000 XXX').toString();
    };
    form.addEventListener('input', update);
    form.addEventListener('change', update);
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const err = form.querySelector('.form-error');
      err.hidden = true;
      const b = Object.fromEntries(new FormData(form).entries());
      const fee = custom() ? r.customPlateFee : r.plateFee;
      if (custom() && !b.plate.trim()) { err.textContent = 'Escribe la matrícula que quieres.'; err.hidden = false; return; }
      if (!await confirmDialog({ title: 'Matricular vehículo', message: `${b.model} (${b.color}) · Se cobrarán ${money(fee)} de tu cuenta.`, confirmText: `Pagar ${money(fee)}`, iconName: 'card' })) return;
      try {
        const res = await post('/my/vehicles', { type: b.type, model: b.model, color: b.color, plate: custom() ? b.plate : '' });
        toast(`Vehículo matriculado: ${res.vehicle.plate}`, 'success', { title: 'DGT', iconName: 'car' });
        state.me.money = res.money;
        data = await api('/my/vehicles');
        draw();
      } catch (ex) { err.textContent = ex.message; err.hidden = false; }
    });
    el.querySelectorAll('[data-remove]').forEach((b) => {
      b.onclick = async () => {
        const v = data.vehicles.find((x) => x.id === Number(b.dataset.remove));
        if (!await confirmDialog({ title: 'Dar de baja', message: `¿Dar de baja el ${v.model} con matrícula ${v.plate}? La matrícula quedará libre y no se devuelve la tasa.`, confirmText: 'Dar de baja', danger: true, iconName: 'trash' })) return;
        try { await post(`/my/vehicles/${v.id}/remove`); toast(`${v.plate} dado de baja`, 'success'); data = await api('/my/vehicles'); draw(); } catch (ex) { toast(ex.message, 'danger'); }
      };
    });
  };
  draw();
  ctx.onEvent = async (type) => { if (type === 'me') { data = await api('/my/vehicles'); if (!el.querySelector('#veh-form [name=model]')?.value) draw(); } };
}

/* =========================================================
   Licencias de armas (una licencia = un arma concreta)
   ========================================================= */
export async function weaponsView(el, _p, ctx) {
  el.innerHTML = loading();
  let data = await api('/my/weapons');

  const REQ = {
    pendiente: ['pill-warn', 'clock', 'Pendiente del staff'],
    aceptada: ['pill-ok', 'check', 'Aceptada'],
    rechazada: ['pill-danger', 'x', 'Rechazada'],
    cancelada: ['', 'x', 'Retirada'],
  };
  const requestCard = (r) => html`<div class="wreq ${r.status}">
    <div class="wreq-top"><b>${icon('gun', 'i-sm')} ${r.weapon}</b><span class="pill ${REQ[r.status][0]}">${icon(REQ[r.status][1], 'i-sm')} ${REQ[r.status][2]}</span></div>
    <p class="wreq-reason">${r.reason}</p>
    <small class="muted">Solicitud nº ${r.id} · ${timeAgo(r.createdAt)} · ${money(r.price)}${r.status === 'pendiente' ? ' reservados' : r.status === 'aceptada' ? '' : ' devueltos'}</small>
    ${r.status === 'rechazada' && r.note ? html`<div class="form-error" style="margin:8px 0 0">${icon('alert')} <span><b>Motivo:</b> ${r.note}</span></div>` : ''}
    ${r.status === 'aceptada' ? html`<div class="form-info" style="margin:8px 0 0">${icon('check')} <span>Aceptada por ${r.decidedLabel || 'el staff'} ${timeAgo(r.decidedAt)}${r.note ? ` · «${r.note}»` : ''}</span></div>` : ''}
    ${r.status === 'pendiente' ? html`<div class="btn-row" style="margin:10px 0 0"><button class="btn btn-sm btn-ghost" data-cancel="${r.id}">${icon('x', 'i-sm')} Retirar solicitud</button></div>` : ''}
  </div>`;

  // Pedir licencia: el arma exacta y por qué la quiere. Va al staff (y al canal de Discord de licencias).
  const ask = (weaponId) => {
    const pend = new Set(data.requests.filter((r) => r.status === 'pendiente').map((r) => r.weaponId));
    const has = new Set(data.licenses.filter((l) => l.status === 'activa').map((l) => l.weaponId));
    const opts = state.config.weapons.filter((w) => !has.has(w.id) && !pend.has(w.id));
    if (!opts.length) { toast('Ya tienes (o has pedido) todas las licencias del catálogo.', 'info'); return; }
    if (!opts.some((w) => data.money >= w.price)) { toast(`No tienes saldo suficiente: la licencia más barata cuesta ${money(Math.min(...opts.map((w) => w.price)))}.`, 'warning'); return; }
    modal({
      title: 'Pedir licencia de armas', iconName: 'gun', color: '#0ea5e9', submitText: 'Enviar solicitud', wide: true,
      body: html`
        <div class="form-info mb">${icon('info')} <span>Tu solicitud la revisa el <b>staff</b>. Se reserva el precio de la licencia; si te la rechazan o la retiras, <b>se te devuelve</b>.</span></div>
        <label class="field"><span>¿Qué arma quieres?</span>
          <select class="input" name="weaponId" required>${opts.map((w) => html`<option value="${w.id}" ${w.id === weaponId ? 'selected' : ''} ${data.money < w.price ? 'disabled' : ''}>${w.name} · ${w.type} · Clase ${w.license} · ${money(w.price)}${data.money < w.price ? ' (sin saldo)' : ''}</option>`)}</select></label>
        <label class="field"><span>¿Por qué la quieres?</span>
          <textarea class="input" name="reason" rows="5" maxlength="800" required placeholder="Ej.: trabajo de escolta privado y necesito defensa personal; no tengo antecedentes..."></textarea></label>
        <p class="hint" style="margin:0">Cuéntalo bien: el staff decide con esto. Mínimo 15 letras.</p>`,
      onSubmit: async (f) => {
        const res = await post('/my/weapons', { weaponId: f.weaponId, reason: f.reason });
        toast(`Solicitud enviada al staff · ${res.request.weapon}. Te avisaremos en la tablet cuando la revisen.`, 'success', { title: 'Licencia de armas', iconName: 'gun' });
        state.me.money = res.money;
        data = await api('/my/weapons'); draw();
      },
    });
  };

  const draw = () => {
    const active = data.licenses.filter((l) => l.status === 'activa');
    const has = new Set(active.map((l) => l.weaponId));
    const pend = new Set(data.requests.filter((r) => r.status === 'pendiente').map((r) => r.weaponId));
    el.innerHTML = html`
      <div class="page-head"><div><h1>Licencias de armas</h1><p>Intervención de Armas · Policía Nacional</p></div>
        <div class="btn-row" style="margin:0"><span class="pill">Saldo ${money(data.money)}</span>
        <button class="btn btn-primary" id="ask" ${data.blocked ? 'disabled' : ''}>${icon('send')} Pedir licencia</button></div></div>
      <div class="form-info mb">${icon('info')} <span>Las licencias <b>no se compran directamente</b>: las pides explicando por qué la quieres y el <b>staff</b> decide. Cada licencia autoriza <b>UN arma concreta</b>: si te paran con un arma que no está en tus licencias, es <b>tenencia ilícita</b>.</span></div>
      ${data.blocked ? html`<div class="form-error mb">${icon('ban')} ${data.blocked}</div>` : ''}
      ${data.requests.length ? html`
        <div class="card-head"><h2>${icon('clock')} Mis solicitudes</h2></div>
        <div class="wreq-list mb">${data.requests.slice(0, 8).map(requestCard)}</div>` : ''}
      ${active.length ? html`
        <div class="card-head"><h2>${icon('gun')} Mis licencias en vigor</h2></div>
        <div class="grid grid-auto mb">${active.map(licenseCard)}</div>` : ''}
      <div class="card-head mt"><h2>${icon('list')} Catálogo · elige el arma exacta</h2><span class="card-sub">Edad mínima del personaje: ${state.config.rules.weaponMinAge} años</span></div>
      <div class="weapon-grid">${state.config.weapons.map((w) => {
        const owned = has.has(w.id);
        const waiting = pend.has(w.id);
        const poor = data.money < w.price;
        return html`<div class="weapon-card ${owned ? 'owned' : ''}">
          <div class="wc-top"><div class="wc-ico">${icon('gun')}</div><span class="pill pill-c" style="--c:#0ea5e9">Clase ${w.license}</span></div>
          <b>${w.name}</b>
          <span class="muted">${w.type} · ${state.config.licenseClasses[w.license]}</span>
          <div class="wc-foot">
            <span class="money" style="font-size:18px">${money(w.price)}</span>
            ${owned ? html`<span class="pill pill-ok">${icon('check')} Ya la tienes</span>`
              : waiting ? html`<span class="pill pill-warn">${icon('clock')} Pendiente</span>`
              : html`<button class="btn btn-sm btn-primary" data-ask="${w.id}" ${data.blocked || poor ? raw(`disabled title="${data.blocked ? 'No puedes pedir licencias' : 'Saldo insuficiente'}"`) : ''}>${icon('send')} Solicitar</button>`}
          </div>
        </div>`;
      })}</div>
      ${data.licenses.length > active.length ? html`
        <div class="card-head mt"><h2>${icon('ban')} Licencias retiradas</h2></div>
        <div class="grid grid-auto">${data.licenses.filter((l) => l.status !== 'activa').map(licenseCard)}</div>` : ''}`;

    el.querySelector('#ask').onclick = () => ask();
    el.querySelectorAll('[data-ask]').forEach((b) => { b.onclick = () => ask(b.dataset.ask); });
    el.querySelectorAll('[data-cancel]').forEach((b) => {
      b.onclick = async () => {
        if (!await confirmDialog({ title: 'Retirar solicitud', message: 'El staff ya no la verá y se te devuelve el dinero reservado.', confirmText: 'Retirar', iconName: 'gun' })) return;
        b.disabled = true;
        try { const res = await post(`/my/weapons/requests/${b.dataset.cancel}/cancel`, {}); state.me.money = res.money; data = await api('/my/weapons'); draw(); toast('Solicitud retirada y dinero devuelto.', 'success'); }
        catch (ex) { toast(ex.message, 'danger'); b.disabled = false; }
      };
    });
  };

  const licenseCard = (l) => html`<div class="license-card ${l.status !== 'activa' ? 'revoked' : ''}">
    <div class="lc-head"><span>REINO DE ESPAÑA · INTERVENCIÓN DE ARMAS</span><b>LICENCIA DE ARMAS ${l.licenseClass}</b></div>
    <div class="lc-body">
      <img src="${state.me.avatar}" alt="" referrerpolicy="no-referrer">
      <div>
        <div class="lc-k">Titular</div><div class="lc-v">${state.me.name} · <span class="mono">${state.me.dni.dni}</span></div>
        <div class="lc-k">Arma autorizada (única)</div><div class="lc-v lc-weapon">${l.weapon} <span>· ${l.weaponType}</span></div>
        <div class="lc-row"><div><div class="lc-k">Nº licencia</div><div class="lc-v mono">${l.number}</div></div><div><div class="lc-k">Nº de serie</div><div class="lc-v mono">${l.serial}</div></div></div>
      </div>
    </div>
    <div class="lc-foot">${l.status === 'activa'
      ? html`<span>${icon('check', 'i-sm')} En vigor · expedida el ${date(l.createdAt)}</span>`
      : html`<span>${icon('ban', 'i-sm')} Retirada ${timeAgo(l.revokedAt)}${l.revokedReason ? `: ${l.revokedReason}` : ''}</span>`}</div>
  </div>`;

  draw();
  ctx.onEvent = async (type) => { if (type === 'me' || type === 'me:update') { data = await api('/my/weapons'); if (!document.querySelector('.modal-backdrop')) draw(); } };
}

/* =========================================================
   Llamar a la grúa
   ========================================================= */
const TOW_REASONS = ['Avería', 'Accidente', 'Pinchazo', 'Sin combustible / batería', 'Vehículo mal aparcado', 'Vehículo abandonado', 'Otro'];

export async function towView(el, _p, ctx) {
  el.innerHTML = loading();
  let [mine, veh] = await Promise.all([api('/my/alerts'), api('/my/vehicles')]);
  const draw = () => {
    const calls = mine.filter((a) => a.service === 'grua');
    el.innerHTML = html`
      <div class="page-head"><div><h1>Llamar a la grúa</h1><p>Taller y Grúa de Castelldefels · Te avisamos cuando la grúa vaya de camino</p></div></div>
      <div class="grid grid-2">
        <div class="card" style="--c:#a855f7">
          <form class="form" id="tow-form" autocomplete="off">
            <div class="tow-hero"><div class="th-ico th-logo">${icon('logo:mapfre')}</div><div><b>Servicio de grúa</b><span>Averías, accidentes y retirada de vehículos</span></div></div>
            <div class="field"><span>¿Qué vehículo?</span>
              <select class="input" name="vehicle">
                ${veh.vehicles.map((v) => html`<option value="${v.plate} · ${v.model} ${v.color}">${v.plate} · ${v.model} (${v.color})</option>`)}
                <option value="">Otro vehículo (lo describo abajo)</option>
              </select>
            </div>
            <div class="form-row">
              <div class="field"><span>Motivo</span><select class="input" name="reason">${TOW_REASONS.map((x) => html`<option>${x}</option>`)}</select></div>
              <div class="field"><span>Ubicación</span><div class="input-icon">${icon('pin')}<input class="input" name="location" maxlength="60" required placeholder="Código postal o calle"></div></div>
            </div>
            <div class="field"><span>Detalles <em>(opcional)</em></span><textarea class="input" name="details" maxlength="300" placeholder="Ej: Rueda pinchada en la rotonda, el coche no arranca..."></textarea></div>
            <div class="form-error" hidden></div>
            <button class="btn btn-lg" style="background:#a855f7;color:#fff;border-color:#a855f7">${icon('truck')} Pedir grúa</button>
          </form>
        </div>
        <div class="card">
          <div class="card-head"><h2>${icon('phone')} Mis avisos a la grúa</h2></div>
          <div class="list">${calls.length ? calls.map((a) => alertCard(a, { actions: false })) : emptyState('truck', 'Sin avisos', 'Aquí verás si la grúa va de camino.')}</div>
        </div>
      </div>`;
    const form = el.querySelector('#tow-form');
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const err = form.querySelector('.form-error');
      const btn = form.querySelector('button');
      err.hidden = true;
      const b = Object.fromEntries(new FormData(form).entries());
      if (!b.vehicle && !b.details.trim()) { err.textContent = 'Describe el vehículo en los detalles (modelo, color, matrícula).'; err.hidden = false; return; }
      const message = [`${b.reason}.`, b.vehicle ? `Vehículo: ${b.vehicle}.` : '', b.details.trim()].filter(Boolean).join(' ').slice(0, 500);
      btn.disabled = true;
      try {
        await post('/alerts', { service: 'grua', location: b.location, message });
        toast('La grúa ha recibido tu aviso. Te avisaremos cuando vaya de camino.', 'success', { title: 'Grúa', iconName: 'truck', color: '#a855f7' });
        mine = await api('/my/alerts');
        draw();
      } catch (ex) { err.textContent = ex.message; err.hidden = false; btn.disabled = false; }
    });
  };
  draw();
  ctx.onEvent = async (type) => { if (type === 'me') { mine = await api('/my/alerts'); if (!el.querySelector('#tow-form [name=location]')?.value) draw(); } };
}
