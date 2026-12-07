// Zona Policial: panel, avisos, búsqueda, fichas, busca y captura y vehículos buscados.
import { state, api, post, del } from '../api.js';
import { html, raw, icon, money, num, timeAgo, toast, emptyState, loading, modal, confirmDialog, debounce, plate, colorSwatch, age } from '../ui.js';
import { dniCard, bindDniFlip } from '../dni.js';
import { policeBanner, policeTabs, alertCard, personCard, recordsTable, tabs } from './common.js';

const head = (active) => html`${policeBanner()}${policeTabs(active)}`;

/* =========================================================
   Panel
   ========================================================= */
export async function dashboardView(el, _p, ctx) {
  const load = async () => {
    const [s, alerts] = await Promise.all([api('/police/stats'), api('/alerts?service=policia')]);
    const KIND = { multa: ['receipt', '#f59e0b', 'Multa'], arresto: ['gavel', '#ef4444', 'Arresto'], incautacion: ['package', '#a855f7', 'Incautación'] };
    el.innerHTML = html`
      ${head('policia')}
      <div class="grid grid-4">
        <div class="card stat clickable" style="--c:#ef4444" data-go="policia/avisos"><div class="stat-ico">${icon('siren')}</div><div class="stat-val">${s.activeAlerts}</div><div class="stat-lbl">Avisos 112 activos</div></div>
        <div class="card stat clickable" style="--c:#f43f5e" data-go="policia/busca-captura"><div class="stat-ico">${icon('target')}</div><div class="stat-val">${s.wanted}</div><div class="stat-lbl">En busca y captura</div></div>
        <div class="card stat clickable" style="--c:#2f6bff" data-go="policia/vehiculos"><div class="stat-ico">${icon('car')}</div><div class="stat-val">${s.vehicles}</div><div class="stat-lbl">Vehículos buscados</div></div>
        <div class="card stat clickable" style="--c:#22c55e" data-go="policia/buscar"><div class="stat-ico">${icon('users')}</div><div class="stat-val">${s.citizens}</div><div class="stat-lbl">Ciudadanos registrados</div></div>
      </div>
      <div class="grid grid-2 mt">
        <div class="card">
          <div class="card-head"><h2>${icon('siren')} Avisos 112 recientes</h2><button class="btn btn-sm btn-ghost" data-go="policia/avisos">Ver todos ${icon('chevron', 'i-sm')}</button></div>
          <div class="list">${alerts.length ? alerts.slice(0, 3).map((a) => alertCard(a, { actions: false })) : emptyState('check', 'Sin avisos activos', 'Todo tranquilo en Castelldefels.')}</div>
        </div>
        <div class="card">
          <div class="card-head"><h2>${icon('list')} Actividad reciente</h2><span class="card-sub">Hoy: ${s.finesToday.n} multas (${money(s.finesToday.total)}) · ${s.arrestsToday} arrestos</span></div>
          <div class="list">${s.recent.length ? s.recent.map((r) => {
            const [ic, c, label] = KIND[r.kind];
            return html`<div class="row-item clickable" ${r.person ? raw(`data-go="policia/persona/${encodeURIComponent(r.person.id)}"`) : ''}>
              <div style="width:38px;height:38px;border-radius:11px;display:grid;place-items:center;background:color-mix(in srgb,${c} 16%,transparent);color:${c}">${icon(ic, 'i-sm')}</div>
              <div class="row-main"><b>${label} · ${r.person?.name || '—'}</b><span>${r.reason} · ${r.officer_label || ''}</span></div>
              <div class="row-end"><div><div class="money">${r.kind === 'multa' ? money(r.value) : r.kind === 'arresto' ? `${r.value} meses` : `${r.value} ud.`}</div><div class="dim" style="font-size:12px">${timeAgo(r.created_at)}</div></div></div>
            </div>`;
          }) : emptyState('list', 'Sin actividad', '')}</div>
        </div>
      </div>
      <div class="btn-row mt">
        <button class="btn btn-primary" data-go="policia/buscar">${icon('search')} Buscar persona</button>
        <button class="btn" id="new-vehicle">${icon('car')} Nuevo vehículo buscado</button>
      </div>`;
    el.querySelector('#new-vehicle').onclick = () => vehicleForm(load);
  };
  await load();
  ctx.onEvent = (type) => { if (/^(alert|vehicle|wanted|record)/.test(type)) load(); };
}

/* =========================================================
   Avisos 112 (policía) — reutilizado por la Zona de Emergencias
   ========================================================= */
export async function alertsBoard(el, ctx, { service, header, services }) {
  let closed = false;
  let svc = service;
  const load = async () => {
    const q = new URLSearchParams();
    if (svc) q.set('service', svc);
    if (closed) q.set('status', 'closed');
    const list = await api(`/alerts?${q}`);
    const pending = list.filter((a) => a.status === 'pendiente').length;
    el.innerHTML = html`
      ${header()}
      <div class="flex wrap between mb">
        ${services ? tabs([{ key: '', label: 'Todos' }, ...services.map((k) => ({ key: k, label: state.config.services[k].name }))], svc || '', 'svc') : html`<div></div>`}
        ${tabs([{ key: 'open', label: 'Activos', icon: 'siren', count: closed ? 0 : pending }, { key: 'closed', label: 'Cerrados', icon: 'check' }], closed ? 'closed' : 'open', 'st')}
      </div>
      <div class="list">${list.length ? list.map((a) => alertCard(a)) : emptyState(closed ? 'list' : 'check', closed ? 'Sin avisos cerrados' : 'Sin avisos activos', closed ? '' : 'Cuando un ciudadano llame al 112 aparecerá aquí al instante.')}</div>`;
    el.querySelectorAll('[data-st]').forEach((b) => { b.onclick = () => { closed = b.dataset.st === 'closed'; load(); }; });
    el.querySelectorAll('[data-svc]').forEach((b) => { b.onclick = () => { svc = b.dataset.svc || undefined; load(); }; });
    el.querySelectorAll('[data-alert]').forEach((b) => {
      b.onclick = async () => {
        b.disabled = true;
        try { await post(`/alerts/${b.dataset.alert}/status`, { status: b.dataset.status }); await load(); } catch (e) { toast(e.message, 'danger'); b.disabled = false; }
      };
    });
  };
  await load();
  ctx.onEvent = (type) => { if (type.startsWith('alert')) load(); };
  const t = setInterval(() => el.querySelectorAll('.alert-card').length && load(), 60000);
  ctx.cleanup = () => clearInterval(t);
}

export async function alertsView(el, _p, ctx) {
  await alertsBoard(el, ctx, { service: 'policia', header: () => head('policia/avisos') });
}

/* =========================================================
   Buscar persona
   ========================================================= */
export async function searchView(el, _p, ctx) {
  el.innerHTML = html`
    ${head('policia/buscar')}
    <div class="card mb">
      <div class="input-icon">${icon('search')}<input class="input" id="q" placeholder="Buscar por nombre, apellidos, DNI, usuario de Roblox o de Discord..." autocomplete="off" style="font-size:16px;padding-top:14px;padding-bottom:14px"></div>
    </div>
    <div id="results">${loading()}</div>`;
  const input = el.querySelector('#q');
  const results = el.querySelector('#results');
  const saved = sessionStorage.getItem('crp_police_q') || '';
  input.value = saved;
  const run = async () => {
    const term = input.value.trim();
    sessionStorage.setItem('crp_police_q', term);
    const list = await api(`/police/search?q=${encodeURIComponent(term)}`);
    if (input.value.trim() !== term) return;
    results.innerHTML = (list.length
      ? html`<div class="muted mb" style="font-size:13px">${list.length} persona${list.length === 1 ? '' : 's'} ${term ? 'encontradas' : 'registradas'}</div><div class="grid grid-auto">${list.map(personCard)}</div>`
      : emptyState('search', 'Sin resultados', 'No hay ninguna persona registrada que coincida.')).toString();
  };
  input.addEventListener('input', debounce(run, 220));
  await run();
  input.focus();
  ctx.onEvent = (type) => { if (type.startsWith('wanted') || type === 'record:new') run(); };
}

/* =========================================================
   Ficha de una persona
   ========================================================= */
export async function personView(el, { id }, ctx) {
  let tab = 'fines';
  const load = async () => {
    const data = await api(`/police/person/${encodeURIComponent(id)}`);
    const p = data.person, t = data.totals, d = p.dniCard;
    const isAdmin = state.perms.admin;
    el.innerHTML = html`
      ${head('policia/buscar')}
      <button class="btn btn-sm btn-ghost mb" data-go="policia/buscar">${icon('back')} Volver a la búsqueda</button>
      ${p.wanted ? html`<div class="wanted-banner pulse-red">${icon('target')}<div><b>BUSCA Y CAPTURA</b><span>${p.wantedManual ? `${p.wantedReason}${p.wantedBy ? ` · Orden de ${p.wantedBy}` : ''}` : ''}${p.wantedManual && p.wantedByFines ? ' · ' : ''}${p.wantedByFines ? `Multas sin pagar: ${money(p.unpaid)}` : ''}</span></div></div>` : ''}
      <div class="card">
        <div class="person-hero">
          <div class="ph-photo"><img src="${p.avatar}" alt="" referrerpolicy="no-referrer"></div>
          <div>
            <h2>${p.name}</h2>
            <div class="flex wrap" style="gap:8px">
              <span class="pill pill-c" style="--c:${p.job.color}">${p.job.rankName} · ${p.job.factionName}</span>
              ${p.wanted ? html`<span class="pill pill-danger">${icon('target')} Busca y captura</span>` : html`<span class="pill pill-ok">${icon('check')} Sin órdenes</span>`}
            </div>
            <div class="kv">
              <div><span>DNI</span><b class="mono">${p.dni}</b></div>
              <div><span>Edad</span><b>${age(d.birthDate)} años</b></div>
              <div><span>Roblox</span><b>${p.roblox}</b></div>
              <div><span>Discord</span><b>@${p.username}</b></div>
              <div><span>Domicilio</span><b>${d.address}</b></div>
              <div><span>Multas sin pagar</span><b style="color:${t.unpaid ? '#fca5a5' : 'inherit'}">${money(t.unpaid)}</b></div>
            </div>
          </div>
          <div style="width:min(260px,100%)">${dniCard(d, p.avatar, { size: 'sm' })}<div class="dni-hint">Pulsa para girar · <a href="#" id="dni-big">ampliar</a></div></div>
        </div>
        <div class="btn-row mt" style="border-top:1px solid var(--line);padding-top:16px">
          <button class="btn btn-warn" id="act-fine">${icon('receipt')} Poner multa</button>
          <button class="btn btn-danger" id="act-arrest">${icon('gavel')} Arrestar</button>
          <button class="btn" id="act-seize" style="color:#d8b4fe">${icon('package')} Incautar</button>
          ${p.wantedManual
            ? html`<button class="btn btn-ok" id="act-unwant">${icon('check')} Retirar orden de busca</button>`
            : html`<button class="btn btn-solid-danger" id="act-want">${icon('target')} Orden de busca y captura</button>`}
        </div>
      </div>
      <div class="grid grid-4 mt">
        <div class="card stat" style="--c:#f59e0b"><div class="stat-ico">${icon('receipt')}</div><div class="stat-val">${t.fines}</div><div class="stat-lbl">Multas totales</div></div>
        <div class="card stat" style="--c:#ef4444"><div class="stat-ico">${icon('euro')}</div><div class="stat-val">${money(t.unpaid)}</div><div class="stat-lbl">Sin pagar</div></div>
        <div class="card stat" style="--c:#f43f5e"><div class="stat-ico">${icon('gavel')}</div><div class="stat-val">${t.arrests}</div><div class="stat-lbl">Arrestos · ${num(t.months)} meses</div></div>
        <div class="card stat" style="--c:#a855f7"><div class="stat-ico">${icon('package')}</div><div class="stat-val">${t.seizures}</div><div class="stat-lbl">Incautaciones</div></div>
      </div>
      <div class="mt">${tabs([
        { key: 'fines', label: 'Multas', icon: 'receipt' },
        { key: 'arrests', label: 'Arrestos', icon: 'gavel' },
        { key: 'seizures', label: 'Artículos incautados', icon: 'package' },
      ], tab, 'tab')}</div>
      ${recordsTable(tab, data[tab], { admin: isAdmin })}`;

    bindDniFlip(el);
    el.querySelectorAll('[data-tab]').forEach((b) => { b.onclick = () => { tab = b.dataset.tab; load(); }; });
    el.querySelector('#dni-big').onclick = (e) => {
      e.preventDefault();
      const m = modal({ title: `DNI · ${p.name}`, iconName: 'id', body: html`${dniCard(d, p.avatar)}<div class="dni-hint">Pulsa la tarjeta para girarla</div>`, wide: true, cancelText: 'Cerrar' });
      bindDniFlip(m.form);
    };
    el.querySelector('#act-fine').onclick = () => fineForm(p, load);
    el.querySelector('#act-arrest').onclick = () => arrestForm(p, load);
    el.querySelector('#act-seize').onclick = () => seizureForm(p, load);
    el.querySelector('#act-want')?.addEventListener('click', () => modal({
      title: 'Orden de busca y captura', iconName: 'target', color: '#ef4444',
      body: html`<div class="form">
        <p class="muted" style="margin:0">Se avisará al instante a todos los agentes conectados.</p>
        <div class="field"><span>Motivo</span><textarea class="input" name="reason" maxlength="200" required placeholder="Ej: Sospechoso del atraco a la joyería de la C. Major"></textarea></div>
      </div>`,
      submitText: 'Emitir orden', submitClass: 'btn-solid-danger',
      onSubmit: async (b) => { await post(`/police/person/${encodeURIComponent(p.id)}/wanted`, { active: true, reason: b.reason }); toast('Orden de busca y captura emitida', 'danger', { iconName: 'target' }); load(); },
    }));
    el.querySelector('#act-unwant')?.addEventListener('click', async () => {
      if (!await confirmDialog({ title: 'Retirar orden', message: `¿Retirar la orden manual de busca y captura de ${p.name}?`, confirmText: 'Retirar' })) return;
      await post(`/police/person/${encodeURIComponent(p.id)}/wanted`, { active: false });
      toast('Orden retirada', 'success'); load();
    });
    el.querySelectorAll('[data-annul]').forEach((b) => {
      b.onclick = async () => {
        if (!await confirmDialog({ title: 'Anular multa', message: 'La multa quedará anulada y no contará para la busca y captura.', confirmText: 'Anular', danger: true })) return;
        try { await post(`/police/fines/${b.dataset.annul}/annul`); toast('Multa anulada', 'success'); load(); } catch (e) { toast(e.message, 'danger'); }
      };
    });
    el.querySelectorAll('[data-del]').forEach((b) => {
      b.onclick = async () => {
        const [kind, rid] = b.dataset.del.split(':');
        if (!await confirmDialog({ title: 'Borrar registro', message: 'Se borrará definitivamente del historial.', confirmText: 'Borrar', danger: true })) return;
        try { await del(`/police/${kind}/${rid}`); toast('Registro borrado', 'success'); load(); } catch (e) { toast(e.message, 'danger'); }
      };
    });
  };
  await load();
  ctx.onEvent = (type, d) => { if ((type === 'record:new' && d.personId === id) || (type.startsWith('wanted') && d.person?.id === id)) load(); };
}

/* ---------- Formularios ---------- */
function codeOptions(filter) {
  const groups = {};
  for (const c of state.config.penalCode.filter(filter)) (groups[c.group] ||= []).push(c);
  return html`<option value="">— Elegir del código penal (opcional) —</option>${Object.entries(groups).map(([g, list]) => html`<optgroup label="${g}">${list.map((c) => html`<option value="${c.id}">${c.title}</option>`)}</optgroup>`)}`;
}

function officerLine() {
  const j = state.me.job;
  return html`<div class="row-item" style="padding:10px 12px"><img class="avatar" src="${state.me.avatar}" alt="" referrerpolicy="no-referrer" style="width:34px;height:34px"><div class="row-main"><b>${state.me.name}</b><span>${j.zone === 'police' ? `${j.rankName} · ${j.factionName}` : 'Administración'} · Agente que firma</span></div></div>`;
}

function targetLine(p) {
  return html`<div class="row-item" style="padding:10px 12px"><img class="avatar gray" src="${p.avatar}" alt="" referrerpolicy="no-referrer" style="width:34px;height:34px"><div class="row-main"><b>${p.name}</b><span class="mono">${p.dni}</span></div></div>`;
}

function fineForm(p, done) {
  const max = state.config.rules.maxFine;
  modal({
    title: 'Poner multa', iconName: 'receipt', color: '#f59e0b', submitText: 'Poner multa', submitClass: 'btn-primary',
    body: html`<div class="form">
      ${targetLine(p)}
      <div class="field"><span>Artículo</span><select class="input" name="code">${codeOptions(() => true)}</select></div>
      <div class="form-row">
        <div class="field"><span>Importe (€) <em>· máx. ${money(max)}</em></span><input class="input" name="amount" type="number" min="1" max="${max}" required></div>
        <div class="field"><span>Motivo</span><input class="input" name="reason" maxlength="120" required></div>
      </div>
      <div class="field"><span>Descripción <em>(qué ha hecho)</em></span><textarea class="input" name="description" maxlength="1000" placeholder="Detalla lo ocurrido..."></textarea></div>
      ${officerLine()}
    </div>`,
    onOpen: (form) => {
      form.code.onchange = () => {
        const c = state.config.penalCode.find((x) => x.id === form.code.value);
        if (c) { form.amount.value = Math.min(c.fine, max); form.reason.value = c.title; }
      };
    },
    onSubmit: async (b) => {
      const amount = Number(b.amount);
      if (!amount || amount < 1) throw new Error('Pon un importe válido.');
      if (amount > max) throw new Error(`El máximo por multa es ${money(max)}.`);
      await post(`/police/person/${encodeURIComponent(p.id)}/fines`, { amount, reason: b.reason, description: b.description });
      toast(`Multa de ${money(amount)} registrada a ${p.name}`, 'success', { iconName: 'receipt' });
      done();
    },
  });
}

function arrestForm(p, done) {
  modal({
    title: 'Registrar arresto', iconName: 'gavel', color: '#ef4444', submitText: 'Registrar arresto', submitClass: 'btn-solid-danger',
    body: html`<div class="form">
      ${targetLine(p)}
      <div class="field"><span>Delito</span><select class="input" name="code">${codeOptions((c) => c.months > 0)}</select></div>
      <div class="form-row">
        <div class="field"><span>Meses de prisión</span><input class="input" name="months" type="number" min="1" max="${state.config.rules.maxArrestMonths}" required></div>
        <div class="field"><span>Motivo / cargos</span><input class="input" name="reason" maxlength="160" required></div>
      </div>
      <div class="field"><span>Descripción <em>(qué ha hecho)</em></span><textarea class="input" name="description" maxlength="1500" required placeholder="Relato de los hechos, lugar, implicados, pruebas..."></textarea></div>
      ${officerLine()}
    </div>`,
    onOpen: (form) => {
      form.code.onchange = () => {
        const c = state.config.penalCode.find((x) => x.id === form.code.value);
        if (c) {
          form.months.value = c.months;
          form.reason.value = form.reason.value && !state.config.penalCode.some((x) => x.title === form.reason.value) ? `${form.reason.value}, ${c.title}` : c.title;
        }
      };
    },
    onSubmit: async (b) => {
      await post(`/police/person/${encodeURIComponent(p.id)}/arrests`, { months: Number(b.months), reason: b.reason, description: b.description });
      toast(`Arresto registrado: ${p.name} · ${b.months} meses`, 'success', { iconName: 'gavel' });
      done();
    },
  });
}

const SEIZE_ITEMS = ['Pistola', 'Subfusil', 'Rifle', 'Escopeta', 'Munición', 'Cuchillo', 'Bate', 'Ganzúa', 'Marihuana (g)', 'Cocaína (g)', 'Dinero en efectivo (€)', 'Dinero negro (€)', 'Vehículo', 'Inhibidor', 'Explosivos', 'Joyas robadas', 'Teléfono robado'];

function seizureForm(p, done) {
  modal({
    title: 'Incautar artículo', iconName: 'package', color: '#a855f7', submitText: 'Registrar incautación',
    body: html`<div class="form">
      ${targetLine(p)}
      <div class="form-row">
        <div class="field"><span>Artículo</span><input class="input" name="item" list="seize-items" maxlength="80" required placeholder="Ej: Pistola"><datalist id="seize-items">${SEIZE_ITEMS.map((i) => html`<option value="${i}">`)}</datalist></div>
        <div class="field"><span>Cantidad</span><input class="input" name="quantity" type="number" min="1" value="1" required></div>
      </div>
      <div class="field"><span>Motivo</span><input class="input" name="reason" maxlength="120" required placeholder="Ej: Tenencia ilícita de armas"></div>
      <div class="field"><span>Descripción</span><textarea class="input" name="description" maxlength="1000" placeholder="Dónde se encontró, número de serie, etc."></textarea></div>
      ${officerLine()}
    </div>`,
    onSubmit: async (b) => {
      await post(`/police/person/${encodeURIComponent(p.id)}/seizures`, { item: b.item, quantity: Number(b.quantity), reason: b.reason, description: b.description });
      toast(`Incautado: ${b.quantity}× ${b.item}`, 'success', { iconName: 'package' });
      done();
    },
  });
}

/* =========================================================
   Busca y captura
   ========================================================= */
export async function wantedView(el, _p, ctx) {
  const load = async () => {
    const list = await api('/police/wanted');
    el.innerHTML = html`
      ${head('policia/busca-captura')}
      <div class="flex between wrap mb">
        <p class="muted" style="margin:0">Personas con orden de busca y captura. Entra automáticamente quien supere ${money(state.config.rules.wantedFineThreshold)} en multas sin pagar.</p>
        <span class="pill pill-danger">${list.length} en busca</span>
      </div>
      ${list.length ? html`<div class="grid grid-auto">${list.map((p) => html`
        <div class="wanted-card" data-go="policia/persona/${p.id}">
          <img src="${p.avatar}" alt="" referrerpolicy="no-referrer">
          <div style="min-width:0">
            <div class="wc-tag">SE BUSCA</div>
            <b>${p.name}</b>
            <div class="muted mono" style="font-size:12.5px">${p.dni} · ${p.roblox}</div>
            <div style="margin-top:8px;display:grid;gap:4px;font-size:12.5px">
              ${p.wantedManual ? html`<span>${icon('alert', 'i-sm')} ${p.wantedReason}</span><span class="dim">${p.wantedBy || ''} · ${p.wantedAt ? timeAgo(p.wantedAt) : ''}</span>` : ''}
              ${p.wantedByFines ? html`<span style="color:#fca5a5">${icon('receipt', 'i-sm')} Multas sin pagar: ${money(p.unpaid)}</span>` : ''}
            </div>
          </div>
        </div>`)}</div>` : emptyState('check', 'Nadie en busca y captura', 'Las órdenes aparecerán aquí al instante.')}`;
  };
  await load();
  ctx.onEvent = (type) => { if (type.startsWith('wanted') || type === 'record:new') load(); };
}

/* =========================================================
   Vehículos buscados
   ========================================================= */
function vehicleForm(done) {
  modal({
    title: 'Nuevo vehículo buscado', iconName: 'car', color: '#2f6bff', submitText: 'Emitir alerta a todas las unidades',
    body: html`<div class="form">
      <p class="muted" style="margin:0">Pon la matrícula o, si no la sabes, el tipo de vehículo y el color. Todos los agentes recibirán una notificación.</p>
      <div class="form-row-3">
        <div class="field"><span>Matrícula</span><input class="input mono" name="plate" maxlength="10" placeholder="1234 ABC" style="text-transform:uppercase"></div>
        <div class="field"><span>Modelo / tipo</span><input class="input" name="model" maxlength="40" placeholder="Ej: Todoterreno, Falcon..."></div>
        <div class="field"><span>Color</span><input class="input" name="color" maxlength="30" placeholder="Ej: Negro"></div>
      </div>
      <div class="field"><span>Motivo</span><textarea class="input" name="reason" maxlength="200" required placeholder="Ej: Huida tras atraco en la gasolinera"></textarea></div>
    </div>`,
    onSubmit: async (b) => {
      if (!b.plate.trim() && !b.model.trim()) throw new Error('Pon al menos la matrícula o el tipo de vehículo.');
      await post('/police/vehicles', b);
      done?.();
    },
  });
}

export async function vehiclesView(el, _p, ctx) {
  let resolved = false;
  let filter = '';
  const load = async () => {
    const list = await api(`/police/vehicles${resolved ? '?status=localizado' : ''}`);
    const f = filter.toLowerCase();
    const shown = f ? list.filter((v) => [v.plate, v.model, v.color, v.reason].join(' ').toLowerCase().includes(f)) : list;
    el.innerHTML = html`
      ${head('policia/vehiculos')}
      <div class="flex wrap between mb">
        ${tabs([{ key: 'active', label: 'Buscados', icon: 'car', count: resolved ? 0 : list.length }, { key: 'done', label: 'Localizados', icon: 'check' }], resolved ? 'done' : 'active', 'vt')}
        <div class="flex">
          <div class="input-icon" style="width:260px">${icon('search')}<input class="input" id="vf" placeholder="Filtrar matrícula, modelo..." value="${filter}"></div>
          <button class="btn btn-primary" id="new">${icon('plus')} Nuevo</button>
        </div>
      </div>
      <div class="list">${shown.length ? shown.map((v) => html`
        <div class="row-item" style="${resolved ? '' : 'border-color:rgba(47,107,255,.35)'}">
          ${plate(v.plate)}
          <div class="row-main">
            <b>${[v.model, v.color].filter(Boolean).join(' · ') || 'Vehículo'} ${colorSwatch(v.color)}</b>
            <span>${v.reason}</span>
            <div class="dim" style="font-size:12px;margin-top:3px">${v.officer_label} · ${timeAgo(v.created_at)}${v.resolved_at ? ` · localizado por ${v.resolved_by} ${timeAgo(v.resolved_at)}` : ''}</div>
          </div>
          <div class="row-end">${resolved ? html`<span class="pill pill-ok">${icon('check')} Localizado</span>` : html`<button class="btn btn-sm btn-ok" data-found="${v.id}">${icon('check')} Localizado</button>`}</div>
        </div>`) : emptyState(resolved ? 'list' : 'car', resolved ? 'Ningún vehículo localizado' : 'Ningún vehículo buscado', resolved ? '' : 'Pulsa «Nuevo» para emitir una alerta a todas las unidades.')}</div>`;
    el.querySelectorAll('[data-vt]').forEach((b) => { b.onclick = () => { resolved = b.dataset.vt === 'done'; load(); }; });
    el.querySelector('#new').onclick = () => vehicleForm(load);
    const vf = el.querySelector('#vf');
    vf.oninput = debounce(() => { filter = vf.value; load().then(() => { const n = el.querySelector('#vf'); n.focus(); n.setSelectionRange(n.value.length, n.value.length); }); }, 250);
    el.querySelectorAll('[data-found]').forEach((b) => {
      b.onclick = async () => {
        b.disabled = true;
        try { await post(`/police/vehicles/${b.dataset.found}/resolve`); toast('Vehículo marcado como localizado', 'success'); load(); } catch (e) { toast(e.message, 'danger'); b.disabled = false; }
      };
    });
  };
  await load();
  ctx.onEvent = (type) => { if (type.startsWith('vehicle')) load(); };
}

