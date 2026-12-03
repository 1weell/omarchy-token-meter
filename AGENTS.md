# AGENTS.md — Handoff Context for `omarchy-token-meter`

## Purpose
Persistent multi-account and multi-provider AI token meter for Omarchy (`io.github.1weell.token-meter`, with legacy `local.token-meter` alias), modeled after `io.github.kevzakaria.energy-meter`.

## Architecture & Symlinks
- Source repo: `~/Projects/omarchy-token-meter/` (root layout with `manifest.json`, `Panel.qml`, `Bucket.qml`, `Sparkline.qml`)
- `install.sh` symlinks & units:
  - `~/.local/bin/{omatokens,omatokens-accounts,omatokens-web,omatokens-task}` -> `bin/*`
  - `~/.config/omarchy/plugins/io.github.1weell.token-meter` and `~/.config/omarchy/plugins/local.token-meter` -> repo root `.` (refuses to delete real directories)
  - `~/.config/systemd/user/omarchy-tokens.service` and `omarchy-tokens-web.service` <- copied from `systemd/`
- Bar registration: `~/.config/omarchy/shell.json` (`bar.layout.right` has `{"id": "local.token-meter"}` or `io.github.1weell.token-meter`).
- Runtime state (`~/.local/share/omarchy-tokens/`, mode `0700`):
  - SQLite DB: `tokens.db` (WAL mode)
  - Sync lock: `sync.lock` (`fcntl.flock` guarded transactions)
  - Web auth & control (`0600`, symlink-safe): `web.token`, `web.token.lock`, `web.token.revoked.json`, `web.pid`, `web.lock`
  - Task observations: `task-observations.jsonl`
  - Config: `~/.config/omarchy-tokens/config.json`

## Database Schema & Key Tables
1. **`watermarks (provider, model, ...)`**:
   - Uses a global cursor with `PRIMARY KEY (provider, model)` rather than per-account.
   - Cumulative tokens from `modelUsage` represent machine-wide totals; this avoids double-counting or losing deltas during `Account A -> Account B -> Account A` transitions.
   - The calculated positive delta is credited to the currently detected `active_account` in `daily_totals` and `samples`.
2. **`account_limits (provider, account, limits_json, updated_ts)`**:
   - Stores limits per `(provider, account)`.
   - Prevents quota overwrites when switching accounts, allowing multiple accounts (e.g. primary and secondary) to display simultaneously in `omatokens quota` and widget UI.
3. **`meta_kv (k, v)`**:
   - Key-value store for internal flags (e.g. `backfilled_v2`) and cached live currency exchange rates (`usd_brl_rate` and `usd_brl_fetched_ms`).
4. **`quota_snapshots`, `daily_totals` & `samples`**:
   - `quota_snapshots`: Timestamped quota records segmented across resets (triggered by drop in `percent` or change in `resets_at`) to calculate true tokens burned per 1%.
   - `daily_totals`: Aggregated tokens per `(date, provider, account, model)` with split input, output, cache-read, and cache-creation counts.
   - `samples`: Hourly token samples indexed on `(provider, account, ts)` and `(provider, account, date, model)`.

## Web Dashboard Security (`bin/omatokens-web`)
- Loopback server (`127.0.0.1:8765`) requires `Authorization: Bearer <token>` or signed `HttpOnly; SameSite=Strict` session cookies (`omatokens_session`) on all `/api/*` data & export routes.
- Token lifecycle (`--print-token`, `--rotate-token`, `--open`): `flock`-serialized creation in `web.token` (`0700`/`0600`), symlink refusal, and PID UID/cmdline checks before sending `SIGHUP`.
- Session revocation (`web.token.revoked.json`) persists across restarts with expiry pruning; login attempts are rate-limited; strict `Host` / `Origin` / `Sec-Fetch-Site` checks and CSP/`no-store` headers apply.
- Frontend lock state (`web/app.js`, `web/styles.css`): clears account/filter state and bumps `state.authEpoch` to discard late in-flight fetches; `[hidden] { display: none !important }` hides locked/dashboard sections cleanly.

## Key Data Sources & Known Quirks
1. **AGY vs `io.github.gokivego.antigravity-usage`**:
   - The third-party `antigravity-usage` plugin deletes `~/.local/state/omarchy/agents/usage/agy.json` and writes `antigravity.json` using a rough `len(text)//4` estimate (~18M vs ~3.74B real tokens).
   - `omatokens` works around this by falling back to `~/.cache/omarchy/agent-usage/agy-scan-*.json` and `antigravity-limits.json`, and dropping `antigravity` when real `agy` data is present.
   - `omarchy agent usage update agy` regenerates `agy.json` + `agy-scan-*.json` (called by `omatokens sync --force` and periodically in `cmd_daemon`).
2. **Limits Resolution (`antigravity-limits.json` vs `agy-limits-*.json`)**:
   - `antigravity-limits.json` has model-family granularity (`Gemini 5h`, `Gemini weekly`, `Claude + GPT weekly`) but lacks account identity.
   - `agy-limits-*.json` has hashed account caches (`Weekly (7-day)` / `Session (5-hour)`).
   - `omatokens` prioritizes `antigravity-limits.json` for the active account when fresh (`ag_ts >= agy_ts - 60000`), falling back to `agy-limits-*.json` when stale or when reading secondary accounts.
3. **Active Google Account Detection**:
   - `~/.gemini/google_accounts.json` is often stale for `agy`.
   - Live active account is in keyring: `secret-tool lookup service gemini username antigravity` -> JSON `id_token_email`.
4. **Codex Daily History**:
   - `~/.cache/omarchy/agent-usage/codex-rollouts-*.json` stores `files[*].days[YYYY-MM-DD][model] = [input, output, cache_read, cache_create, prompts]`.
5. **USD/BRL API Equivalent**:
   - `agy` is ~94% `cache_read`, ~5.4% `input`, ~0.5% `output`. Unsplit historical days are split by `modelUsage` ratios during backfill so they are not priced at 100% output rate.
   - Currency toggle `USD <-> BRL` fetches live rates from AwesomeAPI (`economia.awesomeapi.com.br`) with a 6-hour SQLite cache and fallback to 5.95.

## Omarchy QML Plugin Rules
- Always keep `implicitWidth: button.implicitWidth` and `implicitHeight: button.implicitHeight` on `Panel` root so `charlieras262.floating-bar` allocates width.
- Use `textFormat: Text.PlainText` on all dynamic `Text` elements and `Style.duration(...)` for animations.
- Quotas are grouped by `(provider, account)` with `ACTIVE` badges on live accounts and a collapsible `+N idle` expander for 0.0% limits.
- The cost pill in `Panel.qml` lives on a dedicated interactive line (`heroCostBox`) below the token count, preventing large BRL numbers (e.g. `~R$12450.00`) from truncating.
- `Sparkline.qml` aligns `t0 = first` for multi-day ranges, displays `Peak <val>` readout and baseline micro-labels, and supports crosshair hover readouts.
- Never use `curl` or `/bin/sh -c` in QML (`Panel.qml` invokes `root.webCli, "--open"` and local CLI directly).
- Restart/verify shell after QML edits:
  ```bash
  omarchy restart shell
  omarchy-shell io.github.1weell.token-meter open
  omarchy-shell io.github.1weell.token-meter close
  journalctl --user --no-pager -n 20 | grep -i "token-meter"
  ```

## Swarm Team Recipe
When using an Antigravity agent swarm to maintain or evolve this repository, follow this specialized team distribution:

| Role | Model | Purpose & Responsibilities |
|---|---|---|
| `cataloguer` | `gemini-4-hydrogen-medium` | Economical exploration, file & function mapping, read-only SQLite/journalctl inspections, maintaining `README.md` and `AGENTS.md`. |
| `supervisor` | `gemini-4-hydrogen-medium` | Quality guardian, reviewing action plans, coordinating handoffs, running non-destructive validations (`omatokens`, SQLite integrity, `omarchy-shell`). |
| `bug-hunter` | `gemini-4-hydrogen-medium` | Forensic bug investigation, finding edge cases, race conditions, parser quirks (UTC/local timezone, JWT, keyring), and QML binding traps. |
| `critical-reviewer` | `gemini-4-hydrogen-medium` | Strict diff auditing, validating schema preservation, contract compatibility (`--json`), and Omarchy QML compliance before merges. |
| `backend-dev` | `gemini-4-neon-medium` | Python implementation in `bin/omatokens`, SQLite migrations, transactional locking (`flock`), and `systemd` integration. |
| `ux-dev` | `gemini-4-neon-medium` | Quickshell QML evolution in `Panel.qml`, `Bucket.qml`, and `Sparkline.qml`, maintaining layout balance and animations. |

## Codex / ChatGPT Team Recipe

Use Codex collaboration tools to coordinate bounded subagents. Current session exposes `spawn_agent`, `list_agents`, `send_message`, `followup_task`, `wait_agent`, and `interrupt_agent`; `spawn_agent` returns a task path, not a confirmed usage-session ID. Subagents share this checkout and filesystem. They do not receive AGY-style physical copies by default, so keep exploration read-only, assign one writer per file/contract, and avoid concurrent edits to shared files. Use a separate Git worktree only after confirming required uncommitted work is represented there; managed worktrees do not copy uncommitted changes.

Model availability and descriptions are session-specific, not project guarantees. At the 2026-11-21 review, available overrides included `gpt-6-luna` (described as fast/affordable for easier tasks), `gpt-6.1-sol` (previous-generation coding), `gpt-6.2-sol` (fast go-to coding), and `gpt-6.2-astra` (most capable for complex work), plus `gpt-6.1-terra`, `gpt-6-astra`, `gpt-6-sol`, `gpt-5.6-sol`, `gpt-5.6-terra`, and `gpt-5.6-luna`. Supported reasoning levels vary by model; common levels are `low`, `medium`, `high`, `xhigh`, and `max`. `ultra` is not listed for Luna models. Price, context limits, and rate limits were not exposed; do not claim a cheapest model or budget from names alone.

Suggested routing; use lowest effort that meets acceptance criteria and escalate only on concrete difficulty:

| Role | Model / reasoning | Assignment and escalation |
|---|---|---|
| `cataloguer` / docs | `gpt-6-luna`, `low` | Read-only file map, logs, documentation. Tool describes it as fast/affordable; project has no measured usage for this model. Escalate to `gpt-6.1-sol`, `medium`, for nontrivial code paths. |
| `supervisor` | `gpt-6.1-sol`, `medium` | Coordinate compact acceptance criteria and validate evidence. Escalate to `gpt-6.2-astra`, `high`, for architecture or unresolved disagreements. |
| `bug-hunter` | `gpt-6.1-sol`, `high` | Investigate bounded race/parser/QML issues read-only first. Escalate to `gpt-6.2-astra`, `high` or `xhigh`, for hard concurrency, migration, or data-integrity cases. |
| `critical-reviewer` | `gpt-6.1-sol`, `high` | Independent diff/contract review. Escalate to `gpt-6.2-astra`, `high` or `xhigh`, for security, schema, or disputed findings. |
| `backend-dev` | `gpt-6.1-sol`, `medium` | Routine Python/API work with narrow file ownership. Escalate to `gpt-6.2-sol`, `high`, then Astra only for structural changes. |
| `ux-dev` | `gpt-6.1-sol`, `medium` | Routine QML/Web implementation; assign `gpt-6.1-terra`, `medium`, when visual inspection is central. Escalate to `gpt-6.2-sol`, `high`, for complex UI behavior. |

Local `/api/insights` and `/api/models` provide comparative **estimated API-equivalent** cost and curated benchmark indices, not Codex subscription spend or independently verified rankings. On 2026-11-21, `/api/insights?period=week` recommended Gemini `flash-low` for subagents (IQ 64, $0.078/M estimated), `hydrogen-low` for coding (IQ 73, $0.166/M), and `argon-high` for hard audits (IQ 84, $1.044/M). `/api/models?period=week&provider=codex` recorded `gpt-6.1-terra` at IQ 71 / coding 74 / $0.118/M estimated (1.18M tokens), `gpt-6.1-sol` at 81 / 85 / $0.281/M (216.1M tokens), and `gpt-6.2-sol` at 83 / 86 / $0.368/M (9.36M tokens). These values are period-specific and come from `MODEL_BENCHMARK_INDEX` in `bin/omatokens-web` and `MODEL_RATE_RULES` in `bin/omatokens`; use only as local heuristics. In particular, do not infer the unmeasured cost of `gpt-6-luna` or Astra from adjacent model names.

### Codex agent-usage attribution status

`bin/omatokens` currently imports `~/.cache/omarchy/agent-usage/codex-rollouts-*.json` by session/model/day. A metadata-only inspection on 2026-11-21 found `session`, provider/model, and daily token arrays, but no agent role. No role attribution currently appears in this cache. Do not assign subagent token usage by prompt, model name, task title, or equal-share estimates.

Proposed safe instrumentation: have the orchestration layer append a local sidecar record for each dispatched task, with `run_id`, exact child `session_id` when available, `parent_session_id`, `role`, selected `model`, and `source`. Join token totals only on exact session ID and model/date records already present in Codex usage data. If the orchestration API does not expose a child session ID or the usage cache has only parent totals, retain `role=unknown` and report agent-level consumption as `Unavailable`. Keep sidecar optional and outside `tokens.db` initially; any later schema change needs an idempotent migration tested on a temporary database copy.

For normal parallel work, start with one read-only cataloguer and no more than two independent writers/reviewers. Give each task narrow `owns` paths, explicit acceptance checks, and a short handoff. Use `followup_task` for focused fixes, then an independent reviewer. Codex subagents do not provide AGY's preflight/hash/isolation workflow automatically; inspect each diff and validate the combined checkout before accepting it.
