// Общий glob-матчер: `*` — любая последовательность символов, остальное — буквально. Регистр не важен.
globalThis.forkStandGlob = (glob, value) => {
  const re = new RegExp(`^${String(glob).trim().split('*').map((s) => s.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*')}$`, 'i');
  return re.test(value);
};
