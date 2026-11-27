import { deleteToken } from '../tokens.js';

export default {
  title: 'Delete token',
  group: 'Balances',
  hidden: true, // кнопка «Delete» в карточке «Set balance»
  readonly: true, // состояние форка не меняется — автоснапшоты не нужны
  async run(ctx, { token }) {
    if (!deleteToken(ctx.network, token)) throw new Error(`“${token}” is not a saved token on ${ctx.network}`);
    return { deleted: token, network: ctx.network };
  },
};
