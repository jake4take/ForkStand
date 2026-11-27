import { savedTokens, saveToken } from '../tokens.js';
import { detectBalanceSlot, erc20, formatSlot } from '../balance.js';

const shortAddr = (a) => `${a.slice(0, 6)}…${a.slice(-4)}`;

export default {
  title: 'Save token',
  group: 'Balances',
  hidden: true, // кнопка «Save» в карточке «Set balance»
  readonly: true, // балансы не меняются — автоснапшоты не нужны
  async run(ctx, { token, customToken, slot, layout, name }) {
    const original = savedTokens(ctx.network).find((t) => t.symbol === token); // редактируемый сохранённый токен
    const address = ctx.requireAddress(customToken || original?.address, 'Token address');
    const symbol = await ctx.client.readContract({ address, abi: erc20, functionName: 'symbol' }).catch(() => null);
    // слот: проверяем указанный (или находим) пробной записью на служебный адрес
    const found = await detectBalanceSlot(ctx, { token: address, slot: slot || undefined, layout: layout || 'solidity' });
    const display = (name || '').trim() || (symbol ? String(symbol) : shortAddr(address));
    const stored = saveToken(
      ctx.network,
      { symbol: display, address, slot: formatSlot(found.base), layout: found.layout },
      { replaceSymbol: original?.symbol },
    );
    return {
      saved: stored,
      action: original ? 'updated' : 'added',
      network: ctx.network,
      address,
      slot: formatSlot(found.base),
      layout: found.layout,
      ...(found.fallback ? { note: `slot ${slot} did not fit — found automatically` } : {}),
    };
  },
};

