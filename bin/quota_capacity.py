"""Conservative historical quota capacity estimates; no official USD capacity known."""

from __future__ import annotations

import bisect
import datetime as dt
import sqlite3
from collections import defaultdict
from typing import Any

MIN_WEEK_BURN = 0.10
MAX_SOURCE_SKEW = 300


def _week(ts: int) -> str:
    day = dt.datetime.fromtimestamp(ts, dt.timezone.utc).date()
    return (day - dt.timedelta(days=day.weekday())).isoformat()


def _family(provider: str, label: str) -> str:
    text = label.lower()
    if provider in ("agy", "antigravity"):
        if "gemini" in text:
            return "gemini"
        if "claude" in text or "gpt" in text:
            return "claude_gpt"
        if "argon" in text:
            return "argon"
        return "unknown"
    return provider


def _window(core: Any, label: str) -> tuple[str, int] | None:
    seconds = core._quota_window_seconds(label)
    if seconds == 5 * 3600:
        return "5h", seconds
    if seconds == 7 * 86400:
        return "weekly", seconds
    return None


def _columns(conn: sqlite3.Connection, table: str) -> set[str]:
    return {str(row[1]) for row in conn.execute("PRAGMA table_info(" + table + ")")}


def _sample_spend(core: Any, samples: list[sqlite3.Row], times: list[int], start: int, end: int,
                  sc: set[str], provider: str, account: str, label: str) -> tuple[float, set[str], bool]:
    """Return matched API-equivalent spend, model evidence, and pricing validity."""
    left = bisect.bisect_right(times, start)
    right = bisect.bisect_right(times, end)
    spend = 0.0
    models: set[str] = set()
    has_usage = False
    pricing_valid = True
    for sample in samples[left:right]:
        if "synthetic" in sc and int(sample["synthetic"] or 0):
            continue
        model = str(sample["model"] or "")
        if not core._model_matches_quota_label(provider, model, label):
            continue
        values = {
            key: int(sample[key] or 0) if key in sc else 0
            for key in ("input_tokens", "output_tokens", "cache_read_tokens", "cache_creation_tokens", "total_tokens")
        }
        if values["total_tokens"] <= 0:
            continue
        has_usage = True
        models.add(model)
        _rates, _role, fallback = core._model_pricing_and_role_meta(provider, model)
        has_breakdown = sum(values[key] for key in (
            "input_tokens", "output_tokens", "cache_read_tokens", "cache_creation_tokens",
        )) > 0
        if fallback or not has_breakdown:
            pricing_valid = False
            continue
        spend += core._estimate_usd(
            provider, values["input_tokens"], values["output_tokens"], values["cache_read_tokens"],
            values["cache_creation_tokens"], values["total_tokens"], model,
        )
    return spend, models, has_usage and pricing_valid


def build_capacity_history(
    conn: sqlite3.Connection,
    core: Any,
    now_ts: int,
    accounts: list[dict[str, Any]],
    provider: str = "",
    account: str = "",
    *,
    hide_codex_default: bool = False,
) -> dict[str, Any]:
    tables = {str(row[0]) for row in conn.execute("SELECT name FROM sqlite_master WHERE type='table'")}
    empty = {"rate_table_version": core.RATE_TABLE_VERSION, "accounts": accounts, "series": [], "reported": []}
    if not {"quota_snapshots", "samples"}.issubset(tables):
        return empty
    qcols, sc = _columns(conn, "quota_snapshots"), _columns(conn, "samples")
    required = {"provider", "account", "label", "percent", "resets_at", "ts"}
    if not required.issubset(qcols):
        return empty

    source_expr = "source_ts" if "source_ts" in qcols else "NULL"
    tier_expr = "tier" if "tier" in qcols else "NULL"
    rows = conn.execute(
        "SELECT id,ts,provider,account,label,percent,resets_at," + source_expr + " AS source_ts," + tier_expr + " AS tier "
        "FROM quota_snapshots WHERE (?='' OR provider=?) AND (?='' OR account=?) ORDER BY provider,account,label,ts,id",
        (provider, provider, account, account),
    ).fetchall()

    grouped_samples: dict[tuple[str, str], tuple[list[sqlite3.Row], list[int]]] = {}
    sample_required = {"ts", "provider", "account", "model"}
    if sample_required.issubset(sc):
        sample_fields = [field for field in (
            "ts", "provider", "account", "model", "input_tokens", "output_tokens", "cache_read_tokens",
            "cache_creation_tokens", "total_tokens", "synthetic",
        ) if field in sc]
        sample_rows = conn.execute(
            "SELECT " + ",".join(sample_fields) + " FROM samples "
            "WHERE ts<=? AND (?='' OR provider=?) AND (?='' OR account=?) ORDER BY provider,account,ts",
            (now_ts, provider, provider, account, account),
        ).fetchall()
        grouped: dict[tuple[str, str], list[sqlite3.Row]] = defaultdict(list)
        for sample in sample_rows:
            grouped[(str(sample["provider"]), str(sample["account"]))].append(sample)
        for key, items in grouped.items():
            grouped_samples[key] = (items, [int(item["ts"]) for item in items])

    snapshots: dict[tuple[str, str, str], list[sqlite3.Row]] = defaultdict(list)
    for row in rows:
        if hide_codex_default and (row["provider"], row["account"]) == ("codex", "default"):
            continue
        clean_label = core._normalize_quota_label(str(row["label"] or ""))
        snapshots[(str(row["provider"]), str(row["account"]), clean_label)].append(row)

    # Accumulate spend and burn, then divide once. The bucket key retains exact
    # label and legacy status so distinct quota families never blend.
    buckets: dict[tuple[str, str, str | None, str, str, str, bool, str], dict[str, Any]] = {}
    for (prov, acct, label), points in snapshots.items():
        window_info = _window(core, label)
        family = _family(prov, label)
        if window_info is None or family == "unknown":
            continue
        window, duration = window_info
        max_gap_modern = min(6 * 3600, duration)
        max_gap_legacy = min(24 * 3600, duration)

        # Drop malformed observations, dedupe exact provider observation times,
        # and keep newest collector record for each verified source timestamp.
        valid_points: list[sqlite3.Row] = []
        by_source: dict[tuple[str, int], sqlite3.Row] = {}
        for point in points:
            try:
                collect_ts = int(point["ts"])
                percent = float(point["percent"])
            except (TypeError, ValueError):
                continue
            if collect_ts > now_ts + MAX_SOURCE_SKEW:
                continue
            reset = str(point["resets_at"] or "").strip()
            reset_ts = core._parse_quota_reset_timestamp(reset) if reset else None
            if not reset or reset_ts is None or not 0 <= percent <= 1:
                continue
            source_ts = point["source_ts"]
            if source_ts is None:
                key = ("legacy", collect_ts)
                mark_ts = collect_ts
            else:
                try:
                    source_ts = int(source_ts)
                except (TypeError, ValueError):
                    continue
                if source_ts <= 0 or abs(collect_ts - source_ts) > MAX_SOURCE_SKEW or source_ts > now_ts + MAX_SOURCE_SKEW:
                    continue
                key = ("modern", source_ts)
                mark_ts = source_ts
            if reset_ts <= mark_ts - MAX_SOURCE_SKEW or reset_ts > mark_ts + duration + MAX_SOURCE_SKEW:
                continue
            prior = by_source.get(key)
            if prior is None or collect_ts > int(prior["ts"]):
                by_source[key] = point
        valid_points = sorted(by_source.values(), key=lambda row: (
            0 if row["source_ts"] is None else 1,
            int(row["ts"] if row["source_ts"] is None else row["source_ts"]),
            int(row["ts"]),
        ))

        # Equal-percent polls remain part of current burn interval. Their usage
        # accumulates until percent rises, reset changes, tier changes, or gap fails.
        anchor: sqlite3.Row | None = None
        pending_spend = 0.0
        pending_models: set[str] = set()
        pending_valid = True
        pending_has_usage = False
        cursor: sqlite3.Row | None = None
        for point in valid_points:
            if anchor is None:
                anchor = point
                cursor = point
                continue
            old_legacy = anchor["source_ts"] is None
            new_legacy = point["source_ts"] is None
            if old_legacy != new_legacy:
                anchor = point
                cursor = point
                pending_spend, pending_models, pending_valid, pending_has_usage = 0.0, set(), True, False
                continue
            old_mark = int(anchor["ts"] if old_legacy else anchor["source_ts"])
            new_mark = int(point["ts"] if new_legacy else point["source_ts"])
            if new_mark <= old_mark:
                continue
            max_gap = max_gap_legacy if old_legacy else max_gap_modern
            if new_mark - old_mark > max_gap:
                anchor = point
                cursor = point
                pending_spend, pending_models, pending_valid, pending_has_usage = 0.0, set(), True, False
                continue
            if str(anchor["resets_at"] or "") != str(point["resets_at"] or "") or anchor["tier"] != point["tier"]:
                anchor = point
                cursor = point
                pending_spend, pending_models, pending_valid, pending_has_usage = 0.0, set(), True, False
                continue
            if not old_legacy and new_mark <= old_mark:
                continue

            # Spend uses collector timestamps, matching where samples are stamped.
            pair_samples, pair_times = grouped_samples.get((prov, acct), ([], []))
            sample_start = int(cursor["ts"] if cursor is not None else anchor["ts"])
            spend, models, priced = _sample_spend(
                core, pair_samples, pair_times, sample_start, int(point["ts"]), sc, prov, acct, label,
            )
            cursor = point
            pending_spend += spend
            pending_models.update(models)
            if models:
                pending_has_usage = True
            if not priced and models:
                pending_valid = False

            try:
                before, after = float(anchor["percent"]), float(point["percent"])
            except (TypeError, ValueError):
                anchor = point
                cursor = point
                pending_spend, pending_models, pending_valid, pending_has_usage = 0.0, set(), True, False
                continue
            burn = after - before
            if burn < 0:
                anchor = point
                cursor = point
                pending_spend, pending_models, pending_valid, pending_has_usage = 0.0, set(), True, False
                continue
            if burn == 0:
                continue
            if pending_has_usage and pending_valid and pending_models:
                wk = _week(int(point["ts"]))
                tier = str(point["tier"]) if point["tier"] not in (None, "") else None
                key = (prov, acct, tier, family, label, window, old_legacy, wk)
                bucket = buckets.setdefault(key, {
                    "week": wk, "spend_sum": 0.0, "observed_usage_usd": 0.0, "observed_burn": 0.0,
                    "reset_windows": set(), "intervals": 0, "models": set(), "legacy": old_legacy,
                })
                bucket["spend_sum"] += pending_spend
                bucket["observed_usage_usd"] += pending_spend
                bucket["observed_burn"] += burn
                bucket["reset_windows"].add(str(point["resets_at"]))
                bucket["intervals"] += 1
                bucket["models"].update(pending_models)
            # New percentage observation becomes next anchor; no spend double count.
            anchor = point
            cursor = point
            pending_spend, pending_models, pending_valid, pending_has_usage = 0.0, set(), True, False

    series_map: dict[tuple[str, str, str | None, str, str, str, bool], list[dict[str, Any]]] = defaultdict(list)
    for (prov, acct, tier, family, label, window, legacy, week), bucket in buckets.items():
        if bucket["observed_burn"] < MIN_WEEK_BURN:
            continue
        capacity = bucket["spend_sum"] / bucket["observed_burn"]
        if capacity <= 0:
            continue
        item = {
            "week": week,
            "estimated_usd": round(capacity, 6),
            "observed_usage_usd": round(bucket["observed_usage_usd"], 6),
            "observed_burn": round(bucket["observed_burn"], 6),
            "windows": len(bucket["reset_windows"]),
            "intervals": bucket["intervals"],
            "models": sorted(bucket["models"]),
            "legacy": legacy,
            "change_pct": None,
        }
        series_map[(prov, acct, tier, family, label, window, legacy)].append(item)

    result = []
    for (prov, acct, tier, family, label, window, legacy), weeks in series_map.items():
        weeks.sort(key=lambda item: item["week"])
        for previous, current in zip(weeks, weeks[1:]):
            previous_date = dt.date.fromisoformat(previous["week"])
            current_date = dt.date.fromisoformat(current["week"])
            consecutive = (current_date - previous_date).days == 7
            comparable = previous["models"] == current["models"] and previous["legacy"] == current["legacy"]
            if consecutive and comparable and not legacy and tier is not None and previous["estimated_usd"] > 0:
                current["change_pct"] = round(
                    100 * (current["estimated_usd"] - previous["estimated_usd"]) / previous["estimated_usd"], 2,
                )
        result.append({
            "provider": prov, "account": acct, "tier": tier, "label": label,
            "family": family, "window": window, "legacy": legacy, "weeks": weeks,
        })
    result.sort(key=lambda item: (
        item["provider"], item["account"], item["tier"] or "", item["family"], item["label"], item["window"], item["legacy"],
    ))
    return {"rate_table_version": core.RATE_TABLE_VERSION, "accounts": accounts, "series": result, "reported": []}
