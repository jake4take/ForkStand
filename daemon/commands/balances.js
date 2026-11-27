import { formatEther, formatUnits } from 'viem';
import { tokensFor } from '../tokens.js';
import { erc20 } from '../balance.js';

export default {
  title: 'Show balances',
  group: 'Balances',
  order: 5,
  hidden: true, // вызывается кнопкой «Мои балансы» под полем «Мой адрес»
  readonly: true, // только чтение — автоснапшоты не нужны
  params: [{ name: 'address', label: 'Address', type: 'address' }],
  async run(ctx, { address }) {
    const addr = ctx.requireAddress(address);
    const tokens = tokensFor(ctx.network);
    const read = (t, functionName, args = []) => ctx.client.readContract({ address: t.address, abi: erc20, functionName, args });
    const [eth, ...rows] = await Promise.all([
      ctx.client.getBalance({ address: addr }),
      ...tokens.map(async (t) => {
        try {
          const [bal, dec] = await Promise.all([read(t, 'balanceOf', [addr]), read(t, 'decimals').catch(() => 18)]);
          return [t.symbol, formatUnits(bal, dec)];
        } catch (e) {
          return [t.symbol, `error: ${e.shortMessage ?? e.message}`];
        }
      }),
    ]);
    return { network: ctx.network, address: addr, ETH: formatEther(eth), ...Object.fromEntries(rows) };
  },
};
