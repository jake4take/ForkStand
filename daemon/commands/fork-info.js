export default {
  title: 'Fork info',
  group: 'Other',
  hidden: true, // вызывается кнопкой внутри строки сети в блоке «Форки»
  readonly: true, // только чтение — автоснапшоты не нужны
  order: 900,
  async run(ctx) {
    const block = await ctx.client.getBlock();
    return {
      network: ctx.network,
      chainId: ctx.chainId,
      block: block.number,
      timestamp: new Date(Number(block.timestamp) * 1000).toISOString(),
      contracts: ctx.contracts,
    };
  },
};
