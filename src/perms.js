import { settings, factionOf, SERVICES } from './config.js';
import { q } from './db.js';

/** Permisos de un usuario según su facción y si es admin/propietario. */
export function permsOf(user) {
  // Propietario, moderador y cargo son de la cuenta: valen igual con cualquiera de sus personajes (PJ).
  const acc = user.account_id ? q.user(user.account_id) || user : user;
  // Creador de la tablet: solo por su ID de Discord (no se puede dar desde el panel). Es siempre dueño.
  const creator = settings.creatorIds.includes(acc.id);
  const owner = creator || settings.ownerIds.includes(acc.id) || !!acc.is_owner;
  // Propietario principal: el configurado o el que no recibió el control de otro. Los demás propietarios
  // (control total dado desde el panel) pueden hacer de todo salvo actuar sobre el principal.
  const mainOwner = creator || settings.ownerIds.includes(acc.id) || (!!acc.is_owner && !acc.owner_by);
  const admin = owner || !!acc.is_admin;
  const faction = factionOf(user);
  // Las zonas de servicio van SOLO por el puesto de trabajo, también para el propietario y la
  // administración: un agente de la CNP solo ve la Zona Policial, un sanitario la de Emergencias...
  const police = faction.zone === 'police';
  const emergency = faction.zone === 'emergency';
  const tow = faction.zone === 'tow';
  // Personal del Hospital de Viladecans: citas, pacientes e informes médicos.
  const hospital = faction.zone === 'hospital';
  // Radio conjunta: todos los servicios (policía, bomberos, sanitarios y grúa) para pedirse ayuda.
  const joint = police || emergency || tow;
  const services = faction.service && SERVICES[faction.service] ? [faction.service] : [];
  return { creator, owner, mainOwner, admin, police, emergency, tow, hospital, joint, services };
}
