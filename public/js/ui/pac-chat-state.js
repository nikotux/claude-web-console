// Única fuente de verdad compartida entre la tarjeta de Sesiones y el header
// del chat para traducir señales del motor al estado semántico del Pac-Man.
// Trabajo de fondo propio = trabajando; awaiting = solo espera externa
// (pelota OTRO sin nada propio corriendo).
export function chatPacState({
  working = false,
  delegatingCount = 0,
  alive = false,
  permsCount = 0,
  bgCount = 0,
  lastPelota = null,
  otroSince = 0,
  note = null,
} = {}, now = Date.now()) {
  if (working && delegatingCount > 0) return { state: 'delegating', kind: 'delegating' };
  if (working) return { state: 'working', kind: 'working' };
  if (!alive) {
    return lastPelota === 'otro' && otroSince
      ? { state: 'dormant', kind: 'dormantAfterWait' }
      : { state: 'dormant', kind: 'dormant' };
  }
  if (permsCount > 0) return { state: 'waiting', kind: 'perms' };
  if (bgCount > 0) return { state: 'working', kind: 'bg' };
  if (lastPelota === 'otro' && otroSince > 0 && now - otroSince < 4 * 60 * 60 * 1000) {
    return { state: 'awaiting', kind: 'otro' };
  }
  if (lastPelota === 'nadie') return { state: 'done', kind: 'done' };
  return { state: 'waiting', kind: 'yourTurn' };
}
