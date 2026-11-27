import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), 'commands');

/**
 * Каждый файл в daemon/commands/*.js — отдельная команда.
 * Перечитываются на каждый запрос, так что новые команды появляются без рестарта daemon.
 */
export async function loadCommands() {
  const files = fs.readdirSync(DIR).filter((f) => f.endsWith('.js') && !f.startsWith('_'));
  const commands = [];
  for (const file of files) {
    const full = path.join(DIR, file);
    const url = `${pathToFileURL(full).href}?v=${fs.statSync(full).mtimeMs}`;
    try {
      const mod = (await import(url)).default;
      commands.push({ name: path.basename(file, '.js'), order: 100, params: [], ...mod });
    } catch (e) {
      commands.push({ name: path.basename(file, '.js'), title: file, loadError: e.message, params: [], order: 999 });
    }
  }
  return commands.sort((a, b) => a.order - b.order || a.name.localeCompare(b.name));
}

export function describe(cmd) {
  const { name, title, description, params, group, networks, loadError, hidden, readonly, actions } = cmd;
  return { name, title: title ?? name, description, params, group: group ?? 'Other', networks, loadError, hidden, readonly, actions };
}
