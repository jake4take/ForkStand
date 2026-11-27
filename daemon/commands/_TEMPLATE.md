# Как добавить команду

1. Создай файл `daemon/commands/<name>.js` (файлы на `_` игнорируются, `<name>` — id команды).
2. Daemon подхватит его без рестарта — в панели открой вкладку «Команды» (список перечитывается при каждом переходе на неё).
3. Ошибка в файле не роняет daemon: команда появится в списке с текстом ошибки.

Изменения в общих модулях (`daemon/tokens.js`, `daemon/balance.js`, `daemon/context.js`) — только после рестарта daemon.

## Шаблон

```js
export default {
  title: 'Название карточки',
  description: 'Что делает (необязательно, показывается в карточке)',
  group: 'Балансы',               // подзаголовок в списке; группы идут по order первой команды
  order: 10,                       // сортировка внутри и между группами
  networks: ['mainnet', 'hoodi'],  // необязательно: показывать только в этих сетях
                                   // (mainnet, hoodi, optimism, base, arbitrum, linea)
  readonly: false,                 // true — только читает: автоснапшоты «до/после» не делаются
  hidden: false,                   // true — не показывать в списке (вызов из своей кнопки в панели)
  snapshotLabel: (p) => `${p.amount}`, // необязательно: детали в подписи автоснапшота «до: Название (…)»

  params: [
    // type: address | number | text | select
    { name: 'address', label: 'Адрес', type: 'address' },              // пусто → «Мой адрес» из панели
    { name: 'token', label: 'Контракт', type: 'address', noSelf: true, placeholder: '0x…' }, // без подстановки
    { name: 'amount', label: 'Сумма', type: 'number', default: '1' },
    { name: 'mode', label: 'Режим', type: 'select', options: ['a', 'b'], default: 'a' },
    // свой список вариантов для каждой сети (берётся по сети, выбранной в панели):
    { name: 'asset', label: 'Актив', type: 'select', optionsByNetwork: { mainnet: ['stETH', 'USDC'], base: ['wstETH'] } },
    // row: соседние поля с одинаковым row встают в одну строку:
    // { name: 'amount', type: 'number', row: 'main' }, { name: 'token', type: 'select', row: 'main' },
    // поле видно только при определённом значении другого поля:
    { name: 'extra', label: 'Доп. поле', type: 'text', showIf: { mode: 'b' } },
  ],

  async run(ctx, params) {
    // ctx.rpc(method, params)              — сырой JSON-RPC в anvil (anvil_*, evm_*, eth_*)
    // ctx.client                           — viem PublicClient на форк
    // ctx.sendTx({ from, to, value, data }) — tx от любого адреса (auto-impersonate), ждёт receipt, падает на revert
    // ctx.topUp(address, wei)              — докинуть ETH
    // ctx.contracts                        — L1: { stETH, wstETH, withdrawalQueue, accountingOracle, locator }
    //                                         L2: { wstETH, stETH? } из daemon/networks.js
    // ctx.cache                            — кеш между вызовами (сбрасывается при рестарте форка)
    // ctx.network / ctx.chainId / ctx.isL2 — сеть, выбранная в панели
    // ctx.requireAddress(v, label)         — валидация + checksum
    // ctx.viem                             — parseEther, formatEther, parseUnits, formatUnits, parseAbi, encodeFunctionData, numberToHex…
    return 'строка или объект — покажется в окне вывода (объекты — JSON с подсветкой)';
  },
};
```

## Полезные модули

```js
import { TOKENS } from '../tokens.js';                 // токены по сетям: { symbol, address, slot, shares? }
import { setErc20Balance, erc20 } from '../balance.js'; // запись баланса ERC20 в storage (с автоподбором слота)
```

## Пример: выдать роль контракту от имени админа

```js
import { encodeFunctionData, parseAbi } from 'viem';

const abi = parseAbi(['function grantRole(bytes32 role, address account)']);

export default {
  title: 'Выдать роль',
  group: 'Прочее',
  order: 50,
  networks: ['mainnet'],
  snapshotLabel: (p) => `${p.account?.slice(0, 8)}…`,
  params: [
    { name: 'contract', label: 'Контракт', type: 'address', noSelf: true },
    { name: 'admin', label: 'Админ (от чьего имени)', type: 'address', noSelf: true },
    { name: 'role', label: 'Роль (bytes32)', type: 'text' },
    { name: 'account', label: 'Кому', type: 'address' },
  ],
  async run(ctx, { contract, admin, role, account }) {
    const from = ctx.requireAddress(admin, 'Админ');
    await ctx.topUp(from, ctx.viem.parseEther('1')); // на газ
    const receipt = await ctx.sendTx({
      from,
      to: ctx.requireAddress(contract, 'Контракт'),
      data: encodeFunctionData({ abi, functionName: 'grantRole', args: [role, ctx.requireAddress(account, 'Кому')] }),
    });
    return { tx: receipt.transactionHash, block: receipt.blockNumber };
  },
};
```
