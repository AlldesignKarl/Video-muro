// Zona Policial: panel, avisos, búsqueda, fichas, busca y captura y vehículos buscados.
import { state, api, post, del } from '../api.js';
import { html, raw, icon, money, num, timeAgo, toast, emptyState, loading, modal, confirmDialog, debounce, plate, colorSwatch, age, dateTime } from '../ui.js';
import { dniCard, bindDniFlip } from '../dni.js';
import { licenseCard } from '../licencia.js';
import { policeBanner, policeTabs, alertCard, personCard, recordsTable, tabs, dutyPill, licenseMeter, pointsList } from './common.js';
import { unitsBoard } from './units.js';
import { complaintsAgainstList } from './complaints.js';
import { personErlcBox } from './erlc.js';

const head = (active) => html`${policeBanner()}${policeTabs(active)}`;

/* =========================================================
   Panel
   ========================================================= */
export async function dashboardView(el, _p, ctx) {
  const load = async () => {
    const [s, alerts, team, corps] = await Promise.all([api('/police/stats'), api('/alerts?service=policia'), api('/units?zone=police'), api('/corps').catch(() => null)]);
    const nextPlans = corps ? corps.plans.filter((p) => p.status === 'en_curso' || p.status === 'planificado').slice(0, 3) : [];
    const pinned = corps?.posts.find((p) => p.pinned) || corps?.posts[0];
    const onDuty = team.units.filter((u) => u.duty !== 'fuera');
    const KIND = { multa: ['receipt', '#f59e0b', 'Multa'], arresto: ['gavel', '#ef4444', 'Arresto'], incautacion: ['package', '#a855f7', 'Incautación'] };
    el.innerHTML = html`
      ${head('policia')}
      <div class="grid grid-4">
        <div class="card stat clickable" style="--c:#ef4444" data-go="policia/avisos"><div class="stat-ico">${icon('siren')}</div><div class="stat-val">${s.activeAlerts}</div><div class="stat-lbl">Avisos 112 activos</div></div>
        <div class="card stat clickable" style="--c:#f43f5e" data-go="policia/busca-captura"><div class="stat-ico">${icon('target')}</div><div class="stat-val">${s.wanted}</div><div class="stat-lbl">En busca y captura</div></div>
        <div class="card stat clickable" style="--c:#2f6bff" data-go="policia/vehiculos"><div class="stat-ico">${icon('car')}</div><div class="stat-val">${s.vehicles}</div><div class="stat-lbl">Vehículos buscados</div></div>
        <div class="card stat clickable" style="--c:#22c55e" data-go="policia/agentes"><div class="stat-ico">${icon('users')}</div><div class="stat-val">${team.units.filter((u) => u.duty === 'disponible').length}<span class="dim" style="font-size:16px"> / ${team.units.length}</span></div><div class="stat-lbl">Agentes disponibles · ${team.units.filter((u) => u.online).length} en línea</div></div>
      </div>
      ${corps ? html`<div class="card mt corps-teaser clickable" data-go="policia/canal" style="--f:${corps.corps.color}">
        <div class="ct-logo police-word">POLICÍA</div>
        <div class="grow">
          <div class="card-head" style="margin-bottom:6px"><h2>Canal Policía · ${corps.corps.name}</h2><span class="btn btn-sm btn-ghost">Entrar al canal ${icon('chevron', 'i-sm')}</span></div>
          <div class="ct-cols">
            <div><span class="ct-lbl">${pinned?.pinned ? 'Aviso fijado' : 'Último mensaje'}</span>${pinned ? html`<p><b>${pinned.author.name}:</b> ${pinned.body.length > 140 ? pinned.body.slice(0, 140) + '…' : pinned.body}</p>` : html`<p class="dim">Aún no hay mensajes.</p>`}</div>
            <div><span class="ct-lbl">Próximos planes</span>${nextPlans.length ? nextPlans.map((p) => html`<p>${p.status === 'en_curso' ? html`<span class="pill pill-warn">En curso</span> ` : ''}<b>${p.title}</b> <span class="dim">· ${p.going.length} ${p.going.length === 1 ? 'apuntado' : 'apuntados'}</span></p>`) : html`<p class="dim">Ningún plan abierto.</p>`}</div>
          </div>
        </div>
      </div>` : ''}
      <div class="card mt">
        <div class="card-head"><h2>${icon('users')} Agentes en servicio</h2><button class="btn btn-sm btn-ghost" data-go="policia/agentes">Ver todos los agentes ${icon('chevron', 'i-sm')}</button></div>
        ${onDuty.length ? html`<div class="units-strip">${onDuty.map((u) => html`<div class="unit-chip" style="--f:${u.job.color}"><img src="${u.avatar}" alt="" referrerpolicy="no-referrer"><div><b>${u.name}</b><span>${u.job.rankName} · ${u.job.short}</span></div>${dutyPill(u.duty)}</div>`)}</div>`
          : html`<p class="muted" style="margin:0">Ningún agente se ha puesto disponible u ocupado. Cada agente elige su estado arriba a la derecha.</p>`}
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
        <button class="btn" id="plate-check">${icon('card')} Consultar matrícula</button>
        <button class="btn" id="new-vehicle">${icon('car')} Nuevo vehículo buscado</button>
      </div>`;
    el.querySelector('#new-vehicle').onclick = () => vehicleForm(load);
    el.querySelector('#plate-check').onclick = () => plateLookup(ctx);
  };
  await load();
  ctx.onEvent = (type) => { if (/^(alert|vehicle|wanted|record|duty|corps)/.test(type)) load(); };
}

/** Consulta de matrícula en la DGT: vehículo y titular. */
function plateLookup(ctx) {
  modal({
    title: 'Consultar matrícula · DGT', iconName: 'card', color: '#2f6bff', submitText: 'Consultar', cancelText: 'Cerrar',
    body: html`<div class="form">
      <div class="field"><span>Matrícula</span><input class="input mono" name="plate" maxlength="12" required placeholder="1234 BCD" style="text-transform:uppercase;font-size:18px"></div>
      <div id="plate-res"></div>
    </div>`,
    onSubmit: async (b, form) => {
      const box = form.querySelector('#plate-res');
      try {
        const v = await api(`/police/plate/${encodeURIComponent(b.plate.trim())}`);
        box.innerHTML = html`<div class="row-item clickable" data-person="${v.owner?.id || ''}" style="margin-top:6px">
          ${plate(v.plate)}
          <div class="row-main"><b>${v.model} ${colorSwatch(v.color)}</b><span>${v.type} · ${v.color}</span>
            ${v.owner ? html`<div class="flex" style="margin-top:6px"><img class="avatar" src="${v.owner.avatar}" alt="" referrerpolicy="no-referrer" style="width:28px;height:28px"><b>${v.owner.name}</b><span class="mono dim">${v.owner.dni || ''}</span></div>` : ''}
          </div>${v.owner ? icon('chevron') : ''}
        </div>`.toString();
        box.querySelector('[data-person]')?.addEventListener('click', (e) => {
          const id = e.currentTarget.dataset.person;
          if (id) { form.closest('.modal-backdrop').remove(); ctx.go(`policia/persona/${id}`); }
        });
      } catch (e) {
        box.innerHTML = html`<div class="form-error">${e.message}</div>`.toString();
      }
      return true;
    },
  });
}

/* =========================================================
   Agentes (todos los policías registrados y su estado)
   ========================================================= */
export async function unitsView(el, _p, ctx) {
  await unitsBoard(el, ctx, { zone: 'police', header: () => head('policia/agentes') });
}

/* =========================================================
   Avisos 112 (policía) — reutilizado por la Zona de Emergencias
   ========================================================= */
export async function alertsBoard(el, ctx, { service, header, services }) {
  let closed = false;
  let svc = service;
  const load = async () => {
    const q = new URLSearchParams();
    if (svc || services) q.set('service', svc || services.join(','));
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
  await alertsBoard(el, ctx, { service: 'policia', header: () => html`${head('policia/avisos')}<div class="form-info mb">${icon('info')} Los avisos 112 son conjuntos: los ven y atienden todos los cuerpos (CNP, Mossos y Policía Local). Lo interno de cada cuerpo va en su canal.</div>` });
}

/* =========================================================
   Buscar persona
   ========================================================= */
export async function searchView(el, _p, ctx) {
  el.innerHTML = html`
    ${head('policia/buscar')}
    <div class="card mb">
      <div class="input-icon">${icon('search')}<input class="input" id="q" placeholder="Buscar por nombre, apellidos, DNI, matrícula, usuario de Roblox o de Discord..." autocomplete="off" style="font-size:16px;padding-top:14px;padding-bottom:14px"></div>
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
      ${data.license.has === false ? html`<div class="wanted-banner lic-banner">${icon('car')}<div><b>SIN CARNET DE CONDUCIR</b><span>No ha aprobado el examen teórico: no puede conducir.</span></div></div>` : ''}
      ${data.license.suspended ? html`<div class="wanted-banner lic-banner">${icon('car')}<div><b>CARNET RETIRADO · SIN PUNTOS</b><span>No puede conducir.${data.license.fineId ? ` Tiene pendiente la multa de ${money(data.license.fineAmount)} para recuperarlo.` : ''}</span></div></div>` : ''}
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
              <div><span>Roblox</span><b>${p.roblox || "—"}</b></div>
              <div><span>Discord</span><b>@${p.username}</b></div>
              <div><span>Domicilio</span><b>${d.address}</b></div>
              <div><span>Multas sin pagar</span><b style="color:${t.unpaid ? '#fca5a5' : 'inherit'}">${money(t.unpaid)}</b></div>
            </div>
          </div>
          <div class="id-cards" style="width:min(260px,100%)">
            <div>${dniCard(d, p.avatar, { size: 'sm' })}<div class="dni-hint">DNI · pulsa para girar · <a href="#" id="dni-big">ampliar</a></div></div>
            <div>${licenseCard(d, p.avatar, data.license, { size: 'sm' })}<div class="dni-hint">Permiso de conducir · <a href="#" id="lic-big">ampliar</a></div></div>
          </div>
        </div>
        <div class="btn-row mt" style="border-top:1px solid var(--line);padding-top:16px">
          <button class="btn btn-warn" id="act-fine">${icon('receipt')} Poner multa</button>
          <button class="btn btn-danger" id="act-arrest">${icon('gavel')} Arrestar</button>
          <button class="btn" id="act-seize" style="color:#d8b4fe">${icon('package')} Incautar</button>
          <button class="btn" id="act-points" style="color:#93c5fd" ${data.license.suspended ? raw('disabled title="Ya no le quedan puntos"') : ''}>${icon('car')} Quitar puntos</button>
          <button class="btn" id="act-breath" style="color:#5eead4">${icon('gauge')} Alcoholemia</button>
          ${p.wantedManual
            ? html`<button class="btn btn-ok" id="act-unwant">${icon('check')} Retirar orden de busca</button>`
            : html`<button class="btn btn-solid-danger" id="act-want">${icon('target')} Orden de busca y captura</button>`}
        </div>
        <div id="erlc-person-box"></div>
      </div>
      <div class="grid grid-4 mt">
        <div class="card stat" style="--c:#f59e0b"><div class="stat-ico">${icon('receipt')}</div><div class="stat-val">${t.fines}</div><div class="stat-lbl">Multas totales</div></div>
        <div class="card stat" style="--c:#ef4444"><div class="stat-ico">${icon('euro')}</div><div class="stat-val">${money(t.unpaid)}</div><div class="stat-lbl">Sin pagar</div></div>
        <div class="card stat" style="--c:#f43f5e"><div class="stat-ico">${icon('gavel')}</div><div class="stat-val">${t.arrests}</div><div class="stat-lbl">Arrestos · ${num(t.months)} meses</div></div>
        <div class="card stat" style="--c:#a855f7"><div class="stat-ico">${icon('package')}</div><div class="stat-val">${t.seizures}</div><div class="stat-lbl">Incautaciones</div></div>
      </div>
      <div class="card mt clickable" data-tab="points">${licenseMeter(data.license)}</div>
      <div class="grid grid-2 mt">
        <div class="card stat clickable" style="--c:#2f6bff" data-tab="vehicles"><div class="stat-ico">${icon('car')}</div><div class="stat-val">${t.vehicles}</div><div class="stat-lbl">Vehículos a su nombre</div></div>
        <div class="card stat clickable" style="--c:#0ea5e9" data-tab="licenses"><div class="stat-ico">${icon('gun')}</div><div class="stat-val">${t.licenses}</div><div class="stat-lbl">Licencias de armas en vigor ${t.licenses ? html`· ${data.licenses.filter((l) => l.status === 'activa').map((l) => l.weapon).join(', ')}` : '· no puede llevar ningún arma'}</div></div>
      </div>
      <div class="mt">${tabs([
        { key: 'fines', label: 'Multas', icon: 'receipt' },
        { key: 'arrests', label: 'Arrestos', icon: 'gavel' },
        { key: 'seizures', label: 'Artículos incautados', icon: 'package' },
        { key: 'points', label: 'Carnet · puntos', icon: 'car' },
        { key: 'breath', label: 'Alcoholemia', icon: 'gauge', count: data.breath.filter((x) => x.result !== 'negativo').length },
        { key: 'complaints', label: 'Denuncias', icon: 'gavel', count: (data.complaints || []).length },
        { key: 'vehicles', label: 'Vehículos', icon: 'car', count: t.vehicles },
        { key: 'licenses', label: 'Licencias de armas', icon: 'gun', count: t.licenses },
      ], tab, 'tab')}</div>
      ${tab === 'complaints' ? complaintsAgainstList(data.complaints) : tab === 'breath' ? breathList(data.breath) : tab === 'points' ? pointsList(data.points) : tab === 'vehicles' ? vehiclesList(data.vehicles) : tab === 'licenses' ? licensesList(data.licenses) : recordsTable(tab, data[tab], { admin: isAdmin })}`;

    bindDniFlip(el);
    el.querySelectorAll('[data-tab]').forEach((b) => { b.onclick = () => { tab = b.dataset.tab; load(); }; });
    el.querySelector('#dni-big').onclick = (e) => {
      e.preventDefault();
      const m = modal({ title: `DNI · ${p.name}`, iconName: 'id', body: html`${dniCard(d, p.avatar)}<div class="dni-hint">Pulsa la tarjeta para girarla</div>`, wide: true, cancelText: 'Cerrar' });
      bindDniFlip(m.form);
    };
    el.querySelector('#lic-big').onclick = (e) => {
      e.preventDefault();
      const m = modal({ title: `Permiso de conducir · ${p.name}`, iconName: 'car', body: html`${licenseCard(d, p.avatar, data.license)}<div class="dni-hint">Pulsa la tarjeta para ver categorías y puntos</div>`, wide: true, cancelText: 'Cerrar' });
      bindDniFlip(m.form);
    };
    el.querySelector('#act-fine').onclick = () => fineForm(p, load);
    personErlcBox(el.querySelector('#erlc-person-box'), p);
    el.querySelector('#act-breath').onclick = () => breathForm(p, data.license, () => { tab = 'breath'; load(); }, (reason) => arrestForm(p, load, reason));
    el.querySelector('#act-arrest').onclick = () => arrestForm(p, load);
    el.querySelector('#act-seize').onclick = () => seizureForm(p, load);
    el.querySelector('#act-points').onclick = () => pointsForm(p, data.license, load);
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
    el.querySelectorAll('[data-revoke]').forEach((b) => {
      b.onclick = () => {
        const l = data.licenses.find((x) => x.id === Number(b.dataset.revoke));
        modal({
          title: 'Retirar licencia de armas', iconName: 'gun', color: '#ef4444', submitText: 'Retirar licencia', submitClass: 'btn-solid-danger',
          body: html`<div class="form">
            ${targetLine(p)}
            <p class="muted" style="margin:0">Licencia <b class="mono">${l.number}</b> · ${l.weapon} (nº de serie <span class="mono">${l.serial}</span>). Dejará de poder llevar esa arma.</p>
            <div class="field"><span>Motivo</span><textarea class="input" name="reason" maxlength="200" required placeholder="Ej: Uso indebido del arma en la vía pública"></textarea></div>
            ${officerLine()}
          </div>`,
          onSubmit: async (bd) => { await post(`/police/licenses/${l.id}/revoke`, { reason: bd.reason }); toast(`Licencia de la ${l.weapon} retirada`, 'danger', { iconName: 'gun' }); load(); },
        });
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

function vehiclesList(list) {
  if (!list.length) return emptyState('car', 'Sin vehículos', 'No tiene ningún vehículo matriculado a su nombre.');
  return html`<div class="list">${list.map((v) => html`<div class="row-item">
    ${plate(v.plate)}
    <div class="row-main"><b>${v.model} ${colorSwatch(v.color)}</b><span>${v.type} · ${v.color}${v.custom ? ' · matrícula personalizada' : ''}</span></div>
    <div class="row-end dim" style="font-size:12.5px">Matriculado ${timeAgo(v.createdAt)}</div>
  </div>`)}</div>`;
}

function licensesList(list) {
  if (!list.length) return emptyState('gun', 'Sin licencias de armas', 'No puede llevar ningún arma: si lleva una, es tenencia ilícita.');
  return html`<div class="list">${list.map((l) => html`<div class="row-item" style="${l.status === 'activa' ? '' : 'opacity:.65'}">
    <div style="width:42px;height:42px;border-radius:12px;display:grid;place-items:center;background:rgba(14,165,233,.14);color:#7dd3fc">${icon('gun')}</div>
    <div class="row-main"><b>${l.weapon} <span class="dim">· ${l.weaponType}</span></b>
      <span class="mono">${l.number} · nº de serie ${l.serial}</span>
      <div class="dim" style="font-size:12px;margin-top:3px">${l.licenseName} · expedida ${timeAgo(l.createdAt)}${l.status !== 'activa' ? ` · retirada por ${l.revokedLabel || 'la policía'}: ${l.revokedReason || ''}` : ''}</div>
    </div>
    <div class="row-end">${l.status === 'activa'
      ? html`<span class="pill pill-ok">${icon('check')} En vigor</span><button class="btn btn-sm btn-danger" data-revoke="${l.id}">${icon('ban')} Retirar</button>`
      : html`<span class="pill pill-danger">Retirada</span>`}</div>
  </div>`)}</div>`;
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

function pointsForm(p, lic, done) {
  const rec = state.config.rules.licenseRecoveryFine;
  modal({
    title: 'Quitar puntos del carnet', iconName: 'car', color: '#2f6bff', submitText: 'Quitar puntos', submitClass: 'btn-primary',
    body: html`<div class="form">
      ${targetLine(p)}
      ${licenseMeter(lic, { compact: true })}
      <div class="field"><span>Infracción</span><select class="input" name="code"><option value="">Elige una infracción o escribe el motivo...</option>
        ${state.config.licenseInfractions.map((x, i) => html`<option value="${i}">${x.title} · −${x.points} puntos</option>`)}</select></div>
      <div class="form-row">
        <div class="field"><span>Puntos a quitar <em>· le quedan ${lic.points}</em></span><input class="input" name="points" type="number" min="1" max="${lic.max}" required></div>
        <div class="field"><span>Motivo</span><input class="input" name="reason" maxlength="120" required></div>
      </div>
      <div class="form-error" id="pts-warn" hidden></div>
      ${officerLine()}
    </div>`,
    onOpen: (form) => {
      const warn = form.querySelector('#pts-warn');
      const check = () => {
        const n = Number(form.points.value);
        warn.hidden = !(n >= lic.points);
        warn.innerHTML = html`${icon('alert')} Se quedará <b>sin puntos</b>: carnet retirado y multa automática de ${money(rec)}. No podrá conducir hasta pagarla.`.toString();
      };
      form.code.onchange = () => {
        const x = state.config.licenseInfractions[Number(form.code.value)];
        if (x && form.code.value !== '') { form.points.value = x.points; form.reason.value = x.title; }
        check();
      };
      form.points.oninput = check;
    },
    onSubmit: async (b) => {
      const n = Number(b.points);
      if (!n || n < 1) throw new Error('Pon cuántos puntos le quitas.');
      const r = await post(`/police/person/${encodeURIComponent(p.id)}/points`, { points: n, reason: b.reason });
      if (r.license.suspended) toast(`${p.name} se ha quedado sin puntos: carnet retirado y multa de ${money(rec)}.`, 'danger', { iconName: 'car', title: 'Carnet retirado' });
      else toast(`−${r.removed} puntos a ${p.name}. Le quedan ${r.license.points}.`, 'success', { iconName: 'car' });
      done();
    },
  });
}

/* ---------- Control de alcoholemia ---------- */
const mgl = (v) => `${Number(v).toFixed(2).replace('.', ',')}`;
function breathTierOf(v) {
  const B = state.config.breath;
  return [...B.tiers].reverse().find((t) => v >= t.from) || B.tiers[0];
}
function breathList(rows) {
  if (!rows?.length) return html`<div class="empty">${icon('gauge')}<b>Sin controles</b>No se le ha hecho ninguna prueba de alcoholemia.</div>`;
  const B = state.config.breath;
  return html`<div class="list">${rows.map((r) => {
    const t = r.refused ? B.refused : B.tiers.find((x) => x.key === r.result) || B.tiers[0];
    return html`<div class="row-item breath-row" style="--c:${t.color}">
      <div class="br-val">${r.refused ? icon('ban') : html`<b>${mgl(r.value)}</b><span>mg/l</span>`}</div>
      <div class="row-main"><b>${t.label}</b><span>${dateTime(r.createdAt)}${r.officerLabel ? ` · ${r.officerLabel}` : ''}</span></div>
      <div class="br-pen">${r.fine ? html`<span class="pill pill-danger">${money(r.fine)}</span>` : html`<span class="pill pill-ok">${icon('check')} Sin sanción</span>`}${r.points ? html`<span class="pill">${icon('car')} −${r.points} pts</span>` : ''}</div>
    </div>`;
  })}</div>`;
}

function breathForm(p, lic, done, openArrest) {
  const B = state.config.breath;
  let finished = false;
  const m = modal({
    title: 'Control de alcoholemia', iconName: 'gauge', color: '#14b8a6', submitText: 'Realizar prueba', submitClass: 'btn-primary', wide: true,
    body: html`<div class="breath-grid">
      <div class="breathalyzer" id="bz">
        <div class="bz-tube"></div>
        <div class="bz-body">
          <div class="bz-brand">ETILÓMETRO <b>CRP-7110</b></div>
          <div class="bz-screen"><span class="bz-status" id="bz-status">LISTO</span><b id="bz-val">0,00</b><small>mg/l aire espirado</small></div>
          <div class="bz-bar"><i id="bz-fill"></i></div>
          <div class="bz-leds"><i class="g"></i><i class="a"></i><i class="r"></i></div>
          <div class="bz-scale">${B.tiers.map((t) => html`<span style="--c:${t.color}"><b>${t.from === 0 ? '< 0,25' : `≥ ${mgl(t.from)}`}</b>${t.label}${t.fine ? html` · ${money(t.fine)} · −${t.points} pts` : ''}</span>`)}</div>
        </div>
      </div>
      <div class="form">
        ${targetLine(p)}
        <div class="field"><span>Prueba</span>
          <div class="seg" id="bz-mode">
            <label><input type="radio" name="mode" value="random" checked><span>${icon('gauge')} Soplar <em>tasa al azar</em></span></label>
            <label><input type="radio" name="mode" value="manual"><span>${icon('list')} Introducir tasa</span></label>
            <label><input type="radio" name="mode" value="refused"><span>${icon('ban')} Se niega</span></label>
          </div>
        </div>
        <div class="field" id="bz-manual" hidden><span>Tasa en aire espirado <em>(mg/l)</em></span><input class="input" name="value" inputmode="decimal" placeholder="0,30"></div>
        <div class="bz-note" id="bz-note">El conductor sopla y el etilómetro da la tasa. Límite: <b>${mgl(B.limit)} mg/l</b>. Si da positivo, la multa y los puntos se aplican solos.</div>
        <div class="bz-result" id="bz-result" hidden></div>
        ${lic.suspended ? html`<div class="form-error">${icon('alert')} Ya tiene el carnet retirado: si da positivo solo se pone la multa.</div>` : ''}
        ${officerLine()}
      </div>
    </div>`,
    onOpen: (form) => {
      const manual = form.querySelector('#bz-manual');
      const note = form.querySelector('#bz-note');
      form.querySelectorAll('[name=mode]').forEach((r) => { r.onchange = () => {
        manual.hidden = form.mode.value !== 'manual';
        note.innerHTML = String({
          random: html`El conductor sopla y el etilómetro da la tasa. Límite: <b>${mgl(B.limit)} mg/l</b>. Si da positivo, la multa y los puntos se aplican solos.`,
          manual: html`Pon la tasa que ha dado en el rol. Límite: <b>${mgl(B.limit)} mg/l</b>.`,
          refused: html`Negarse a la prueba es <b>delito</b>: ${money(B.refused.fine)} y −${B.refused.points} puntos.`,
        }[form.mode.value]);
        if (form.mode.value === 'manual') form.value.focus();
      }; });
    },
    onSubmit: async (b, form) => {
      if (finished) { done(); return false; }
      const btn = form.querySelector('[type=submit]');
      const bz = form.querySelector('#bz'), val = form.querySelector('#bz-val'), st = form.querySelector('#bz-status'), fill = form.querySelector('#bz-fill');
      const r = await post(`/police/person/${encodeURIComponent(p.id)}/breath`, { mode: b.mode, value: b.value });
      form.querySelectorAll('[name=mode], [name=value]').forEach((x) => { x.disabled = true; });
      btn.disabled = true;
      const t = r.tier, target = r.test.value ?? 0;
      bz.style.setProperty('--c', t.color);
      if (r.test.refused) {
        st.textContent = 'PRUEBA NO REALIZADA'; val.textContent = '- - -';
        bz.classList.add('done');
      } else {
        bz.classList.add('blowing'); st.textContent = 'SOPLE...';
        const dur = 2300, t0 = performance.now();
        await new Promise((ok) => {
          const step = (now) => {
            const k = Math.min(1, (now - t0) / dur), e = 1 - Math.pow(1 - k, 3);
            val.textContent = mgl(target * e + (k < 1 ? Math.random() * 0.02 : 0));
            fill.style.width = `${k * 100}%`;
            if (k < 1) requestAnimationFrame(step); else ok();
          };
          requestAnimationFrame(step);
        });
        bz.classList.remove('blowing'); bz.classList.add('done');
        val.textContent = mgl(target);
        st.textContent = t.fine ? 'POSITIVO' : 'NEGATIVO';
      }
      const res = form.querySelector('#bz-result');
      res.style.setProperty('--c', t.color);
      res.innerHTML = String(html`<div class="bzr-head">${icon(t.fine ? 'alert' : 'check')}<b>${t.label}</b></div>
        ${t.fine ? html`<ul>
          <li>${icon('receipt')} Multa de <b>${money(t.fine)}</b> puesta automáticamente</li>
          ${r.removed ? html`<li>${icon('car')} −${r.removed} puntos del carnet · le quedan <b>${r.license.points}</b></li>` : ''}
          ${r.license.suspended ? html`<li class="red">${icon('car')} Carnet retirado: no puede conducir hasta pagar ${money(state.config.rules.licenseRecoveryFine)}</li>` : ''}
          ${t.crime ? html`<li class="red">${icon('gavel')} Es delito: puedes registrar el arresto <a href="#" id="bz-arrest">ahora</a></li>` : ''}
        </ul>` : html`<p>Puede seguir circulando. Queda anotado en su ficha.</p>`}`);
      res.hidden = false;
      res.querySelector('#bz-arrest')?.addEventListener('click', (e) => {
        e.preventDefault(); m.close(); done();
        openArrest(`Delito contra la seguridad vial (${r.test.refused ? 'negativa a la prueba de alcoholemia' : `alcoholemia ${mgl(target)} mg/l`})`);
      });
      finished = true;
      btn.disabled = false; btn.textContent = 'Hecho';
      form.querySelector('.modal-foot [data-close]').hidden = true;
      return true;
    },
  });
  m.form.querySelector('.modal-foot [data-close]').addEventListener('click', () => { if (finished) done(); });
  m.form.querySelector('.modal-head [data-close]').addEventListener('click', () => { if (finished) done(); });
}

function arrestForm(p, done, preset = '') {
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
      if (preset) form.reason.value = preset;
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
            <div class="muted mono" style="font-size:12.5px">${p.dni}${p.roblox ? ` · ${p.roblox}` : ""}</div>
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
            ${v.registered?.owner ? html`<div class="flex clickable-owner" data-go="policia/persona/${v.registered.owner.id}" style="margin-top:6px;cursor:pointer"><img class="avatar" src="${v.registered.owner.avatar}" alt="" referrerpolicy="no-referrer" style="width:24px;height:24px"><span>Titular (DGT): <b>${v.registered.owner.name}</b> <span class="mono dim">${v.registered.owner.dni || ''}</span> · ${v.registered.model}</span></div>`
              : v.plate ? html`<div class="dim" style="font-size:12px;margin-top:3px">${icon('alert', 'i-sm')} Matrícula sin registrar en la DGT</div>` : ''}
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

