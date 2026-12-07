import { settings, factionOf, SERVICES } from './config.js';

/** Permisos de un usuario según su facción y si es admin/propietario. */
export function permsOf(user) {
  const owner = settings.ownerIds.includes(user.id) || !!user.is_owner;
  const admin = owner || !!user.is_admin;
  const faction = factionOf(user);
  const police = admin || faction.zone === 'police';
  const emergency = admin || faction.zone === 'emergency';
  let services = [];
  if (admin) services = Object.keys(SERVICES);
  else if (faction.service) services = [faction.service];
  return { owner, admin, police, emergency, services };
}
