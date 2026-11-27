import { parseEther, formatEther, parseUnits, formatUnits, numberToHex } from 'viem';
import { TOKENS, CUSTOM_TOKEN, tokensFor, savedTokens } from '../tokens.js';
import { setErc20Balance, erc20, formatSlot } from '../balance.js';

// Список токенов в выпадающем меню зависит от сети и включает сохранённые токены — считаем при каждом запросе
const optionsByNetwork = () =>
  Object.fromEntries(Object.keys(TOKENS).map((net) => [net, ['ETH', ...tokensFor(net).map((t) => t.symbol), CUSTOM_TOKEN]]));

// Поля своего токена видны при «Custom token…» и при выборе сохранённого токена (список свой для каждой сети)
const editable = () => ({ token: Object.fromEntries(Object.keys(TOKENS).map((net) => [net, [CUSTOM_TOKEN, ...savedTokens(net).map((t) => t.symbol)]])) });
// Кнопка Delete — только у сохранённых токенов
const savedOnly = () => ({ token: Object.fromEntries(Object.keys(TOKENS).map((net) => [net, savedTokens(net).map((t) => t.symbol)])) });
// При выборе сохранённого токена поля заполняются его значениями
const prefill = (field) => ({
  from: 'token',
  values: Object.fromEntries(
    Object.keys(TOKENS).map((net) => [net, Object.fromEntries(savedTokens(net).map((t) => [t.symbol, String(t[field] ?? '')]))]),
  ),
});

export default {
  title: 'Set balance',
  group: 'Balances',
  snapshotLabel: ({ token, amount, customToken }) => `${token === CUSTOM_TOKEN ? customToken?.slice(0, 10) + '…' : token || 'ETH'} ${amount}`,
  order: 1, // группа «Балансы» — первой в списке команд
  // getter — чтобы сохранённые токены сразу появлялись в списке (loader читает params на каждый запрос)
  get params() {
    return [
    { name: 'amount', label: 'Balance (not wei)', type: 'number', default: '100', required: true, row: 'main' },
    { name: 'token', label: 'Token', type: 'select', optionsByNetwork: optionsByNetwork(), options: ['ETH', CUSTOM_TOKEN], default: 'ETH', row: 'main' },
    { name: 'address', label: 'Recipient', type: 'address' },
    { name: 'customDivider', type: 'divider', showIf: editable() }, // основные поля ↑ · свой токен ↓
    { name: 'name', label: 'Name', type: 'text', placeholder: 'empty = symbol() from the contract', showIf: editable(), prefill: prefill('symbol') },
    { name: 'customToken', label: 'Token address', type: 'address', noSelf: true, required: true, placeholder: '0x… ERC20 contract', showIf: editable(), prefill: prefill('address') },
    { name: 'slot', label: 'Balances mapping slot', type: 'text', placeholder: 'empty = auto-detect', showIf: editable(), prefill: prefill('slot') },
    { name: 'layout', label: 'Mapping layout', type: 'select', options: ['solidity', 'vyper'], default: 'solidity', showIf: editable(), prefill: prefill('layout') },
    ];
  },
  // кнопка «Save» рядом с «Run»: сохранить/обновить токен в списке, не меняя балансов
  get actions() {
    return [
      { label: 'Save', command: 'save-token', showIf: editable(), refresh: true, requires: ['customToken'] },
      {
        label: 'Delete',
        command: 'delete-token',
        showIf: savedOnly(),
        refresh: true,
        requires: [],
        danger: true,
        confirm: { title: 'Delete token', text: 'Delete “{token}” from the {network} token list?', ok: 'Delete' },
      },
    ];
  },
  async run(ctx, { token = 'ETH', address, amount, customToken, slot, layout }) {
    const holder = ctx.requireAddress(address, 'Recipient');

    if (token === 'ETH') {
      await ctx.rpc('anvil_setBalance', [holder, numberToHex(parseEther(String(amount)))]);
      return `${holder}: ${formatEther(await ctx.client.getBalance({ address: holder }))} ETH`;
    }

    // сохранённый токен редактируется теми же полями, что и «Custom token…» (пустые поля — из сохранённого)
    const saved = savedTokens(ctx.network).find((t) => t.symbol === token);
    const editing = token === CUSTOM_TOKEN || !!saved;
    let info;
    if (editing) {
      info = {
        address: ctx.requireAddress(customToken || saved?.address, 'Token address'),
        slot: slot || saved?.slot || undefined,
        layout: layout || saved?.layout || 'solidity',
      };
    } else {
      info = tokensFor(ctx.network).find((t) => t.symbol === token);
      if (!info) throw new Error(`Token ${token} is not in the list for ${ctx.network}`);
    }

    const [decimals, symbol] = await Promise.all([
      ctx.client.readContract({ address: info.address, abi: erc20, functionName: 'decimals' }).catch(() => 18),
      ctx.client.readContract({ address: info.address, abi: erc20, functionName: 'symbol' }).catch(() => null),
    ]);
    const value = parseUnits(String(amount), decimals);
    const res = await setErc20Balance(ctx, {
      token: info.address,
      holder,
      value,
      slot: info.slot,
      layout: info.layout ?? 'solidity',
      shares: info.shares,
    });
    return (
      `${holder}: ${formatUnits(res.balance, decimals)} ${symbol ?? saved?.symbol ?? token}\n` +
      `slot: ${formatSlot(res.base)}, layout: ${res.layout}${info.shares ? ' (shares)' : ''}` +
      (res.fallback ? `\n⚠ the configured slot ${info.slot} did not fit — found automatically` : '')
    );
  },
};
