import { encodeAbiParameters, keccak256, pad, toHex, parseAbi } from 'viem';
import { OZ_ERC20_NAMESPACE } from './tokens.js';

export const erc20 = parseAbi([
  'function balanceOf(address) view returns (uint256)',
  'function decimals() view returns (uint8)',
  'function symbol() view returns (string)',
  'function getSharesByPooledEth(uint256) view returns (uint256)',
  'function getSharesByTokens(uint256) view returns (uint256)',
]);

const AUTO_MAX_SLOT = 60;
// stETH-подобные токены округляют пересчёт shares → баланс, допускаем расхождение в несколько wei
const SHARES_TOLERANCE = 10n;

/** Слот balances[holder]: solidity — keccak(holder . base), vyper — keccak(base . holder). */
export function balanceSlot(holder, base, layout = 'solidity') {
  return layout === 'vyper'
    ? keccak256(encodeAbiParameters([{ type: 'uint256' }, { type: 'address' }], [base, holder]))
    : keccak256(encodeAbiParameters([{ type: 'address' }, { type: 'uint256' }], [holder, base]));
}

export function parseBase(value) {
  const v = String(value).trim();
  if (/^0x[0-9a-f]+$/i.test(v) || /^\d+$/.test(v)) return BigInt(v);
  throw new Error(`Slot: expected a number or 0x-hex, got "${v}"`);
}

export const formatSlot = (base) => (base < 2n ** 64n ? base.toString() : toHex(base));

const readBalance = (ctx, token, holder) =>
  ctx.client.readContract({ address: token, abi: erc20, functionName: 'balanceOf', args: [holder] });

/**
 * Пишет stored (баланс или shares) в слот и проверяет, что balanceOf стал равен target.
 * Не совпало — возвращает слот как было. Возвращает итоговый balanceOf или null.
 */
async function trySlot(ctx, token, holder, base, layout, stored, target, tolerance = 0n) {
  const slot = balanceSlot(holder, base, layout);
  const prev = await ctx.rpc('eth_getStorageAt', [token, slot, 'latest']);
  await ctx.rpc('anvil_setStorageAt', [token, slot, pad(toHex(stored), { size: 32 })]);
  const balance = await readBalance(ctx, token, holder);
  const diff = balance > target ? balance - target : target - balance;
  if (diff <= tolerance) return balance;
  await ctx.rpc('anvil_setStorageAt', [token, slot, pad(prev, { size: 32 })]);
  return null;
}

/**
 * Выставляет баланс ERC20 ровно в value (в минимальных единицах).
 * slot — известный слот (или undefined → автоопределение), shares — 'pooledEth' | 'tokens' | undefined.
 * Возвращает { balance, base, layout }.
 */
export async function setErc20Balance(ctx, { token, holder, value, slot, layout = 'solidity', shares }) {
  let stored = value;
  let tolerance = 0n;
  if (shares) {
    const fn = shares === 'pooledEth' ? 'getSharesByPooledEth' : 'getSharesByTokens';
    stored = await ctx.client.readContract({ address: token, abi: erc20, functionName: fn, args: [value] });
    tolerance = SHARES_TOLERANCE;
  }

  ctx.cache.tokenSlots ??= {};
  const known = ctx.cache.tokenSlots[token];

  const candidates = [];
  if (slot !== undefined && slot !== null && String(slot).trim() !== '') candidates.push({ base: parseBase(slot), layout, explicit: true });
  if (known) candidates.push(known);
  // для shares-токенов перебор не делаем: слот должен быть известен
  if (!shares) {
    candidates.push({ base: BigInt(OZ_ERC20_NAMESPACE), layout: 'solidity' });
    for (let i = 0n; i <= BigInt(AUTO_MAX_SLOT); i++) candidates.push({ base: i, layout: 'solidity' }, { base: i, layout: 'vyper' });
  }

  for (const c of candidates) {
    const balance = await trySlot(ctx, token, holder, c.base, c.layout, stored, value, tolerance);
    if (balance !== null) {
      ctx.cache.tokenSlots[token] = { base: c.base, layout: c.layout };
      return { balance, base: c.base, layout: c.layout, fallback: !c.explicit && candidates[0]?.explicit };
    }
  }
  throw new Error(
    shares
      ? `balanceOf did not change — shares slot ${slot} does not fit`
      : `Could not find the balances slot (given one, 0…${AUTO_MAX_SLOT} solidity/vyper, OZ v5). Set the slot manually.`,
  );
}

// Служебный адрес для пробной записи при поиске слота (балансы реальных адресов не трогаем)
const PROBE_HOLDER = '0x000000000000000000000000000000000000f00d';

/**
 * Найти слот balances, не меняя ничьих балансов: пробная запись на служебный адрес,
 * проверка balanceOf, затем слот возвращается в 0. Возвращает { base, layout }.
 */
export async function detectBalanceSlot(ctx, { token, slot, layout = 'solidity' }) {
  const res = await setErc20Balance(ctx, { token, holder: PROBE_HOLDER, value: 1n, slot, layout });
  await ctx.rpc('anvil_setStorageAt', [token, balanceSlot(PROBE_HOLDER, res.base, res.layout), pad('0x0', { size: 32 })]);
  return { base: res.base, layout: res.layout, fallback: res.fallback };
}
