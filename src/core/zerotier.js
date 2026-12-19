// core/zerotier.js — detecta ZeroTier y la LAN opcional acotada a IPv4 privada.
//
// Tras un reboot, zerotier-one tarda en levantar y la interfaz zt* puede no
// tener IP todavía. En vez de crashear, reintentamos hasta que aparezca.
import os from 'node:os';

// Acepta únicamente los tres rangos privados definidos por RFC1918.
export function isPrivateIPv4(ip) {
  if (typeof ip !== 'string' || !/^(?:\d{1,3}\.){3}\d{1,3}$/.test(ip)) return false;
  const octets = ip.split('.').map(Number);
  if (octets.some((octet) => !Number.isInteger(octet) || octet < 0 || octet > 255)) return false;
  const [a, b] = octets;
  return a === 10
    || (a === 172 && b >= 16 && b <= 31)
    || (a === 192 && b === 168);
}

// Devuelve la primera IPv4 privada de la interfaz LAN indicada. No reintenta:
// este acceso es opcional y best-effort.
export function findLanIp(iface) {
  if (!iface) return null;
  const addr = (os.networkInterfaces()[iface] || [])
    .find((candidate) => candidate.family === 'IPv4' && !candidate.internal);
  if (!addr) return null;
  if (!isPrivateIPv4(addr.address)) {
    console.warn(
      `[zerotier] La interfaz LAN ${iface} tiene una IPv4 no privada `
        + `(${addr.address}); se ignora.`,
    );
    return null;
  }
  return { ip: addr.address, iface };
}

// Devuelve la IPv4 de la interfaz zt indicada, o de la primera zt* si iface=null.
// null si aún no hay ninguna.
export function findZeroTierIp(iface = null) {
  const ifaces = os.networkInterfaces();
  const names = iface ? [iface] : Object.keys(ifaces).filter((n) => n.startsWith('zt'));
  for (const name of names) {
    for (const addr of ifaces[name] || []) {
      if (addr.family === 'IPv4' && !addr.internal) {
        return { ip: addr.address, iface: name };
      }
    }
  }
  return null;
}

// Espera (con backoff) hasta que la interfaz ZeroTier tenga IP.
export async function waitForZeroTier(iface = null, { intervalMs = 2000, maxWaitMs = 0 } = {}) {
  const start = Date.now();
  let logged = false;
  for (;;) {
    const found = findZeroTierIp(iface);
    if (found) return found;
    if (!logged) {
      console.log(
        `[zerotier] Esperando la interfaz ${iface || 'zt*'} de ZeroTier ` +
          `(¿zerotier-one levantando?). Reintentando cada ${intervalMs}ms...`,
      );
      logged = true;
    }
    if (maxWaitMs > 0 && Date.now() - start > maxWaitMs) {
      throw new Error(`No apareció la interfaz ZeroTier tras ${maxWaitMs}ms`);
    }
    await new Promise((r) => setTimeout(r, intervalMs));
  }
}
