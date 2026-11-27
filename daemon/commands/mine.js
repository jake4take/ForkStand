const UNITS = { days: 86400, hours: 3600, minutes: 60, seconds: 1 };
const BLOCKS_ONLY = 'blocks only';

export default {
  title: 'Mine time and/or blocks',
  description:
    'Time — moves time forward and mines a block automatically so the new time applies. ' +
    'Blocks only — mines N blocks, time does not move.',
  group: 'Time & blocks',
  snapshotLabel: ({ amount, unit }) => `${amount} ${unit}`,
  order: 10,
  params: [
    { name: 'amount', label: 'Amount', type: 'number', default: '1', required: true },
    { name: 'unit', label: 'Unit', type: 'select', options: [...Object.keys(UNITS), BLOCKS_ONLY], default: 'days' },
  ],
  async run(ctx, { amount, unit }) {
    const before = await ctx.client.getBlock();
    if (unit === BLOCKS_ONLY) {
      const count = BigInt(Math.max(1, Math.round(Number(amount))));
      await ctx.rpc('anvil_mine', [ctx.viem.numberToHex(count)]);
    } else {
      const seconds = Math.round(Number(amount) * (UNITS[unit] ?? 1));
      if (!(seconds > 0)) throw new Error('Enter a positive value');
      await ctx.rpc('evm_increaseTime', [seconds]);
      await ctx.rpc('evm_mine', []);
    }
    const after = await ctx.client.getBlock();
    const iso = (b) => new Date(Number(b.timestamp) * 1000).toISOString().replace('.000Z', 'Z');
    return {
      blocks: `${before.number} → ${after.number} (+${after.number - before.number})`,
      time: `${iso(before)} → ${iso(after)} (+${Number(after.timestamp - before.timestamp)} s)`,
    };
  },
};
