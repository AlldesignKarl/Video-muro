import { settings, factionOf, SERVICES } from './config.js';

/** Permisos de un usuario según su facción y si es admin/propietario. */
export function permsOf(user) {
  const owner = settings.ownerIds.includes(user.id) || !!user.is_owner;
  // Propietario principal: el configurado o el que no recibió el control de otro. Los demás propietarios
  // (control total dado desde el panel) pueden hacer de todo salvo actuar sobre el principal.
  const mainOwner = settings.ownerIds.includes(user.id) || (!!user.is_owner && !user.owner_by);
  const admin = owner || !!user.is_admin;
  const faction = factionOf(user);
  const police = admin || faction.zone === 'police';
  const emergency = admin || faction.zone === 'emergency';
  const tow = admin || faction.zone === 'tow';
  let services = [];
  if (admin) services = Object.keys(SERVICES);
  else if (faction.service) services = [faction.service];
  return { owner, mainOwner, admin, police, emergency, tow, services };
}
