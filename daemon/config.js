import fs from 'node:fs';
import { NETWORKS, LEGACY_FORK_URLS } from './networks.js';

// FORK_STAND_CONFIG — путь к отдельному конфигу (например для тестового daemon, чтобы не трогать рабочие Fork URL)
const FILE = process.env.FORK_STAND_CONFIG ? new URL(`file://${process.env.FORK_STAND_CONFIG}`) : new URL('./config.json', import.meta.url);

function defaults() {
  return {
    forkUrls: Object.fromEntries(Object.entries(NETWORKS).map(([k, n]) => [k, n.defaultForkUrl])),
  };
}

export function loadConfig() {
  const base = defaults();
  try {
    const saved = JSON.parse(fs.readFileSync(FILE, 'utf8'));
    const savedUrls = Object.fromEntries(
      // пустые и устаревшие (не архивные) URL не перекрывают значения по умолчанию
      Object.entries(saved.forkUrls ?? {}).filter(([, url]) => url && !LEGACY_FORK_URLS.includes(url)),
    );
    return { ...base, ...saved, forkUrls: { ...base.forkUrls, ...savedUrls } };
  } catch {
    return base;
  }
}

export function saveConfig(patch) {
  const current = loadConfig();
  const next = { ...current, ...patch, forkUrls: { ...current.forkUrls, ...patch.forkUrls } };
  if (patch.watchAddresses) next.watchAddresses = [...new Set(patch.watchAddresses.map((a) => a.toLowerCase()))];
  fs.writeFileSync(FILE, JSON.stringify(next, null, 2));
  return next;
}
