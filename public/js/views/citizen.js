// Vistas del ciudadano: DNI, banco, empleo, multas y 112.
import { state, api, post } from '../api.js';
import { html, raw, icon, money, dateTime, date, timeAgo, toast, emptyState, duration, age, loading, confirmDialog, modal } from '../ui.js';
import { dniCard, bindDniFlip } from '../dni.js';
import { licenseCard } from '../licencia.js';
import { SERVICE_ICON, factionIcon, alertCard, recordsTable, tabs, licenseMeter, pointsList } from './common.js';

/* =========================================================
   DNI (pantalla de inicio)
   ========================================================= */
let homeCard = 'dni';
export async function dniView(el, _p, ctx) {
  const draw = () => {
    const me = state.me, d = me.dni, j = me.job;
    const lic = me.license || { points: 12, max: 12, suspended: false };
    const hour = new Date().getHours();
    const greet = hour < 7 ? 'Buenas noches' : hour < 14 ? 'Buenos días' : hour < 21 ? 'Buenas tardes' : 'Buenas noches';
    el.innerHTML = html`
      <div class="welcome">
        <div><h1>${greet}, ${d.firstName}</h1><p>Bienvenido/a a la tablet de ${state.config.serverName}</p></div>
        <div class="btn-row">
          <button class="btn" id="flip">${icon('flip')} Girar ${homeCard === 'carnet' ? 'carnet' : 'DNI'}</button>
          <button class="btn btn-danger" data-go="112">${icon('siren')} Llamar al 112</button>
        </div>
      </div>
      ${me.dniAuto ? html`<div class="auto-dni-banner">
        <div class="adb-ico">${icon('id')}</div>
        <div class="grow"><b>Tu DNI se ha creado automáticamente</b><span>Lleva tu nombre de Discord y datos de ejemplo. Completa tus apellidos, fecha de nacimiento, sexo y usuario de Roblox (solo se puede hacer una vez).</span></div>
        <button class="btn btn-primary" id="complete-dni">${icon('check')} Completar mis datos</button>
      </div>` : ''}
      ${me.wanted ? html`<div class="wanted-banner pulse-red">${icon('target')}<div><b>ESTÁS EN BUSCA Y CAPTURA</b><span>${me.wantedReason || `Tienes ${money(me.unpaid)} en multas sin pagar. Paga tus multas para salir de busca y captura.`}</span></div><button class="btn btn-sm btn-solid-danger" style="margin-left:auto" data-go="multas">Ver multas</button></div>` : ''}
      <div class="home-grid">
        <div>
          <div class="card-switch" role="tablist">
            <button class="${homeCard === 'dni' ? 'on' : ''}" data-card="dni">${icon('id')} DNI</button>
            <button class="${homeCard === 'carnet' ? 'on' : ''}" data-card="carnet" style="--c:${lic.suspended ? '#dc2626' : lic.points <= 4 ? '#d97706' : '#16a34a'}">${icon('car')} Carnet de conducir <span class="pts">${lic.suspended ? 'Retirado' : `${lic.points} pts`}</span></button>
          </div>
          ${homeCard === 'carnet' ? licenseCard(d, me.avatar, lic, { id: 'my-dni' }) : dniCard(d, me.avatar, { id: 'my-dni' })}
          <div class="dni-hint">${homeCard === 'carnet' ? html`Pulsa la tarjeta para ver categorías y puntos${lic.suspended ? html` · <a href="#/multas">pagar la multa y recuperarlo</a>` : ''}` : 'Pulsa la tarjeta para ver el reverso'}</div>
        </div>
        <div class="grid">
          <div class="quick">
            <div class="q" data-go="banco" style="--c:#22c55e"><div class="q-ico">${icon('wallet')}</div><span>Saldo</span><b>${money(me.money)}</b></div>
            <div class="q" data-go="empleo" style="--c:${j.color}"><div class="q-ico">${icon(factionIcon(j.faction))}</div><span>Empleo</span><b style="font-size:16px">${j.rankName}</b></div>
            <div class="q" data-go="banco" style="--c:#7c9bff"><div class="q-ico">${icon('coins')}</div><span>Nómina</span><b>${me.salary.amount <= 0 ? 'Sin sueldo' : me.salary.available ? 'Disponible' : duration(me.salary.nextClaim - Date.now()).slice(0, 5) + ' h'}</b></div>
            <div class="q" data-go="multas" style="--c:${me.unpaid ? '#ef4444' : '#22c55e'}"><div class="q-ico">${icon('receipt')}</div><span>Multas</span><b>${me.unpaid ? money(me.unpaid) : 'Ninguna'}</b></div>
          </div>
          <div class="card">
            <div class="card-head"><h2>${icon('user')} Datos personales</h2></div>
            <div class="kv" style="margin-top:0">
              <div><span>DNI</span><b class="mono">${d.dni}</b></div>
              <div><span>Edad</span><b>${age(d.birthDate)} años</b></div>
              <div><span>Roblox</span><b>${me.roblox || "Sin poner"}</b></div>
              <div><span>Discord</span><b>@${me.username}</b></div>
              <div><span>Expedición</span><b>${date(d.issuedAt)}</b></div>
              <div><span>Validez</span><b>${date(d.expiresAt)}</b></div>
            </div>
          </div>
        </div>
      </div>`;
    bindDniFlip(el);
    el.querySelectorAll('[data-card]').forEach((b) => { b.onclick = () => { homeCard = b.dataset.card; draw(); }; });
    el.querySelector('#flip').onclick = () => el.querySelector('#my-dni').classList.toggle('flipped');
    el.querySelector('#complete-dni')?.addEventListener('click', () => completeDni(draw));
  };
  draw();
  ctx.onEvent = (type) => { if (type === 'me') draw(); };
}

/* =========================================================
   Banco
   ========================================================= */
const TX_ICON = { nomina: 'coins', bizum: 'send', multa: 'receipt', admin: 'crown', ingreso: 'arrowDown' };

const pay = (n) => (n > 0 ? money(n) : 'Sin sueldo');

export async function bankView(el, _p, ctx) {
  el.innerHTML = loading();
  let data = await api('/bank');
  let timer = null;

  const draw = () => {
    const s = data.salary, j = data.job;
    el.innerHTML = html`
      <div class="page-head"><div><h1>Banco</h1><p>Banc de Castelldefels · Tu cuenta corriente</p></div></div>
      <div class="grid grid-2">
        <div class="bank-card">
          <div class="bc-top"><div class="bc-bank">${icon('bank')} BANC DE CASTELLDEFELS</div><span style="opacity:.8;font-size:12px">CUENTA ONLINE</span></div>
          <div class="bc-chip"></div>
          <div class="bc-bal"><span>Saldo disponible</span><b id="balance">${money(data.money)}</b><div class="bc-iban">${data.iban}</div></div>
        </div>
        <div class="card salary-box">
          <div class="card-head" style="margin:0"><h2>${icon('coins')} Nómina</h2><span class="pill pill-c" style="--c:${j.color}">${j.rankName} · ${j.short}</span></div>
          <div><div class="salary-amount">${s.amount > 0 ? money(s.amount) : 'Sin sueldo'}</div><div class="muted" style="font-size:13px">Se cobra cada ${state.config.rules.salaryCooldownHours} horas${s.lastClaim ? ` · último cobro ${timeAgo(s.lastClaim)}` : ''}</div>
            ${s.staff ? html`<div class="salary-split"><span>${j.rankName} <b>${money(s.job)}</b></span><span style="--c:${s.staff.color}">${icon('star', 'i-sm')} ${s.staff.name} <b>+${money(s.staff.salary)}</b></span></div>` : ''}</div>
          <button class="btn btn-lg ${s.available && s.amount > 0 ? 'btn-primary' : ''}" id="claim" ${s.available && s.amount > 0 ? '' : 'disabled'}>
            ${icon(s.available ? 'coins' : 'clock')} <span id="claim-txt">${s.amount <= 0 ? 'Tu rol no tiene sueldo' : s.available ? `Cobrar ${money(s.amount)}` : `Disponible en ${duration(s.nextClaim - Date.now())}`}</span>
          </button>
        </div>
      </div>
      <div class="grid grid-2 mt">
        <div class="card">
          <div class="card-head"><h2>${icon('send')} Enviar Bizum</h2></div>
          <form class="form" id="bizum" autocomplete="off">
            <div class="field"><span>DNI del destinatario</span><input class="input mono" name="dni" maxlength="9" required placeholder="12345678Z" style="text-transform:uppercase"><small class="hint" id="bizum-who">&nbsp;</small></div>
            <div class="form-row">
              <div class="field"><span>Importe (€)</span><input class="input" name="amount" type="number" min="1" max="${state.config.rules.maxTransfer}" required></div>
              <div class="field"><span>Concepto</span><input class="input" name="concept" maxlength="60" placeholder="Bizum"></div>
            </div>
            <div class="form-error" hidden></div>
            <button class="btn btn-primary">${icon('send')} Enviar</button>
          </form>
        </div>
        <div class="card">
          <div class="card-head"><h2>${icon('list')} Movimientos</h2><span class="card-sub">${data.transactions.length} últimos</span></div>
          <div class="list scroll" style="max-height:360px;overflow:auto">
            ${data.transactions.length ? data.transactions.map((t) => html`
              <div class="row-item">
                <div class="nav-ico" style="--c:${t.amount >= 0 ? '#22c55e' : '#ef4444'};width:36px;height:36px;border-radius:10px;display:grid;place-items:center;background:color-mix(in srgb,var(--c) 16%,transparent);color:var(--c)">${icon(TX_ICON[t.type] || 'euro', 'i-sm')}</div>
                <div class="row-main"><b>${t.description || t.type}</b><span>${dateTime(t.created_at)}</span></div>
                <div class="row-end money ${t.amount >= 0 ? 'pos' : 'neg'}">${t.amount >= 0 ? '+' : ''}${money(t.amount)}</div>
              </div>`) : emptyState('list', 'Sin movimientos', '')}
          </div>
        </div>
      </div>`;

    const btn = el.querySelector('#claim');
    btn.onclick = async () => {
      btn.disabled = true;
      try {
        const r = await post('/bank/salary');
        toast(`Has cobrado tu nómina de ${money(r.amount)}`, 'success', { title: 'Nómina cobrada', iconName: 'coins' });
        data = await api('/bank');
        state.me.money = data.money; state.me.salary = data.salary;
        draw();
      } catch (e) { toast(e.message, 'danger'); btn.disabled = false; }
    };
    clearInterval(timer);
    if (!s.available) {
      timer = setInterval(() => {
        const left = s.nextClaim - Date.now();
        const t = el.querySelector('#claim-txt');
        if (!t) return clearInterval(timer);
        if (left <= 0) { clearInterval(timer); api('/bank').then((d) => { data = d; draw(); }); return; }
        t.textContent = `Disponible en ${duration(left)}`;
      }, 1000);
    }

    const form = el.querySelector('#bizum');
    const who = el.querySelector('#bizum-who');
    form.dni.addEventListener('input', async () => {
      const v = form.dni.value.trim().toUpperCase();
      if (!/^\d{8}[A-Z]$/.test(v)) { who.innerHTML = '&nbsp;'; return; }
      try { const r = await api(`/bank/lookup/${v}`); who.innerHTML = html`${icon('check', 'i-sm')} ${r.name}`; who.style.color = '#86efac'; } catch (e) { who.textContent = e.message; who.style.color = '#fca5a5'; }
    });
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const err = form.querySelector('.form-error');
      err.hidden = true;
      const body = Object.fromEntries(new FormData(form).entries());
      const ok = await confirmDialog({ title: 'Confirmar Bizum', message: `¿Enviar ${money(Number(body.amount))} al DNI ${body.dni.toUpperCase()}?`, confirmText: 'Enviar', iconName: 'send' });
      if (!ok) return;
      try {
        await post('/bank/transfer', { ...body, dni: body.dni.toUpperCase() });
        toast('Bizum enviado correctamente', 'success', { iconName: 'send' });
        data = await api('/bank');
        state.me.money = data.money;
        draw();
      } catch (ex) { err.textContent = ex.message; err.hidden = false; }
    });
  };
  draw();
  ctx.cleanup = () => clearInterval(timer);
  ctx.onEvent = async (type) => { if (type === 'me') { data = await api('/bank'); draw(); } };
}

/* =========================================================
   Empleo
   ========================================================= */
export async function jobView(el, _p, ctx) {
  const draw = () => {
    const j = state.me.job;
    const f = state.config.factions[j.faction];
    const zoneTxt = { police: 'Acceso a la Zona Policial', emergency: 'Acceso a la Zona de Emergencias', tow: 'Acceso a la Zona Grúa', hospital: 'Acceso al panel del Hospital de Viladecans' }[j.zone] || 'Sin acceso a zonas de servicio';
    el.innerHTML = html`
      <div class="page-head"><div><h1>Mi empleo</h1><p>Tu puesto de trabajo y tu sueldo en ${state.config.serverName}</p></div></div>
      <div class="job-hero" style="--c:${j.color}">
        <div class="jh-ico">${icon(factionIcon(j.faction))}</div>
        <div class="grow"><h2>${j.rankName}</h2><p>${j.factionName} · ${zoneTxt}</p></div>
        <div style="text-align:right"><div class="muted" style="font-size:12px;text-transform:uppercase;letter-spacing:.1em">Sueldo / 24 h</div><div style="font-size:30px;font-weight:800">${pay(j.salary + (state.me.staff?.salary || 0))}</div>${state.me.staff ? html`<div class="muted" style="font-size:12.5px">${money(j.salary)} empleo + ${money(state.me.staff.salary)} ${state.me.staff.name}</div>` : ''}</div>
      </div>
      ${state.me.staff ? html`<div class="staff-banner mt" style="--c:${state.me.staff.color}"><div class="sb-ico">${icon('star')}</div><div class="grow"><b>${state.me.staff.name} de ${state.config.serverName}</b><span>Cargo del servidor: cobras ${money(state.me.staff.salary)} extra con cada nómina, aparte de tu empleo.</span></div></div>` : ''}
      <div class="grid grid-2 mt">
        <div class="card" style="--c:${j.color}">
          <div class="card-head"><h2>${icon('arrowUp')} Escalafón · ${j.factionName}</h2></div>
          <div class="ladder">
            ${f.ranks.map((r, i) => html`<div class="rung ${i === j.rank ? 'current' : ''}"><span class="lvl">${i + 1}</span><b class="grow">${r.name}</b>${i === j.rank ? html`<span class="pill pill-c" style="--c:${j.color}">Tu rango</span>` : ''}<span class="money">${pay(r.salary)}</span></div>`).reverse()}
          </div>
        </div>
        <div class="card">
          <div class="card-head"><h2>${icon('briefcase')} Empleos de la ciudad</h2></div>
          <div class="list">
            ${Object.entries(state.config.factions).map(([k, x]) => html`<div class="row-item" style="--c:${x.color}">
              <div style="width:36px;height:36px;border-radius:10px;display:grid;place-items:center;background:color-mix(in srgb,var(--c) 18%,transparent);color:var(--c)">${icon(factionIcon(k), 'i-sm')}</div>
              <div class="row-main"><b>${x.name}</b><span>${x.ranks.length} rango${x.ranks.length > 1 ? 's' : ''}${k === j.faction ? ' · tu empleo actual' : ''}</span></div>
              <div class="row-end money">${x.ranks.length > 1 ? `${money(x.ranks[0].salary)} – ${money(x.ranks[x.ranks.length - 1].salary)}` : pay(x.ranks[0].salary)}</div>
            </div>`)}
          </div>
          <p class="hint mt" style="display:flex;gap:8px;align-items:center">${icon('lock', 'i-sm')} Solo la administración del servidor puede cambiar tu empleo y tu rango.</p>
        </div>
      </div>`;
  };
  draw();
  ctx.onEvent = (type) => { if (type === 'me') draw(); };
}

/* =========================================================
   Multas y antecedentes
   ========================================================= */
export async function recordView(el, _p, ctx) {
  let tab = 'fines';
  el.innerHTML = loading();
  let data = await api('/my/record');
  const draw = () => {
    const w = data.wanted, th = data.threshold;
    const pct = Math.min(100, (w.unpaid / th) * 100);
    const pending = data.fines.filter((f) => f.status === 'pendiente');
    el.innerHTML = html`
      <div class="page-head"><div><h1>Multas y antecedentes</h1><p>Consulta y paga tus multas desde aquí</p></div></div>
      ${w.wanted ? html`<div class="wanted-banner">${icon('target')}<div><b>BUSCA Y CAPTURA</b><span>${w.manual ? w.reason : `Tienes más de ${money(th)} en multas sin pagar.`}</span></div></div>` : ''}
      <div class="card mb">
        ${licenseMeter(data.license)}
        ${data.license.suspended ? html`<div class="lic-recover">
          <div>${icon('alert')} <span>Te has quedado <b>sin puntos</b> y no puedes conducir. Paga la multa de ${money(data.license.fineAmount || state.config.rules.licenseRecoveryFine)} y recuperas los ${data.license.max} puntos al momento.</span></div>
          ${data.license.fineId ? html`<button class="btn btn-primary" data-pay="${data.license.fineId}" ${data.money < data.license.fineAmount ? raw('disabled title="Saldo insuficiente"') : ''}>${icon('euro')} Pagar ${money(data.license.fineAmount)} y recuperar el carnet</button>` : ''}
        </div>` : ''}
      </div>
      <div class="grid grid-3">
        <div class="card stat" style="--c:#ef4444"><div class="stat-ico">${icon('receipt')}</div><div class="stat-val">${money(w.unpaid)}</div><div class="stat-lbl">Multas sin pagar (${pending.length})</div></div>
        <div class="card stat" style="--c:#22c55e"><div class="stat-ico">${icon('wallet')}</div><div class="stat-val">${money(data.money)}</div><div class="stat-lbl">Saldo en el banco</div></div>
        <div class="card">
          <div class="card-head" style="margin-bottom:10px"><h2>${icon('target')} Límite de busca y captura</h2></div>
          <div class="progress"><div style="width:${pct}%;background-position:${pct}% 0"></div></div>
          <p class="hint" style="margin:10px 0 0">${money(w.unpaid)} de ${money(th)}. Si superas ${money(th)} en multas sin pagar, entrarás en <b>busca y captura</b>.</p>
        </div>
      </div>
      <div class="mt">${tabs([
        { key: 'fines', label: 'Multas', icon: 'receipt', count: pending.length },
        { key: 'arrests', label: 'Arrestos', icon: 'gavel' },
        { key: 'seizures', label: 'Incautaciones', icon: 'package' },
        { key: 'points', label: 'Carnet · puntos', icon: 'car' },
      ], tab, 'tab')}</div>
      <div id="rec"></div>`;
    const rec = el.querySelector('#rec');
    if (tab === 'fines') {
      rec.innerHTML = data.fines.length ? html`<div class="list">${data.fines.map((f) => html`
        <div class="row-item">
          <div style="width:42px;height:42px;border-radius:12px;display:grid;place-items:center;background:rgba(245,158,11,.14);color:#fcd34d">${icon('receipt')}</div>
          <div class="row-main"><b>${f.reason}</b><span>${dateTime(f.created_at)} · ${f.officer_label || ''}</span>${f.description ? html`<div class="desc">${f.description}</div>` : ''}</div>
          <div class="row-end"><span class="money" style="font-size:17px">${money(f.amount)}</span>
            ${f.status === 'pendiente' ? html`<button class="btn btn-sm btn-primary" data-pay="${f.id}" ${data.money < f.amount ? raw('disabled title="Saldo insuficiente"') : ''}>${icon('euro')} Pagar</button>` : f.status === 'pagada' ? html`<span class="pill pill-ok">${icon('check')} Pagada</span>` : html`<span class="pill">Anulada</span>`}
          </div>
        </div>`)}</div>`.toString() : emptyState('check', 'No tienes multas', 'Sigue así 👌').toString();
    } else if (tab === 'points') {
      rec.innerHTML = pointsList(data.points).toString();
    } else {
      rec.innerHTML = recordsTable(tab, data[tab]).toString();
    }
    el.querySelectorAll('[data-tab]').forEach((b) => { b.onclick = () => { tab = b.dataset.tab; draw(); }; });
    el.querySelectorAll('[data-pay]').forEach((b) => {
      b.onclick = async () => {
        const f = data.fines.find((x) => x.id === Number(b.dataset.pay));
        const carnet = f.kind === 'carnet';
        if (!await confirmDialog({ title: carnet ? 'Recuperar el carnet' : 'Pagar multa', message: `Se cobrarán ${money(f.amount)} de tu cuenta por: ${f.reason}.${carnet ? ` Al pagarla recuperas los ${state.config.rules.licensePoints} puntos del carnet.` : ''}`, confirmText: 'Pagar', iconName: carnet ? 'car' : 'euro' })) return;
        try {
          await post(`/my/fines/${f.id}/pay`);
          toast(carnet ? `Carnet recuperado: vuelves a tener ${state.config.rules.licensePoints} puntos.` : 'Multa pagada', 'success', { iconName: carnet ? 'car' : 'check' });
          data = await api('/my/record');
          draw();
        } catch (e) { toast(e.message, 'danger'); }
      };
    });
  };
  draw();
  ctx.onEvent = async (type) => { if (type === 'me') { data = await api('/my/record'); draw(); } };
}

/* =========================================================
   Emergencias 112
   ========================================================= */
export async function emergencyView(el, _p, ctx) {
  let mine = await api('/my/alerts');
  // La grúa tiene su propia página («Llamar a la grúa»).
  const svc = Object.fromEntries(Object.entries(state.config.services).filter(([k]) => k !== 'grua'));
  const draw = () => {
    el.innerHTML = html`
      <div class="page-head"><div><h1>Emergencias 112</h1><p>Avisa a la Policía, a los Bomberos o a los Sanitarios</p></div></div>
      <div class="grid grid-2">
        <div class="card">
          <form class="form" id="alert-form" autocomplete="off">
            <div class="field"><span>¿A quién necesitas?</span>
              <div class="service-pick">
                ${Object.entries(svc).map(([k, s], i) => html`<label><input type="radio" name="service" value="${k}" ${i === 0 ? 'checked' : ''}><div class="sp" style="--c:${s.color}"><div class="sp-ico">${icon(SERVICE_ICON[k])}</div>${s.name}</div></label>`)}
              </div>
            </div>
            <div class="field"><span>Ubicación</span><div class="input-icon">${icon('pin')}<input class="input" name="location" maxlength="60" required placeholder="Código postal o calle (ej: 204, Gasolinera)"></div></div>
            <div class="field"><span>¿Qué está pasando?</span><textarea class="input" name="message" maxlength="500" required placeholder="Describe la emergencia: qué ocurre, cuántas personas, vehículos implicados..."></textarea></div>
            <div class="form-error" hidden></div>
            <button class="btn btn-solid-danger btn-lg">${icon('siren')} Enviar aviso al 112</button>
            <p class="hint" style="margin:0">Las llamadas falsas al 112 se sancionan.</p>
          </form>
        </div>
        <div class="card">
          <div class="card-head"><h2>${icon('phone')} Mis avisos</h2></div>
          <div class="list">${mine.filter((a) => a.service !== 'grua').length ? mine.filter((a) => a.service !== 'grua').map((a) => alertCard(a, { actions: false })) : emptyState('siren', 'Sin avisos', 'Aquí verás el estado de tus avisos.')}</div>
        </div>
      </div>`;
    const form = el.querySelector('#alert-form');
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const err = form.querySelector('.form-error');
      const btn = form.querySelector('button');
      err.hidden = true; btn.disabled = true;
      try {
        const a = await post('/alerts', Object.fromEntries(new FormData(form).entries()));
        toast(`Aviso enviado a ${state.config.services[a.service].name}. Mantén la calma, una unidad lo atenderá.`, 'success', { title: '112', iconName: 'siren' });
        mine = await api('/my/alerts');
        draw();
      } catch (ex) { err.textContent = ex.message; err.hidden = false; btn.disabled = false; }
    });
  };
  draw();
  ctx.onEvent = async (type) => { if (type === 'me') { mine = await api('/my/alerts'); if (!el.querySelector('#alert-form textarea')?.value) draw(); } };
}


/** Completar el DNI automático con los datos de verdad del personaje (una vez). */
function completeDni(redraw) {
  const me = state.me, d = me.dni;
  const maxBirth = new Date(Date.now() - 16 * 365.25 * 864e5).toISOString().slice(0, 10);
  modal({
    title: 'Completar mis datos del DNI', iconName: 'id', color: '#7c9bff', wide: true, submitText: 'Guardar mi DNI',
    body: html`
      <p class="hint" style="margin:0 0 14px">Tu número de DNI (<b class="mono">${d.dni}</b>), tu dinero y todo lo demás se quedan igual. Revisa bien los datos: <b>solo se pueden cambiar una vez</b>.</p>
      <div class="form">
        <div class="form-row">
          <div class="field"><span>Nombre</span><input class="input" name="firstName" maxlength="24" required value="${d.firstName}"></div>
          <div class="field"><span>Primer apellido</span><input class="input" name="lastName1" maxlength="24" required value="${d.lastName1}" placeholder="Ej: García"></div>
        </div>
        <div class="form-row">
          <div class="field"><span>Segundo apellido <em>(opcional)</em></span><input class="input" name="lastName2" maxlength="24" value="${d.lastName2}" placeholder="Ej: López"></div>
          <div class="field"><span>Sexo</span>
            <div class="seg"><label><input type="radio" name="sex" value="M" ${d.sex !== 'F' ? 'checked' : ''}><span>Hombre (M)</span></label><label><input type="radio" name="sex" value="F" ${d.sex === 'F' ? 'checked' : ''}><span>Mujer (F)</span></label></div>
          </div>
        </div>
        <div class="form-row">
          <div class="field"><span>Fecha de nacimiento</span><input class="input" type="date" name="birthDate" required min="1926-01-01" max="${maxBirth}" value="${d.birthDate}"></div>
          <div class="field"><span>Lugar de nacimiento</span><input class="input" name="birthPlace" maxlength="30" value="${d.birthPlace}"></div>
        </div>
        <div class="form-row">
          <div class="field"><span>Domicilio <em>(opcional)</em></span><input class="input" name="address" maxlength="40" value="${d.address}"></div>
          <div class="field"><span>Usuario de Roblox</span><input class="input" name="roblox" maxlength="20" required placeholder="Tu usuario en ERLC" autocapitalize="off" spellcheck="false" value="${me.roblox || ''}"><small class="hint">Se usará tu avatar de Roblox como foto.</small></div>
        </div>
      </div>`,
    onSubmit: async (data) => {
      if (!data.lastName1?.trim()) throw new Error('Pon tu primer apellido.');
      if (!data.roblox?.trim()) throw new Error('Pon tu usuario de Roblox.');
      const r = await post('/dni/complete', data);
      state.me = r.user;
      toast('¡DNI completado!', 'success');
      redraw();
    },
  });
}
