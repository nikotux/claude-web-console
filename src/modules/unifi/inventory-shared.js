// Escaneo ESTRUCTURAL del UDM Pro → Pad local (colección infraestructura-de-red). Re-ejecutable: upsert por campo uid; entidad ausente en el escaneo se marca 'retirado', no se borra. Estructura (config), NO telemetría. PLAN-774.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  getDevices,
  getNetworks,
  getWlans,
  getFixedClients,
  getFirewallPolicies,
} from './client.js';
import {
  listItems,
  createItem,
  updateItem,
  getItem,
  addLink,
  listLinks,
} from '../../core/pad-service-client.js';
import { resolveDataDir } from '../../core/data-dir.js';

const COLLECTION = 'infraestructura-de-red';
const PAD_LOCK_STALE_MS = 2 * 60 * 1000;
const PAD_LOCK_RETRY_MS = 250;
const PAD_LOCK_HEARTBEAT_MS = 15 * 1000;

function asArray(value) {
  return Array.isArray(value) ? value : [];
}

function text(value, fallback = '—') {
  if (value === undefined || value === null || value === '') {
    return fallback;
  }
  return String(value);
}

function markdown(lines) {
  return lines.map(([label, value]) => `- ${label}: ${text(value)}`).join('\n');
}

function scrubSecrets(value) {
  if (value === null || value === undefined || typeof value !== 'object') {
    return value;
  }

  if (Array.isArray(value)) {
    return value.map((item) => scrubSecrets(item));
  }

  const copy = {};
  for (const [key, item] of Object.entries(value)) {
    const normalized = key.toLowerCase();
    if (
      normalized.includes('passphrase') ||
      normalized.includes('password') ||
      normalized.includes('psk') ||
      normalized.includes('secret') ||
      normalized.startsWith('x_') ||
      normalized === 'key'
    ) {
      continue;
    }
    copy[key] = scrubSecrets(item);
  }
  return copy;
}

function rawBlock(obj) {
  return '\n\n## Propiedades crudas (UDM Pro)\n\n'
    + '```json\n'
    + JSON.stringify(scrubSecrets(obj), null, 2)
    + '\n```';
}

async function buildInventory() {
  const inventory = [];
  const failedCategories = [];
  const emptyCategories = [];

  function recordCategoryFailure(kind, label, err) {
    const error = String(err?.message || err);
    failedCategories.push({ kind, label, error });
    console.warn(`[unifi-inventory] No se pudieron escanear ${label}: ${error}`);
  }

  function recordEmptyCategory(kind, label, rows) {
    if (asArray(rows).length === 0) {
      emptyCategories.push({ kind, label });
    }
  }

  try {
    const devices = await getDevices();
    recordEmptyCategory('dispositivo', 'dispositivos', devices);
    for (const d of asArray(devices)) {
      if (!d?.id) continue;
      const updatable = d.firmwareUpdatable === true ? 'si' : (d.firmwareUpdatable === false ? 'no' : 'na');
      inventory.push({
        uid: `dev:${d.id}`,
        kind: 'dispositivo',
        title: `${text(d.name, 'Sin nombre')} · ${text(d.model, 'Sin modelo')}`,
        version: `${d.firmwareVersion || ''}`,
        updatable,
        rawModel: d.model || '',
        content: markdown([
          ['modelo', d.model],
          ['MAC', d.macAddress],
          ['IP', d.ipAddress],
          ['estado', d.state],
          ['firmware', d.firmwareVersion],
          ['actualizable', updatable],
          ['features', asArray(d.features).join(', ') || '—'],
        ]) + rawBlock(d),
      });
    }
  } catch (err) {
    recordCategoryFailure('dispositivo', 'dispositivos', err);
  }

  try {
    const networks = await getNetworks();
    recordEmptyCategory('red', 'redes/VLANs', networks);
    for (const n of asArray(networks)) {
      if (!n?._id) continue;
      inventory.push({
        uid: `net:${n._id}`,
        kind: 'red',
        title: `${text(n.name, 'Sin nombre')}${n.vlan ? ` (VLAN ${n.vlan})` : ''}`,
        version: '',
        updatable: 'na',
        content: markdown([
          ['VLAN', n.vlan || '—'],
          ['subred', n.ip_subnet || '—'],
          ['propósito', n.purpose],
          ['habilitada', n.enabled],
          ['DHCP', n.dhcpd_enabled],
          ['rango DHCP', (n.dhcpd_start && n.dhcpd_stop) ? `${n.dhcpd_start}–${n.dhcpd_stop}` : '—'],
          ['dominio', n.domain_name],
        ]) + rawBlock(n),
      });
    }
  } catch (err) {
    recordCategoryFailure('red', 'redes/VLANs', err);
  }

  try {
    const wlans = await getWlans();
    recordEmptyCategory('wifi', 'WiFi', wlans);
    for (const w of asArray(wlans)) {
      if (!w?._id) continue;
      inventory.push({
        uid: `wlan:${w._id}`,
        kind: 'wifi',
        title: `WiFi: ${text(w.name, 'Sin nombre')}`,
        version: '',
        updatable: 'na',
        linkToNetUid: w.networkconf_id ? `net:${w.networkconf_id}` : null,
        content: markdown([
          ['habilitada', w.enabled],
          ['seguridad', w.security],
          ['banda', w.wlan_band || '—'],
          ['red/VLAN', w.networkconf_id],
          ['WPA', w.wpa_mode],
          ['oculta', w.hide_ssid],
          ['invitados', w.is_guest],
        ]) + rawBlock(w),
      });
    }
  } catch (err) {
    recordCategoryFailure('wifi', 'WiFi', err);
  }

  try {
    const policies = await getFirewallPolicies();
    recordEmptyCategory('firewall', 'políticas de firewall', policies);
    for (const p of asArray(policies)) {
      if (!p?.id) continue;
      inventory.push({
        uid: `fw:${p.id}`,
        kind: 'firewall',
        title: `FW: ${text(p.name, 'Sin nombre')}`,
        version: '',
        updatable: 'na',
        content: markdown([
          ['acción', p.action?.type],
          ['habilitada', p.enabled],
          ['índice', p.index],
          ['descripción', p.description || '—'],
          ['protocolo', p.protocol],
          ['origen', p.source?.zoneId ?? p.source?.matchingTarget],
          ['destino', p.destination?.zoneId ?? p.destination?.matchingTarget],
        ]) + rawBlock(p),
      });
    }
  } catch (err) {
    recordCategoryFailure('firewall', 'políticas de firewall', err);
  }

  try {
    const fixedClients = await getFixedClients();
    recordEmptyCategory('reserva', 'reservas IP', fixedClients);
    for (const u of asArray(fixedClients)) {
      if (!u?._id) continue;
      inventory.push({
        uid: `fix:${u._id}`,
        kind: 'reserva',
        title: `Reserva: ${text(u.name || u.mac, 'Sin nombre')}`,
        version: '',
        updatable: 'na',
        linkToNetUid: u.network_id ? `net:${u.network_id}` : null,
        content: markdown([
          ['MAC', u.mac],
          ['IP fija', u.fixed_ip],
        ]) + rawBlock(u),
      });
    }
  } catch (err) {
    recordCategoryFailure('reserva', 'reservas IP', err);
  }

  return { inventory, failedCategories, emptyCategories };
}

function itemsArray(data) {
  if (Array.isArray(data)) return data;
  return asArray(data?.items);
}

function parseFields(item) {
  const f = item?.fields;
  if (!f) return {};
  if (typeof f === 'object') return f;
  try { return JSON.parse(f) || {}; } catch { return {}; }
}

let scanInFlight = null;

function padLockFile() {
  return path.join(resolveDataDir(), 'unifi-pad.lock');
}

function wait(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function readLockTimestamp(lockFile) {
  try { return (await fs.promises.stat(lockFile)).mtimeMs; } catch { return null; }
}

async function acquirePadLock() {
  const lockFile = padLockFile();
  await fs.promises.mkdir(path.dirname(lockFile), { recursive: true, mode: 0o700 });
  const token = crypto.randomUUID();

  while (true) {
    try {
      const handle = await fs.promises.open(lockFile, 'wx', 0o600);
      try {
        await handle.writeFile(`${JSON.stringify({ pid: process.pid, token, ts: Date.now() })}\n`);
      } finally {
        await handle.close();
      }
      return { lockFile, token };
    } catch (err) {
      if (err?.code !== 'EEXIST') throw err;
    }

    const ts = await readLockTimestamp(lockFile);
    if (ts != null && Date.now() - ts > PAD_LOCK_STALE_MS) {
      const staleFile = `${lockFile}.stale-${process.pid}-${crypto.randomUUID()}`;
      try {
        await fs.promises.rename(lockFile, staleFile);
        await fs.promises.unlink(staleFile).catch(() => {});
        continue;
      } catch (err) {
        if (err?.code !== 'ENOENT') throw err;
      }
    }

    await wait(PAD_LOCK_RETRY_MS + Math.floor(Math.random() * PAD_LOCK_RETRY_MS));
  }
}

async function refreshPadLock(lock) {
  try {
    const data = JSON.parse(await fs.promises.readFile(lock.lockFile, 'utf8'));
    if (data?.token !== lock.token) return;
    const now = new Date();
    await fs.promises.utimes(lock.lockFile, now, now);
  } catch { /* el finally o un ladrón de stale resolverá el lock */ }
}

async function releasePadLock(lock) {
  try {
    const data = JSON.parse(await fs.promises.readFile(lock.lockFile, 'utf8'));
    if (data?.token === lock.token) {
      await fs.promises.unlink(lock.lockFile);
    }
  } catch (err) {
    if (err?.code !== 'ENOENT') {
      console.warn('[unifi] No se pudo liberar el lock compartido:', err?.message || err);
    }
  }
}

export async function withUnifiPadLock(task) {
  const lock = await acquirePadLock();
  const heartbeat = setInterval(() => void refreshPadLock(lock), PAD_LOCK_HEARTBEAT_MS);
  heartbeat.unref?.();
  try {
    return await task();
  } finally {
    clearInterval(heartbeat);
    await releasePadLock(lock);
  }
}

async function runScanToPad({ dryRun = false } = {}) {
  const { inventory: inv, failedCategories, emptyCategories } = await buildInventory();
  const r = await listItems(COLLECTION);
  if (!r.ok) {
    return { ok: false, error: r.error };
  }

  const existingByUid = new Map();
  const existingItems = itemsArray(r.data);
  for (const item of existingItems) {
    const uid = parseFields(item).uid;
    if (uid) {
      existingByUid.set(uid, item);
    }
  }

  for (const empty of emptyCategories) {
    const hadPresentItems = existingItems.some((item) => {
      const fields = parseFields(item);
      return fields.kind === empty.kind && fields.status !== 'retirado';
    });
    if (hadPresentItems) {
      failedCategories.push({
        ...empty,
        error: 'la API respondió 200 sin datos; se preservan los ítems presentes',
      });
    }
  }
  const failedKinds = new Set(failedCategories.map((failure) => failure.kind));

  const now = new Date().toISOString();
  const seen = new Set(inv.map((entry) => entry.uid));
  let created = 0;
  let updated = 0;
  let retired = 0;
  let linked = 0;
  let errors = failedCategories.length;
  const errorDetails = [];

  function failureReason(result) {
    const status = result?.status ? `HTTP ${result.status}: ` : '';
    return `${status}${result?.error || result?.code || 'error desconocido'}`.slice(0, 180);
  }

  function recordError(ref, result) {
    if (errorDetails.length >= 20) return;
    errorDetails.push(`${ref}: ${failureReason(result)}`);
  }

  function isOpenChildren(result) {
    const code = result?.code || result?.data?.code || result?.data?.error?.code;
    return code === 'open_children' || result?.status === 409;
  }

  for (const failure of failedCategories) {
    recordError(`escaneo ${failure.label}`, { error: failure.error });
  }

  for (const entry of inv) {
    const item = existingByUid.get(entry.uid);

    if (!item) {
      if (dryRun) {
        created += 1;
        continue;
      }

      const write = await createItem(COLLECTION, {
        title: entry.title,
        content: entry.content,
        fields: {
          kind: entry.kind,
          status: 'presente',
          version: entry.version,
          updatable: entry.updatable,
          uid: entry.uid,
          lastSeen: now,
        },
      });

      if (write.ok) created += 1;
      else {
        errors += 1;
        recordError(`creación ${entry.uid}`, write);
      }
      continue;
    }

    if (dryRun) {
      updated += 1;
      continue;
    }

    const current = await getItem(item.ref);
    if (!current.ok) {
      errors += 1;
      recordError(`lectura ${item.ref}`, current);
      continue;
    }

    const mergedFields = {
      ...parseFields(current.data),
      kind: entry.kind,
      status: 'presente',
      version: entry.version,
      updatable: entry.updatable,
      uid: entry.uid,
      lastSeen: now,
    };
    const write = await updateItem(item.ref, {
      title: entry.title,
      content: entry.content,
      fields: mergedFields,
    });

    if (write.ok) updated += 1;
    else {
      errors += 1;
      recordError(`actualización ${item.ref}`, write);
    }
  }

  const membersToRetire = [];
  const networksToRetire = [];
  for (const item of existingItems) {
    const fields = parseFields(item);
    const uid = fields.uid;
    if (!uid || seen.has(uid) || fields.status === 'retirado' || failedKinds.has(fields.kind)) {
      continue;
    }

    const candidate = { item, fields };
    if (fields.kind === 'red') networksToRetire.push(candidate);
    else membersToRetire.push(candidate);
  }

  // BUG-1254: Pad ve los links implements como PARENT/CHILD; retirar primero
  // los miembros evita que el guard open_children bloquee a la red padre.
  const itemsToRetire = [...membersToRetire, ...networksToRetire];
  for (const { item, fields } of itemsToRetire) {
    if (dryRun) {
      retired += 1;
      continue;
    }

    const retirementFields = {
      ...fields,
      status: 'retirado',
      lastSeen: now,
    };
    let write = await updateItem(item.ref, { fields: retirementFields });

    // Una red aún puede conservar hijos presentes; en ese conflicto explícito,
    // Pad permite confirmar el retiro mediante force en el mismo PATCH.
    if (!write.ok && isOpenChildren(write)) {
      write = await updateItem(item.ref, {
        fields: retirementFields,
        force: true,
      });
    }

    if (write.ok) retired += 1;
    else {
      errors += 1;
      recordError(`retiro ${item.ref}`, write);
    }
  }

  if (!dryRun) {
    const r2 = await listItems(COLLECTION);
    if (r2.ok) {
      const refByUid = new Map();
      for (const item of itemsArray(r2.data)) {
        const uid = parseFields(item).uid;
        if (uid) {
          refByUid.set(uid, item.ref);
        }
      }

      const gwEntry = inv.find((e) => e.kind === 'dispositivo' && /udm|uxg|ugw|udr|dream|ucg/i.test(String(e.rawModel || ''))) || inv.find((e) => e.kind === 'dispositivo') || null;
      const gatewayUid = gwEntry ? gwEntry.uid : null;
      const gatewayRef = gatewayUid ? refByUid.get(gatewayUid) : null;

      async function ensureLink(sourceRef, targetRef) {
        try {
          if (!sourceRef || !targetRef) {
            return;
          }

          const lk = await listLinks(sourceRef);
          if (
            lk.ok &&
            Array.isArray(lk.data) &&
            lk.data.some((l) => l.target_ref === targetRef || l.source_ref === targetRef)
          ) {
            return;
          }

          const w = await addLink(sourceRef, targetRef, 'implements');
          if (w.ok) linked += 1;
          else {
            errors += 1;
            recordError(`link ${sourceRef} -> ${targetRef}`, w);
          }
        } catch (err) {
          errors += 1;
          recordError(`link ${sourceRef} -> ${targetRef}`, { error: err?.message || err });
        }
      }

      for (const entry of inv) {
        if (!entry.linkToNetUid) {
          continue;
        }

        await ensureLink(refByUid.get(entry.uid), refByUid.get(entry.linkToNetUid));
      }

      if (gatewayRef) {
        for (const entry of inv) {
          if (entry.kind === 'red') {
            await ensureLink(refByUid.get(entry.uid), gatewayRef);
          } else if (entry.kind === 'dispositivo' && entry.uid !== gatewayUid) {
            await ensureLink(refByUid.get(entry.uid), gatewayRef);
          } else if (entry.kind === 'firewall') {
            await ensureLink(refByUid.get(entry.uid), gatewayRef);
          }
        }
      }
    }
  }

  return {
    ok: errors === 0,
    created,
    updated,
    retired,
    linked,
    total: inv.length,
    dryRun,
    errors,
    errorDetails,
    failedCategories: failedCategories.map((failure) => failure.kind),
  };
}

export async function scanToPad(options = {}) {
  if (scanInFlight) {
    return scanInFlight;
  }

  scanInFlight = withUnifiPadLock(() => runScanToPad(options));
  try {
    return await scanInFlight;
  } finally {
    scanInFlight = null;
  }
}
