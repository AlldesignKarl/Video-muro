// Bloqueo general de la tablet. Mientras `on` sea true, toda la API contesta 423 y la web enseña
// este mensaje a todo el mundo (también al propietario). Los datos no se tocan: al quitarlo, todo
// sigue como estaba. Solo se quita cambiando este archivo y volviendo a publicar.
export const LOCK = {
  on: false,
  title: 'Tablet bloqueada temporalmente',
  message: 'La tablet de Castelldefels RP está bloqueada temporalmente y no se puede usar por ahora. Volverá a estar disponible en cuanto se resuelva. Disculpad las molestias.',
};
