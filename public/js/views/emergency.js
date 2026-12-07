// Zona de Emergencias (Bomberos y Sanitarios) y Zona Grúa: avisos en tiempo real y personal.
import { state } from '../api.js';
import { html } from '../ui.js';
import { emergencyBanner, emergencyTabs, towBanner, towTabs } from './common.js';
import { alertsBoard } from './police.js';
import { unitsBoard } from './units.js';

export async function alertsView(el, _p, ctx) {
  const services = state.perms.services.filter((s) => s === 'bomberos' || s === 'sanitarios');
  await alertsBoard(el, ctx, {
    service: services.length === 1 ? services[0] : undefined,
    services: services.length > 1 ? services : null,
    header: () => html`${emergencyBanner()}${emergencyTabs('emergencias')}`,
  });
}

export async function staffView(el, _p, ctx) {
  await unitsBoard(el, ctx, { zone: 'emergency', header: () => html`${emergencyBanner()}${emergencyTabs('emergencias/personal')}` });
}

export async function towAlertsView(el, _p, ctx) {
  await alertsBoard(el, ctx, { service: 'grua', header: () => html`${towBanner()}${towTabs('taller')}` });
}

export async function towStaffView(el, _p, ctx) {
  await unitsBoard(el, ctx, { zone: 'tow', header: () => html`${towBanner()}${towTabs('taller/personal')}` });
}
