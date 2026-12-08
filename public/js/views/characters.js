// Mis personajes (PJ): la cuenta puede tener varios personajes, cada uno con su DNI, dinero y empleo.
// Cuántos se pueden tener lo decide la moderación. Aquí se crean y se cambia entre ellos.
import { state, api, post } from '../api.js';
import { html, icon, money, toast, loading, confirmDialog, timeAgo } from '../ui.js';

/** Cambiar de personaje: la tablet se recarga entera con el nuevo PJ. */
export async function switchTo(id) {
  await post('/characters/switch', { id });
  sessionStorage.setItem('crp_entered', '1');
  location.hash = '#/dni';
  location.reload();
}

export async function charactersView(el) {
  el.innerHTML = loading();
  const d = await api('/characters');
  const bySlot = new Map(d.chars.map((c) => [c.slot, c]));
  const cards = [];
  for (let slot = 1; slot <= Math.max(d.slots, ...d.chars.map((c) => c.slot)); slot++) {
    const c = bySlot.get(slot);
    const locked = slot > d.slots;
    if (!c) {
      cards.push(html`<div class="pj-card pj-empty">
        <div class="pj-num">PJ ${slot}</div>
        <div class="pj-plus">${icon('plus')}</div>
        <b>Hueco libre</b><span class="muted">Crea un personaje nuevo con su propio DNI.</span>
        <button class="btn btn-primary btn-block" data-new>${icon('plus')} Crear PJ ${slot}</button>
      </div>`);
      continue;
    }
    cards.push(html`<div class="pj-card${c.active ? ' pj-active' : ''}${locked ? ' pj-locked' : ''}">
      <div class="pj-num">PJ ${slot}${c.active ? html` <span class="pill pill-ok">Jugando ahora</span>` : ''}${locked ? html` <span class="pill">${icon('lock', 'i-sm')} Bloqueado</span>` : ''}</div>
      <img class="pj-avatar" src="${c.avatar}" alt="" referrerpolicy="no-referrer">
      <b class="pj-name">${c.name}</b>
      ${c.registered ? html`<span class="pj-dni">DNI ${c.dni}</span>` : html`<span class="muted">Falta sacarle el DNI</span>`}
      <div class="pj-stats">
        <div><span>Empleo</span><b style="color:${c.job.color}">${c.job.rankName}</b></div>
        <div><span>Dinero</span><b>${c.registered ? money(c.money) : '—'}</b></div>
      </div>
      <small class="muted">Última vez: ${timeAgo(c.lastLogin)}</small>
      ${c.active ? html`<button class="btn btn-block" disabled>${icon('check')} Es tu personaje actual</button>`
        : locked ? html`<button class="btn btn-block" disabled>${icon('lock')} Pide más PJ a la moderación</button>`
          : html`<button class="btn btn-primary btn-block" data-use="${c.id}">${icon('swap')} ${c.registered ? 'Usar este PJ' : 'Seguir con su DNI'}</button>`}
    </div>`);
  }
  el.innerHTML = html`
    <div class="welcome">
      <div><h1>Mis personajes</h1><p>Tu cuenta puede tener <b>${d.slots} ${d.slots === 1 ? 'personaje' : 'personajes'}</b>. Cada uno tiene su propio DNI, dinero, empleo, vehículos y multas.</p></div>
    </div>
    ${d.slots <= 1 ? html`<div class="card muted" style="margin-bottom:16px">${icon('info')} Tu cuenta solo tiene un personaje. Si has comprado más en el servidor, pide a la moderación que te los active.</div>` : ''}
    <div class="pj-grid">${cards}</div>
    <p class="muted" style="margin-top:16px;font-size:13px">${icon('info', 'i-sm')} Puedes cambiar de personaje cuando quieras. El dinero no se puede pasar de un PJ a otro.</p>`;

  el.addEventListener('click', async (e) => {
    const use = e.target.closest('[data-use]');
    const nw = e.target.closest('[data-new]');
    if (!use && !nw) return;
    const btn = use || nw;
    try {
      if (nw) {
        const ok = await confirmDialog({ title: 'Crear personaje nuevo', message: 'Vas a crear un personaje nuevo y entrar con él para sacarle el DNI. Podrás volver a tus otros personajes cuando quieras.', confirmText: 'Crear y sacar DNI', iconName: 'plus' });
        if (!ok) return;
        btn.disabled = true;
        await post('/characters', {});
        sessionStorage.setItem('crp_entered', '1');
        location.hash = '#/dni';
        location.reload();
        return;
      }
      btn.disabled = true;
      await switchTo(use.dataset.use);
    } catch (err) {
      btn.disabled = false;
      toast(err.message, 'danger');
    }
  });
}
