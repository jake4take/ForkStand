import { loadConfig, saveConfig } from './config.js';
// Токены для «Установить баланс» по сетям. slot — слот маппинга balances (число или 0x-hex, layout solidity).
// shares — токен хранит shares, а не баланс: в слот пишем shares, пересчитанные функцией контракта
//   'pooledEth' → getSharesByPooledEth(amount) (stETH на L1), 'tokens' → getSharesByTokens(amount) (stETH на L2).
// Изменения в этом файле подхватываются после рестарта daemon.
const OZ_ERC20_NAMESPACE = '0x52c63247e1f47db19d5ce0460030c497f067ca4cebf71ba98eeadabe20bace00';

export const TOKENS = {
  mainnet: [
    { symbol: 'stETH', address: '0xae7ab96520DE3A18E5e111B5EaAb095312D7fE84', slot: 0, shares: 'pooledEth' },
    { symbol: 'wstETH', address: '0x7f39C581F595B53c5cb19bD0b3f8dA6c935E2Ca0', slot: 0 },
    { symbol: 'WETH', address: '0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2', slot: 3 },
    { symbol: 'GG', address: '0xef417FCE1883c6653E7dC6AF7c6F85CCDE84Aa09', slot: 3 },
    { symbol: 'DVstETH', address: '0x5E362eb2c0706Bd1d134689eC75176018385430B', slot: 0 },
    { symbol: 'strETH', address: '0xcd3c0F51798D1daA92Fb192E57844Ae6cEE8a6c7', slot: OZ_ERC20_NAMESPACE },
    { symbol: 'USDT', address: '0xdAC17F958D2ee523a2206206994597C13D831ec7', slot: 2 },
    { symbol: 'USDC', address: '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48', slot: 9 },
    { symbol: 'USDe', address: '0x4c9EDD5852cd905f086C759E8383e09bff1E68B3', slot: 2 },
    { symbol: 'earnETH', address: '0xBBFC8683C8fE8cF73777feDE7ab9574935fea0A4', slot: OZ_ERC20_NAMESPACE },
    { symbol: 'earnUSD', address: '0x4Ce1ac8F43E0E5BD7A346A98aF777bF8fbeA1981', slot: OZ_ERC20_NAMESPACE },
  ],
  hoodi: [
    { symbol: 'stETH', address: '0x3508A952176b3c15387C97BE809eaffB1982176a', slot: 0, shares: 'pooledEth' },
    { symbol: 'wstETH', address: '0x7E99eE3C66636DE415D2d7C880938F2f40f94De4', slot: 0 },
  ],
  optimism: [
    { symbol: 'wstETH', address: '0x1F32b1c2345538c0c6f582fCB022739c4A194Ebb', slot: 1 },
    { symbol: 'stETH', address: '0x76A50b8c7349cCDDb7578c6627e79b5d99D24138', slot: '0x86aa1dcd67d862576fe9ed9ba39f757969f4787f57a2c884bc4bb79c1992d575', shares: 'tokens' },
    { symbol: 'WETH', address: '0x4200000000000000000000000000000000000006', slot: 3 },
  ],
  base: [
    { symbol: 'wstETH', address: '0xc1CBa3fCea344f92D9239c08C0568f6F2F0ee452', slot: 1 },
    { symbol: 'WETH', address: '0x4200000000000000000000000000000000000006', slot: 3 },
  ],
  arbitrum: [
    { symbol: 'wstETH', address: '0x5979D7b546E38E414F7E9822514be443A4800529', slot: 1 },
    { symbol: 'WETH', address: '0x82aF49447D8a07e3bd95BD0d56f35241523fBab1', slot: 51 },
  ],
  linea: [
    { symbol: 'wstETH', address: '0xB5beDd42000b71FddE22D3eE8a79Bd49A568fC8F', slot: 51 },
    { symbol: 'WETH', address: '0xe5D7C2a44FfDDf6b295A15c148167daaAf5Cf34f', slot: 3 },
  ],
};

export const CUSTOM_TOKEN = 'Custom token…';

// Токены, сохранённые галочкой «Save to list» (daemon/config.json → customTokens[network])
export function savedTokens(network) {
  return loadConfig().customTokens?.[network] ?? [];
}

/** Встроенные + сохранённые токены сети (сохранённые идут после встроенных). */
export function tokensFor(network) {
  return [...(TOKENS[network] ?? []), ...savedTokens(network)];
}

/**
 * Сохранить токен в список сети. Дубликаты по адресу перезаписываются; занятый символ получает суффикс.
 * replaceSymbol — исходное имя редактируемого сохранённого токена (его запись заменяется, даже если сменили адрес).
 */
export function saveToken(network, token, { replaceSymbol } = {}) {
  const config = loadConfig();
  const all = { ...(config.customTokens ?? {}) };
  const list = (all[network] ?? []).filter(
    (t) => t.address.toLowerCase() !== token.address.toLowerCase() && t.symbol !== replaceSymbol,
  );
  const taken = new Set([...(TOKENS[network] ?? []), ...list].map((t) => t.symbol));
  const symbol = taken.has(token.symbol) ? `${token.symbol} (${token.address.slice(0, 6)})` : token.symbol;
  all[network] = [...list, { ...token, symbol }];
  saveConfig({ customTokens: all });
  return symbol;
}
export { OZ_ERC20_NAMESPACE };

/** Удалить сохранённый токен из списка сети. Возвращает true, если что-то удалили. */
export function deleteToken(network, symbol) {
  const config = loadConfig();
  const all = { ...(config.customTokens ?? {}) };
  const before = (all[network] ?? []).length;
  all[network] = (all[network] ?? []).filter((t) => t.symbol !== symbol);
  if (all[network].length === before) return false;
  saveConfig({ customTokens: all });
  return true;
}
