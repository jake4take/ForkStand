import { spawn } from 'node:child_process';
import { NETWORKS } from './networks.js';
import { loadConfig, saveConfig } from './config.js';

const LOG_LIMIT = 500;
// Ответы RPC, означающие «старое состояние недоступно» (не архивная нода / нужен токен)
const ARCHIVE_ERROR_RE = /archive requests require|missing trie node|historical state .*not available|state .*is not available|pruned|header not found/i;

export class ForkManager {
  constructor({ network, port, anvilBin = 'anvil' }) {
    if (!NETWORKS[network]) throw new Error(`Unknown network: ${network}`);
    this.network = network;
    this.port = port;
    this.anvilBin = anvilBin;
    this.proc = null;
    this.state = 'idle'; // idle | starting | running | error
    this.error = null;
    this.forkUrl = null;
    this.forkBlock = null;
    this.startedAt = null;
    this.logs = [];
    this.logTimes = []; // время каждой строки (ms), параллельно logs
    this.cache = {}; // для команд: резолвнутые адреса и т.п., сбрасывается при рестарте
    this.snapshots = []; // [{ id, label, block, createdAt }] в порядке создания
    this.warning = null; // проблемы с Fork URL (не архивный и т.п.) — показываются в панели
  }

  get rpcUrl() {
    return `http://127.0.0.1:${this.port}`;
  }

  get chainId() {
    return NETWORKS[this.network].chainId;
  }

  log(line) {
    for (const l of String(line).split('\n')) {
      if (!l.trim()) continue;
      if (!this.warning && ARCHIVE_ERROR_RE.test(l)) {
        this.warning = `Fork URL does not serve archive state — anvil cannot fetch data, transactions and reads fail. Set an archive RPC (your own Alchemy/Infura/dRPC) in the network row and restart the fork.`;
      }
      this.logs.push(l);
      this.logTimes.push(Date.now());
      if (this.logs.length > LOG_LIMIT) {
        this.logs.shift();
        this.logTimes.shift();
      }
    }
  }

  /** Строка-маркер действия из панели (команда, скрипт, снапшот) — видна в логе anvil. */
  note(text) {
    this.log(`[fork-stand] ${text}`);
  }

  async start({ forkUrl, blockNumber }) {
    const network = this.network;
    if (!forkUrl) throw new Error('Fork URL is not set');
    await this.stop();

    this.state = 'starting';
    this.error = null;
    this.forkUrl = forkUrl;
    this.forkBlock = blockNumber ? Number(blockNumber) : null;
    this.logs = [];
    this.logTimes = [];
    this.cache = {};
    this.snapshots = [];
    this.warning = null;

    const args = [
      '--fork-url', forkUrl,
      '--port', String(this.port),
      '--host', '127.0.0.1',
      // eth_sendTransaction от любого адреса без подписи — нужно командам (выдача stETH и т.п.)
      '--auto-impersonate',
      '--no-rate-limit',
      // ничего не пишем на диск: кеш RPC (~/.foundry/cache/rpc) и историю блоков (~/.foundry/anvil/tmp).
      // Подтянутое из RPC состояние кешируется в памяти до остановки форка, снапшоты/откаты работают.
      '--no-storage-caching',
      '--prune-history', '200',
    ];
    if (this.forkBlock) args.push('--fork-block-number', String(this.forkBlock));
    if (NETWORKS[network].optimism) args.push('--optimism');

    this.log(`$ ${this.anvilBin} ${args.join(' ')}`);
    const proc = spawn(this.anvilBin, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    this.proc = proc;
    proc.stdout.on('data', (d) => this.log(d));
    proc.stderr.on('data', (d) => this.log(d));
    proc.on('error', (e) => {
      this.log(`spawn error: ${e.message}`);
    });
    proc.on('exit', (code, signal) => {
      this.log(`anvil exited (code=${code}, signal=${signal})`);
      if (this.proc !== proc) return;
      this.proc = null;
      if (this.state !== 'idle') {
        this.state = 'error';
        this.error = `anvil exited (code=${code}). Last log lines:\n${this.logs.slice(-8).join('\n')}`;
      }
    });

    // Ждём, пока anvil начнёт отвечать
    const deadline = Date.now() + 60_000;
    while (Date.now() < deadline) {
      if (this.proc !== proc) throw new Error(this.error ?? 'anvil did not start');
      try {
        const chainId = Number(await this.rpc('eth_chainId'));
        if (chainId !== this.chainId) {
          throw new Error(`fork URL returns chainId ${chainId}, expected ${this.chainId} (${network})`);
        }
        this.state = 'running';
        this.startedAt = Date.now();
        await this.syncNonces();
        this.checkArchive(); // в фоне, старт не задерживаем
        return this.status();
      } catch (e) {
        if (e.message.startsWith('fork URL')) {
          await this.stop();
          this.state = 'error';
          this.error = e.message;
          throw e;
        }
        await new Promise((r) => setTimeout(r, 300));
      }
    }
    await this.stop();
    this.state = 'error';
    this.error = 'anvil did not respond within 60 seconds';
    throw new Error(this.error);
  }

  /** Проверка, что Fork URL отдаёт состояние на ~1000 блоков назад: иначе форк «протухнет» через пару минут. */
  async checkArchive() {
    const url = this.forkUrl;
    const call = async (method, params) => {
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
        signal: AbortSignal.timeout(10_000),
      });
      const json = await res.json();
      if (json.error) throw new Error(json.error.message);
      return json.result;
    };
    try {
      const head = Number(await call('eth_blockNumber', []));
      await call('eth_getBalance', ['0x0000000000000000000000000000000000000000', `0x${Math.max(head - 1000, 1).toString(16)}`]);
    } catch (e) {
      if (this.forkUrl !== url || this.state !== 'running') return;
      this.warning = `Fork URL is not an archive node (${e.message.slice(0, 120)}). The fork will stop working in a few minutes — set an archive RPC in the network row and restart.`;
      this.log(`[fork-stand] ${this.warning}`);
    }
  }

  async snapshot(label) {
    if (this.state !== 'running') throw new Error('Fork is not running');
    const id = await this.rpc('evm_snapshot');
    const block = Number(await this.rpc('eth_blockNumber'));
    const snap = { id, label: label?.trim() || null, block, createdAt: Date.now() };
    this.snapshots.push(snap);
    this.note(`📸 snapshot ${id}${snap.label ? ` · ${snap.label}` : ''} (block ${block})`);
    return snap;
  }

  /** Убрать снапшот из списка. В anvil удаления снапшотов нет — он просто останется неиспользованным. */
  removeSnapshot(id) {
    const before = this.snapshots.length;
    this.snapshots = this.snapshots.filter((s) => s.id !== id);
    if (this.snapshots.length === before) throw new Error(`Snapshot ${id} not found`);
    return { ok: true };
  }

  /** evm_revert одноразовый и инвалидирует все более поздние снапшоты — убираем их из списка. */
  async revert(id) {
    if (this.state !== 'running') throw new Error('Fork is not running');
    const idx = this.snapshots.findIndex((s) => s.id === id);
    if (idx === -1) throw new Error(`Snapshot ${id} not found`);
    const target = this.snapshots[idx];
    const ok = await this.rpc('evm_revert', [id]);
    this.note(`↺ revert to ${id}${target.label ? ` · ${target.label}` : ''}`);
    this.snapshots = this.snapshots.slice(0, idx);
    if (!ok) throw new Error(`anvil did not find snapshot ${id} — list trimmed up to it`);
    // Снапшот одноразовый: сразу ставим новый на том же месте, чтобы к этой точке можно было вернуться снова.
    // Делаем до syncNonces — точка совпадает с исходной; восстановление nonce произойдёт уже после неё
    // и повторится при следующем откате.
    const again = await this.snapshot(`↺ ${(target.label ?? `snapshot ${id}`).replace(/^↺ /, '')}`);
    await this.syncNonces();
    return { block: Number(await this.rpc('eth_blockNumber')), resnapshot: again.id };
  }

  /**
   * Nonce отслеживаемых адресов на форке никогда не уменьшается.
   * После рестарта форка или evm_revert nonce откатывается, и MetaMask видит новую tx с nonce,
   * который в его истории уже «подтверждён» → помечает её dropped → dapp получает failure,
   * хотя tx реально прошла. Поэтому запоминаем максимальный nonce и возвращаем его через anvil_setNonce.
   */
  async syncNonces() {
    if (this.state !== 'running') return;
    const config = loadConfig();
    const addresses = (config.watchAddresses ?? []).map((a) => a.toLowerCase());
    if (!addresses.length) return;
    const floors = config.nonceFloors ?? {};
    const net = (floors[this.network] ??= {});
    let changed = false;
    for (const addr of addresses) {
      try {
        const onChain = Number(await this.rpc('eth_getTransactionCount', [addr, 'latest']));
        const floor = net[addr] ?? 0;
        if (onChain > floor) {
          net[addr] = onChain;
          changed = true;
        } else if (onChain < floor) {
          await this.rpc('anvil_setNonce', [addr, `0x${floor.toString(16)}`]);
          this.log(`[fork-stand] nonce ${addr}: ${onChain} → ${floor} (so the wallet never sees a reused nonce)`);
        }
      } catch (e) {
        this.log(`[fork-stand] syncNonces ${addr}: ${e.message}`);
      }
    }
    if (changed) saveConfig({ nonceFloors: floors });
  }

  async stop() {
    const proc = this.proc;
    if (proc && this.state === 'running') await this.syncNonces().catch(() => {});
    this.proc = null;
    this.state = 'idle';
    this.error = null;
    this.startedAt = null;
    this.snapshots = [];
    if (!proc) return;
    await new Promise((resolve) => {
      const t = setTimeout(() => {
        proc.kill('SIGKILL');
        resolve();
      }, 3000);
      proc.once('exit', () => {
        clearTimeout(t);
        resolve();
      });
      proc.kill('SIGTERM');
    });
  }

  async rpc(method, params = []) {
    const res = await fetch(this.rpcUrl, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
    });
    const json = await res.json();
    if (json.error) throw new Error(`${method}: ${json.error.message}`);
    return json.result;
  }

  async status() {
    const s = {
      state: this.state,
      error: this.error,
      network: this.network,
      chainId: this.chainId,
      forkUrl: this.forkUrl,
      forkBlock: this.forkBlock,
      rpcUrl: this.rpcUrl,
      startedAt: this.startedAt,
      snapshots: this.snapshots,
      warning: this.warning,
    };
    if (this.state === 'running') {
      await this.syncNonces().catch(() => {});
      try {
        s.blockNumber = Number(await this.rpc('eth_blockNumber'));
      } catch {}
    }
    return s;
  }
}
