// URL-паттерны по умолчанию для каждой сети: POST на совпавший URL уходит в форк этой сети.
// `*` — любая последовательность символов. Паттерн для chainId записан точно (=1 и =1&…),
// чтобы `chainId=1` не совпадал с `chainId=10`.
const apiRpc = (chainId) => [`*/api/rpc?chainId=${chainId}`, `*/api/rpc?chainId=${chainId}&*`];

export const DEFAULT_PATTERNS = {
  mainnet: [
    ...apiRpc(1),
    '*://mainnet.infura.io/*',
    '*://eth-mainnet.g.alchemy.com/*',
    '*://ethereum-rpc.publicnode.com*',
    '*://eth.drpc.org*',
    '*://eth.llamarpc.com*',
    '*://rpc.ankr.com/eth',
    '*://rpc.ankr.com/eth/*',
    // дефолтные публичные RPC из viem/wagmi — fallback dapp'ов при ошибке основного RPC
    '*://ethereum.reth.rs/*',
    '*://eth.merkle.io*',
    '*://cloudflare-eth.com*',
  ],
  hoodi: [
    ...apiRpc(560048),
    '*://hoodi.infura.io/*',
    '*://eth-hoodi.g.alchemy.com/*',
    '*://ethereum-hoodi-rpc.publicnode.com*',
    '*://hoodi.drpc.org*',
    '*://rpc.hoodi.ethpandaops.io*',
  ],
  optimism: [
    ...apiRpc(10),
    '*://optimism-mainnet.infura.io/*',
    '*://opt-mainnet.g.alchemy.com/*',
    '*://optimism-rpc.publicnode.com*',
    '*://optimism.drpc.org*',
    '*://mainnet.optimism.io*',
  ],
  base: [
    ...apiRpc(8453),
    '*://base-mainnet.infura.io/*',
    '*://base-mainnet.g.alchemy.com/*',
    '*://base-rpc.publicnode.com*',
    '*://base.drpc.org*',
    '*://mainnet.base.org*',
  ],
  arbitrum: [
    ...apiRpc(42161),
    '*://arbitrum-mainnet.infura.io/*',
    '*://arb-mainnet.g.alchemy.com/*',
    '*://arbitrum-one-rpc.publicnode.com*',
    '*://arbitrum.drpc.org*',
    '*://arb1.arbitrum.io/*',
  ],
  linea: [
    ...apiRpc(59144),
    '*://linea-mainnet.infura.io/*',
    '*://linea-mainnet.g.alchemy.com/*',
    '*://linea-rpc.publicnode.com*',
    '*://linea.drpc.org*',
    '*://rpc.linea.build*',
  ],
};

// Общий список из прошлых версий (до разделения по сетям) — для миграции
export const LEGACY_GLOBAL_DEFAULTS = [
  '*/api/rpc*', '*://*.infura.io/*', '*://*.alchemy.com/*', '*://*.drpc.org/*', '*://*.publicnode.com*',
  '*://*.llamarpc.com*', '*://rpc.ankr.com/*', '*://ethereum.reth.rs/*', '*://eth.merkle.io*',
  '*://cloudflare-eth.com*', '*://rpc.hoodi.ethpandaops.io*', '*://mainnet.optimism.io*', '*://mainnet.base.org*',
  '*://arb1.arbitrum.io/*', '*://rpc.linea.build*',
];

export const globToRe = (glob) =>
  new RegExp(`^${String(glob).trim().split('*').map((s) => s.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*')}$`, 'i');
