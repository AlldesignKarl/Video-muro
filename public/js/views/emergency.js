// Zona de Emergencias (Bomberos y Sanitarios): avisos del 112 en tiempo real.
import { state } from '../api.js';
import { html } from '../ui.js';
import { zoneBanner } from './common.js';
import { alertsBoard } from './police.js';

export async function alertsView(el, _p, ctx) {
  const j = state.me.job;
  const services = state.perms.services;
  const inService = j.zone === 'emergency';
  const header = () => zoneBanner({
    color: inService ? j.color : '#ef4444',
    iconName: j.faction === 'sanitarios' ? 'cross' : 'flame',
    title: 'Zona de Emergencias · Central 112',
    subtitle: inService ? `Avisos para ${j.factionName}. Atiende y cierra los avisos de los ciudadanos.` : 'Avisos de todos los servicios de emergencia.',
    end: html`<span class="pill pill-c" style="--c:${inService ? j.color : '#f2b84b'}">${inService ? `${j.rankName} · ${j.short}` : 'Administración'}</span><div style="margin-top:6px">${state.me.name}</div>`,
  });
  await alertsBoard(el, ctx, {
    service: services.length === 1 ? services[0] : undefined,
    services: services.length > 1 ? services : null,
    header,
  });
}
