import {
  createPublicClient, http, parseAbi, parseEther, formatEther, parseUnits, formatUnits,
  encodeFunctionData, getAddress, isAddress, numberToHex,
} from 'viem';
import { NETWORKS } from './networks.js';

const LOCATOR_ABI = parseAbi([
  'function getLidoLocator() view returns (address)',
  'function wstETH() view returns (address)',
  'function withdrawalQueue() view returns (address)',
  'function accountingOracle() view returns (address)',
]);

/** Контекст, который получает каждая команда в run(ctx, params). */
export async function createContext(fork) {
  if (fork.state !== 'running') throw new Error('Fork is not running');

  const net = NETWORKS[fork.network];
  const client = createPublicClient({ transport: http(fork.rpcUrl), pollingInterval: 100 });
  const rpc = (method, params) => fork.rpc(method, params);

  if (!fork.cache.contracts && net.l2) {
    fork.cache.contracts = { ...net.l2 };
  }
  if (!fork.cache.contracts) {
    const read = (address, functionName) => client.readContract({ address, abi: LOCATOR_ABI, functionName });
    const locator = await read(net.stETH, 'getLidoLocator');
    const [wstETH, withdrawalQueue, accountingOracle] = await Promise.all([
      read(locator, 'wstETH'), read(locator, 'withdrawalQueue'), read(locator, 'accountingOracle'),
    ]);
    fork.cache.contracts = { stETH: net.stETH, locator, wstETH, withdrawalQueue, accountingOracle };
  }

  /** Транзакция от любого адреса (anvil --auto-impersonate). Ждёт receipt, падает на revert. */
  async function sendTx({ from, to, value = 0n, data }) {
    const hash = await rpc('eth_sendTransaction', [{ from, to, value: numberToHex(value), data }]);
    const receipt = await client.waitForTransactionReceipt({ hash });
    if (receipt.status !== 'success') throw new Error(`Transaction reverted: ${hash}`);
    return receipt;
  }

  /** Докинуть ETH на адрес поверх текущего баланса. */
  async function topUp(address, amountWei) {
    const balance = await client.getBalance({ address });
    await rpc('anvil_setBalance', [address, numberToHex(balance + amountWei)]);
  }

  function requireAddress(value, label = 'Address') {
    if (!isAddress(value ?? '', { strict: false })) throw new Error(`${label}: invalid address "${value ?? ''}"`);
    return getAddress(value);
  }

  return {
    network: fork.network,
    chainId: net.chainId,
    isL2: !!net.l2,
    rpc,
    client,
    contracts: fork.cache.contracts,
    cache: fork.cache, // общий кеш команд, живёт до рестарта форка
    sendTx,
    topUp,
    requireAddress,
    viem: { parseAbi, parseEther, formatEther, parseUnits, formatUnits, encodeFunctionData, getAddress, numberToHex },
  };
}
