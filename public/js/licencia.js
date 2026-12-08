// Permiso de conducir (tarjeta rosa, formato ID-1) con el saldo de puntos.
// Usa el mismo giro que el DNI (bindDniFlip) y su fondo de seguridad.
import { html, raw } from './ui.js';
import { guilloche, euFlag, chip, signature, dmy } from './dni.js';

const CATS = [
  ['AM', 'Ciclomotores', true],
  ['A1', 'Motos ≤ 125 cc', false],
  ['A2', 'Motos ≤ 35 kW', false],
  ['A', 'Motocicletas', false],
  ['B', 'Turismos', true],
  ['BE', 'Turismo + remolque', false],
  ['C', 'Camiones', false],
  ['D', 'Autobuses', false],
];

const carSvg = raw(`<svg viewBox="0 0 48 24" aria-hidden="true"><path d="M6 17h36v-4l-6-2-6-6H16l-6 6-4 1z" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linejoin="round"/><circle cx="14" cy="18" r="3.4" fill="currentColor"/><circle cx="34" cy="18" r="3.4" fill="currentColor"/></svg>`);

/**
 * Tarjeta del permiso de conducir.
 * d = datos del DNI (nombre, apellidos, nacimiento, expedición), lic = { points, max, suspended }.
 */
export function licenseCard(d, photo, lic, { flip = true, size = '', id = '' } = {}) {
  d = d || {};
  lic = lic || { points: 12, max: 12, suspended: false };
  const issued = d.issuedAt || Date.now();
  const expires = new Date(issued); expires.setFullYear(expires.getFullYear() + 10);
  const tone = lic.suspended ? 'void' : lic.points <= 4 ? 'low' : 'ok';
  const micro = 'PERMISO DE CONDUCCIÓN · CASTELLDEFELS RP · '.repeat(14);
  const valid = (c) => c[2] && !lic.suspended;
  return html`
  <div class="dni-wrap lic-wrap ${size} ${lic.suspended ? 'is-void' : ''}" ${flip ? raw('data-flip') : ''} ${id ? raw(`id="${id}"`) : ''}>
    <div class="dni-inner">
      <div class="dni lic-front">
        ${guilloche(false)}
        <div class="dni-micro">${micro}</div>
        <div class="lic-head">
          <div class="eu-flag">${euFlag()}<span>E</span></div>
          <div class="lic-title"><b>PERMISO DE CONDUCCIÓN</b><span>REINO DE ESPAÑA</span><small>DRIVING LICENCE · CASTELLDEFELS RP</small></div>
        </div>
        <div class="dni-photo lic-photo">${photo ? html`<img src="${photo}" alt="" referrerpolicy="no-referrer">` : html`<div class="dni-photo-empty">FOTO</div>`}</div>
        <div class="lic-fields">
          <div class="lic-f"><i>1.</i><span>${[d.lastName1, d.lastName2].filter(Boolean).join(' ') || '—'}</span></div>
          <div class="lic-f"><i>2.</i><span>${d.firstName || '—'}</span></div>
          <div class="lic-f"><i>3.</i><span>${dmy(d.birthDate) || '—'} · ${d.birthPlace || 'CASTELLDEFELS'}</span></div>
          <div class="lic-row">
            <div class="lic-f"><i>4a.</i><span>${dmy(issued)}</span></div>
            <div class="lic-f"><i>4c.</i><span>DGT</span></div>
          </div>
          <div class="lic-f"><i>4b.</i><span>${dmy(expires)}</span></div>
          <div class="lic-f"><i>5.</i><span class="lic-num">${d.dni || '00000000T'}</span></div>
          <div class="lic-f"><i>9.</i><span class="lic-cats">AM <b>B</b></span></div>
        </div>
        <div class="lic-sign"><i>7.</i>${signature(d)}</div>
        <div class="lic-seal ${tone}">
          <b>${lic.points}</b><span>PUNTOS</span>
        </div>
        ${lic.suspended ? html`<div class="lic-stamp">RETIRADO<small>SIN PUNTOS</small></div>` : ''}
        <div class="dni-shine"></div>
      </div>
      <div class="dni lic-back">
        ${guilloche(true)}
        <div class="lic-chip">${chip}</div>
        <div class="lic-table">
          <div class="lt-h"><span>9.</span><span></span><span>10.</span><span>11.</span><span>12.</span></div>
          ${CATS.map((c) => html`<div class="lt-r ${valid(c) ? 'on' : ''}">
            <b>${c[0]}</b><em>${c[0] === 'B' ? carSvg : c[1]}</em>
            <span>${valid(c) ? dmy(issued) : ''}</span><span>${valid(c) ? dmy(expires) : ''}</span><span>${valid(c) ? '' : c[2] ? 'SUSP.' : ''}</span>
          </div>`)}
        </div>
        <div class="lic-pts ${tone}">
          <div class="lp-lbl"><b>SALDO DE PUNTOS</b><span>${lic.suspended ? 'Pérdida total · pendiente de multa' : `${lic.points} de ${lic.max}`}</span></div>
          <div class="lp-dots">${Array.from({ length: lic.max }, (_, i) => html`<i class="${i < lic.points ? 'on' : ''}"></i>`)}</div>
        </div>
        <div class="dni-shine"></div>
      </div>
    </div>
  </div>`;
}
