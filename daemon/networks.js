// Fork URL по умолчанию — бесплатные RPC, которые отдают архивное состояние (проверено).
// publicnode без токена архив не отдаёт: через несколько минут после старта форк начинает падать с 403.
// Для стабильной работы лучше свой Alchemy/Infura/dRPC ключ — меняется в панели (⚙ у сети).
// Сети, которые можно форкнуть. Каждая — свой anvil на порту ANVIL_PORT + port.
// Для L1 остальные адреса Lido резолвятся через LidoLocator, для L2 — заданы здесь (Lido SDK / docs).
export const NETWORKS = {
  mainnet: {
    label: 'Ethereum',
    chainId: 1,
    port: 0,
    defaultForkUrl: 'https://eth.drpc.org',
    stETH: '0xae7ab96520DE3A18E5e111B5EaAb095312D7fE84',
  },
  hoodi: {
    label: 'Hoodi',
    chainId: 560048,
    port: 1,
    defaultForkUrl: 'https://rpc.hoodi.ethpandaops.io',
    stETH: '0x3508A952176b3c15387C97BE809eaffB1982176a',
  },
  optimism: {
    label: 'Optimism',
    chainId: 10,
    port: 2,
    defaultForkUrl: 'https://mainnet.optimism.io',
    optimism: true, // anvil --optimism (OP-stack типы транзакций и L1 fee)
    l2: { wstETH: '0x1F32b1c2345538c0c6f582fCB022739c4A194Ebb', stETH: '0x76A50b8c7349cCDDb7578c6627e79b5d99D24138' },
  },
  base: {
    label: 'Base',
    chainId: 8453,
    port: 3,
    defaultForkUrl: 'https://mainnet.base.org',
    optimism: true,
    l2: { wstETH: '0xc1CBa3fCea344f92D9239c08C0568f6F2F0ee452' },
  },
  arbitrum: {
    label: 'Arbitrum',
    chainId: 42161,
    port: 4,
    defaultForkUrl: 'https://arb1.arbitrum.io/rpc',
    l2: { wstETH: '0x5979D7b546E38E414F7E9822514be443A4800529' },
  },
  linea: {
    label: 'Linea',
    chainId: 59144,
    port: 5,
    defaultForkUrl: 'https://rpc.linea.build',
    l2: { wstETH: '0xB5beDd42000b71FddE22D3eE8a79Bd49A568fC8F' },
  },
};

export const networkByChainId = (chainId) => Object.keys(NETWORKS).find((k) => NETWORKS[k].chainId === Number(chainId));

// Прежние дефолты, которые больше не годятся (не архивные) — в сохранённом конфиге заменяются на новые
export const LEGACY_FORK_URLS = [
  'https://ethereum-rpc.publicnode.com',
  'https://ethereum-hoodi-rpc.publicnode.com',
  'https://optimism-rpc.publicnode.com',
  'https://base-rpc.publicnode.com',
  'https://arbitrum-one-rpc.publicnode.com',
  'https://linea-rpc.publicnode.com',
];
