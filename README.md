<p align="center"><img src="docs/banner.svg" alt="ForkStand: anvil forks for deployed stands" width="816"></p>

# Fork Stand

A tool for testing deployed stands (e.g. the Lido widget) against a local **anvil fork** instead of the real network.

You open a regular stand in Chrome. The extension intercepts the stand's RPC requests and sends them to a fork running on your machine. The site works as usual but sees the fork's state. On the fork you can:

- give yourself any balance (ETH, stETH, wstETH, USDC…);
- fast-forward time and blocks (e.g. to wait out a withdrawal finalization);
- take snapshots and revert to them;
- run your own `cast`/bash scripts.

No real funds are spent.

The project has two parts:

| Part | What it does |
|---|---|
| `extension/`: Chrome extension | control panel and interception of the stand's RPC requests |
| `daemon/`: local node server | runs `anvil`, executes commands and scripts, stores settings |

The extension needs the daemon because a browser can't start programs on your computer by itself.

## Setup

### 1. Prerequisites

- **Node.js 20+**
- **Foundry**: `anvil` and `cast` must be in your `PATH`.

  ```bash
  curl -L https://foundry.paradigm.xyz | bash
  ```

  ```bash
  foundryup
  ```

- **Chrome**, or another Chromium browser with side panel support

### 2. Get the project and start the daemon

```bash
git clone https://github.com/jake4take/ForkStand.git fork-stand-tool
```

```bash
cd fork-stand-tool
```

```bash
npm install
```

```bash
npm start
```

On start the daemon checks its dependencies (Node version, npm packages, anvil and its flags, bash, cast) and tells you how to fix anything missing. Then it listens on `http://127.0.0.1:8590`. Keep the terminal open while you use the tool, and stop it with `Ctrl+C`.

To update later: run `git pull`, restart `npm start`, then reload the extension (step 3).

### 3. Install the extension

1. Open `chrome://extensions`.
2. Turn on **Developer mode** (toggle in the top right).
3. Click **Load unpacked** and select the `extension/` folder inside the project.
4. Pin the Fork Stand icon (🧩 → pin) and click it to open the side panel.

After a `git pull` or any change in `extension/`, click ⟳ on Fork Stand in `chrome://extensions` and reload the stand tab.

### 4. First run

1. **Forks**: click **Start** for the network you need. In the network settings it's best to set your own archive RPC as the Fork URL, since public ones are often slow.
2. **Mocked stands**: open the stand and click **+ add current site**. Interception only works on sites in this list.
3. Reload the stand tab. The extension icon shows a counter of intercepted requests.
4. Set up your wallet (next section).

## Wallet: why you need to set the fork RPC

The extension only intercepts requests made by **the page itself**: balance reads, contract calls and so on.

A wallet is a separate extension with its own RPC. Transactions, signatures and the balances shown in the wallet go through **its** RPC, not through the page, so Fork Stand can't intercept them. You have to point the wallet at the fork RPC explicitly:

| Network | chainId | Fork RPC |
|---|---|---|
| Ethereum | 1 | `http://127.0.0.1:8545` |
| Hoodi | 560048 | `http://127.0.0.1:8546` |
| Optimism | 10 | `http://127.0.0.1:8547` |
| Base | 8453 | `http://127.0.0.1:8548` |
| Arbitrum | 42161 | `http://127.0.0.1:8549` |
| Linea | 59144 | `http://127.0.0.1:8550` |

If you skip this:

- the site shows the fork balance while the wallet shows the real one;
- transactions are sent **to the real network**. On mainnet that means real money, so be careful.

The fork has the same chainId as the original network. You don't need to add a new network to the wallet, just change the RPC of the existing one.

### Why Rabby

We recommend **[Rabby](https://rabby.io)**:

- **Custom RPC per network** in a couple of clicks, and easy to turn off after testing.
- **Everything goes through that RPC**: balances, transactions and simulation. The wallet shows the same state as the fork.
- **MetaMask can't do this.** It takes balances and simulation from its own services by chainId. On a fork it shows your real balance and warns "likely to fail" where the transaction actually succeeds.

Tip: keep Rabby with a test account in a **separate Chrome profile** so you never confuse the fork with the real network.

Also enter your address in the **My address** field in the panel. The daemon then keeps that address's nonce from going backwards after a fork restart or a snapshot revert. Otherwise the wallet may mark transactions that went through as failed.

## Your data stays local

Everything you configure is stored only on your machine and never ends up in the repository:

| Data | Where it lives |
|---|---|
| Fork RPC URLs (may contain API keys), My address, saved custom tokens | `daemon/config.json`, git-ignored |
| Scripts tab: sections, scripts, constants | `scripts.json`, git-ignored |
| Mocked stands, intercepted URLs, panel settings | the extension's storage in your Chrome profile |

Both files are created on first save. A fresh clone starts with the public default RPCs and an empty Scripts tab. Don't force-add them (`git add -f`).

---

For details on networks, URL interception, commands, snapshots and scripts, see [docs/DETAILS.md](docs/DETAILS.md) (in Russian).
