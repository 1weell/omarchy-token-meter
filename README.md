# Omarchy Token Meter (`io.github.1weell.token-meter`)

[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](https://opensource.org/licenses/MIT)
[![Python 3.10+](https://img.shields.io/badge/Python-3.10+-blue.svg)](https://www.python.org/downloads/)
[![Platform: Omarchy / Linux](https://img.shields.io/badge/Platform-Omarchy%20%2F%20Linux-green.svg)](https://github.com/omarchy)
[![Tests: 42 passing](https://img.shields.io/badge/Tests-42%20passing-brightgreen.svg)](tests/)

Persistent multi-account and multi-provider AI token counter, quota monitor, and analytics dashboard for Omarchy Linux (Hyprland / Quickshell), modeled after `io.github.kevzakaria.energy-meter`.

---

## Screenshots

<div align="center">
  <img src="preview.png" alt="Omarchy Token Meter Bar Widget" width="620" />
  <p><em>Bar Widget flyout with Canvas Sparkline, peak readouts, rate badge, and multi-provider breakdown</em></p>
</div>

<br />

<div align="center">
  <img src="docs/screenshots/web-models-matrix.png" alt="Web Analytics — Value Score v3 & Pareto Frontier" width="820" />
  <p><em>Web Analytics (http://127.0.0.1:8765): Value Score v3, Pareto Frontier & Side-by-Side Model Comparison</em></p>
</div>

<br />

<div align="center">
  <img src="docs/screenshots/web-timeline-heatmap.png" alt="Web Analytics — Timeline & Heatmap" width="820" />
  <p><em>Web Analytics: Token Split Timeline (Input, Output, Cache Read/Create) & Activity Heatmap</em></p>
</div>

---

## Highlights

- **Persistent SQLite Ledger (`~/.local/share/omarchy-tokens/tokens.db`)**: High-performance SQLite in WAL mode with transactional `fcntl.flock` locks, tracking timestamped delta samples, daily aggregates, global provider watermarks, account quotas, and live currency rates.
- **Multi-Account & Multi-Provider Support**:
  - **Google / Antigravity (`agy`)**: Reads active credentials dynamically via Linux Keyring (`secret-tool lookup service gemini username antigravity`), cleanly partitioning usage and tracking separate quotas across multiple Google accounts.
  - **OpenAI / Codex (`codex`)**: Decodes active account identity from `~/.codex/auth.json` JWT and session event streams.
  - **OpenRouter (`openrouter`)**: Tracks token consumption alongside live prepaid balance (`remaining`, `spent`, `funded`).
  - **Claude Code (`claude`)** and any JSON provider adhering to the Omarchy agent usage schema (`~/.local/state/omarchy/agents/usage/*.json`).
- **Bar Widget (`io.github.1weell.token-meter` / `local.token-meter`)**:
  - Live token total right on the bar with selectable scopes (`Today`, `Month`, `All-time`, or `Quota %`).
  - Flyout panel with custom **Canvas Sparkline**, hover crosshairs, peak readouts, rate badge (`+XX.XM/15m`), and period selectors (Day, Week, Month, Year, Custom).
  - Quota breakdown with `ACTIVE` badges, countdown timer to reset, burn-rate metrics (tokens burned per 1%), and expandable `+N idle` groups.
  - Interactive API equivalent cost toggle (`USD` ⇄ `BRL`) with live exchange rate caching.
  - Account switcher modal right from the widget panel.
- **Web Analytics Dashboard (`omatokens-web`)**:
  - Dedicated Swiss-grid, anti-slop web dashboard running locally at `http://127.0.0.1:8765`.
  - **Value Score v3 & Pareto Frontier**: Benchmark models by price, quota burn rate, and quality.
  - **Hourly Activity Timeline**: Deep drill-downs per provider, account, and model.
  - **Activity Heatmap**: Visualize peak token usage hours and days.
  - **Bilingual Interface**: Native support for English and Português (Brasil).
  - **Privacy Mode**: One-click email masking for screenshots and anonymous CSV / JSON exports.
- **Seamless Account Switcher (`omatokens-accounts`)**:
  - Switch between saved Antigravity and Codex accounts safely via the desktop Secret Service keyring without storing plaintext secrets in the token database.

---

## Web Dashboard (`http://127.0.0.1:8765`)

The analytics web server runs as a systemd user service (`omarchy-tokens-web.service`) and serves a responsive, privacy-aware dashboard:

The dashboard is owner-only and bound to `127.0.0.1:8765`. Its random access token is stored in `~/.local/share/omarchy-tokens/web.token` (directory mode `0700`, token mode `0600`, symlink-checked). Run `omatokens-web --print-token` to retrieve it for the unlock screen, `omatokens-web --rotate-token` to invalidate active cookies and reload the service, or `omatokens-web --open` to start the local service and launch the browser pre-authenticated. API clients must send `Authorization: Bearer <token>`; browser sessions use a signed `HttpOnly; SameSite=Strict` cookie (`omatokens_session`) with persisted logout revocation (`web.token.revoked.json`), rate-limited login, and strict `Host` / `Origin` / `Sec-Fetch-Site` validation.

- **Timeline Explorer**: Filter by Day, Week, Month, Year, or Custom date ranges. Drill into specific hourly buckets with per-model and per-account breakdowns.
- **Model Efficiency & Pareto Frontier**: Computes empirical Value Score v3:
  $$\text{Value Score} = 35\% \times \text{Price Score} + 25\% \times \text{Quota Score} + 40\% \times \text{Quality Score}$$
- **Quota Health & History**: Real-time quota headroom with expiration forecasts and legacy label suppression.
- **Account Tiers & Quota Capacity**: See the tier for each configured account and any provider-reported USD capacity for the 5-hour and weekly windows. Missing tiers and dollar amounts are marked explicitly. The dashboard groups API-equivalent estimates by UTC week, account, observed tier, and model bucket. It divides tracked usage at the current versioned API rates by the quota fraction consumed within the same reset cycle. Workload, cache hits, and incomplete local records affect the result. Legacy estimates are labeled, and the dashboard shows repeatable week-to-week changes only where the underlying observations are comparable.
- **Data Export**: Sanitized, injection-safe CSV and JSON exports with privacy masking support (`anonymize=1`).

---

## CLI Usage

The `omatokens` CLI provides complete control over the daemon, quotas, reports, and configuration:

```bash
# General status & current snapshot
omatokens status                             # Overall summary, burn rate, and tracking start date
omatokens now [--json]                       # Live totals, current rates, quotas, and balances
omatokens accounts                           # Breakdown grouped by provider and account

# Quota monitoring
omatokens quota [--json]                     # Quota percentages, reset countdowns, tokens/1%, est. remaining

# Period queries & sparklines
omatokens day [--json]                       # Today's token & cost totals
omatokens week [--json]                      # Current week totals
omatokens month [--json]                     # Current month totals
omatokens year [--json]                      # Year-to-date totals
omatokens custom --days 14 [--json]          # Custom window (last N days)
omatokens chart --period week [--days N]     # Time-series datapoints formatted for charts

# Sync & Configuration
omatokens sync [--force]                     # Immediate sync (--force also updates agy scans)
omatokens config --currency USD|BRL          # Set preferred display currency
omatokens config --bar-mode today|month|all  # Set bar label display mode
omatokens config --high-threshold 50000000   # Set daily token threshold for high-usage warning
omatokens config --alias <email> <label>     # Assign friendly alias for long email accounts
```

### Account Switcher CLI (`omatokens-accounts`)

```bash
omatokens-accounts list                      # List saved and active accounts for agy and codex
omatokens-accounts save <provider>           # Save current logged-in credentials to keyring
omatokens-accounts switch <provider> <email> # Switch active provider account
```

### Task Observations CLI (`omatokens-task`)

Record manual task benchmarks and outcomes separately from the main token ledger:

```bash
omatokens-task --provider codex --model gpt-6.1-sol --category coding \
  --outcome success --input 1000 --output 200 --cache-read 500 --cache-create 0
```

> Records are stored locally in `$XDG_DATA_HOME/omarchy-tokens/task-observations.jsonl`. They do not modify ledger totals and store no prompt text or personal information.

---

## Project Layout

```text
omarchy-token-meter/
├── bin/
│   ├── omatokens                  # Core CLI & polling daemon (SQLite WAL + fcntl.flock)
│   ├── omatokens-accounts         # Secret Service keyring account switcher
│   ├── omatokens-task             # Isolated task observation recorder
│   └── omatokens-web              # HTTP analytics API & static server (port 8765)
├── Panel.qml                      # Main flyout panel, quick actions & switcher modal
├── Bucket.qml                     # Horizontal progress bar row component
├── Sparkline.qml                  # Canvas time-series chart with crosshair & peak readouts
├── manifest.json                  # Widget metadata and settings schema
├── preview.png                    # Marketplace preview asset (1024x800)
├── systemd/
│   ├── omarchy-tokens.service     # Background polling daemon user service
│   └── omarchy-tokens-web.service # Web analytics dashboard user service
├── web/                           # Swiss-grid anti-slop Web Dashboard UI
│   ├── index.html                 # Single-page application markup
│   ├── styles.css                 # Clean CSS variables & dark/light palette
│   ├── app.js                     # Reactive dashboard frontend & data visualizations
│   ├── i18n.js                    # Bilingual translation engine (EN / PT-BR)
│   └── refresh.mjs                # Auto-refresh focus pause rules
├── tests/                         # Automated unit test suite
│   ├── test_account_switch.py     # Safe credential saving and provider switching tests
│   ├── test_export_privacy.py     # Privacy masking, forecasting and CSV export tests
│   ├── test_frontend_refresh.py   # Auto-refresh focus pause regression tests
│   ├── test_robustness.py         # Pricing/benchmark lookup, MIME, index & keyring timeout tests
│   ├── test_token_split.py        # Token backfill and ledger integrity tests
│   └── test_web_auth.py           # Token permissions, session revocation, PID & lock-DOM auth tests
├── docs/screenshots/              # High-resolution documentation screenshots
├── install.sh                     # Symlinks binaries, installs plugin & enables services
├── uninstall.sh                   # Clean uninstaller (preserves historical token DB)
├── AGENTS.md                      # Architecture, database schema & AI session guidelines
├── LICENSE                        # MIT License
└── README.md                      # Documentation
```

---

## Requirements

- **Linux** (Arch Linux / Omarchy recommended, or any desktop running Hyprland + Quickshell)
- **Python 3.10+** (standard library only; no pip dependencies required for CLI or web server)
- **systemd** (user session support)
- **libsecret** (`secret-tool`, for Google/Antigravity keyring integration)
- **Node.js** (optional, used only for syntax checking `web/*.js`)

---

## Installation

1. Clone this repository into your projects directory:

   ```bash
   git clone https://github.com/1weell/omarchy-token-meter.git ~/Projects/omarchy-token-meter
   cd ~/Projects/omarchy-token-meter
   ```

2. Run the installation script:

   ```bash
   ./install.sh
   ```

3. Reload the Omarchy bar:

   ```bash
   omarchy restart shell
   ```

4. Verify that the services are active:

   ```bash
   systemctl --user status omarchy-tokens.service
   systemctl --user status omarchy-tokens-web.service
   ```

5. Open the authenticated Web Dashboard:

   ```bash
   omatokens-web --open
   # or visit http://127.0.0.1:8765 and unlock with:
   omatokens-web --print-token
   ```

---

## Testing

Run the test suite using Python's built-in `unittest` runner:

```bash
python3 -m unittest discover -s tests -v
```

All 42 tests should pass without external network calls or database side-effects.

---

## Uninstallation

To remove all symlinks and stop the user services:

```bash
./uninstall.sh
```

Your token history in `~/.local/share/omarchy-tokens/` and configuration in `~/.config/omarchy-tokens/` are safely preserved.

---

## License

This project is licensed under the [MIT License](LICENSE).
