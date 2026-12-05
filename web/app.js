import { T, tr, lang, locale, setLang, startI18n } from "/i18n.js";
import { shouldPauseAutoRefresh } from "/refresh.mjs";
/* Omarchy Token Meter — Analytics Dashboard (Zero-Build Vanilla ES6) */

const VIEW_TITLES = {
  overview: "Overview",
  models: "Model Analytics",
  agents: "Agent Analytics",
  costs: "Cost Intelligence",
  quotas: "Quota Pace & Forecast",
  timeline: "Usage Timeline",
  insights: "Efficiency Insights",
};

const PALETTE = [
  "#06b6d4", // cyan
  "#a78bfa", // violet
  "#10b981", // emerald
  "#f59e0b", // amber
  "#f43f5e", // rose
  "#60a5fa", // blue
  "#2dd4bf", // teal
  "#f472b6", // pink
];

const state = {
  authenticated: false,
  authEpoch: 0,
  view: "overview",
  period: "month",
  provider: "",
  account: "",
  model: "",
  startDate: "",
  endDate: "",
  compare: false,
  currency: "BRL",
  usdBrl: 5.95,
  filtersMeta: null,
  filters: null,
  health: null,
  cache: {},
  autoRefresh: true,
  countdown: 30,
  // Module-local UI state
  modelSort: { key: "total_tokens", dir: "desc" },
  modelSearch: "",
  matrixScale: "log", // log | linear
  matrixYMode: "efficiency", // efficiency | intelligence | error_rate
  matrixXMode: "cost", // cost | quota
  matrixProv: "all", // all | provider id
  compareA: "",
  compareB: "",
  hiddenSeries: new Set(),
  agentSearch: "",
  agentTreeMode: true,
  agentPage: 0,
  timelineMode: "stacked-bar", // stacked-bar | area | cost | nocache
  quotaHours: 48,
  quotaShowIdle: false,
  quotaSearch: "",
  quotaFilter: "all", // all | 5h | weekly | critical | exhaust
  quotaSort: "used", // used | reset | pace | eta | account
  quotaGroupByAccount: false,
  quotaAccountsCollapsed: false,
  quotaCapacityHistoryOpen: false,
  privacy: localStorage.getItem("omatokens_privacy") !== "off",
  revealed: new Set(),
  heatmapMetric: "tokens", // tokens | cost | model
  simShiftPct: 30,
  simCacheBoostPct: 5,
  simInputTokens: 50000,
  simOutputTokens: 12000,
  simCacheTokens: 30000,
  simRuns: 10,
  simModelA: "",
  simModelB: "",
};

// ── DOM References ──────────────────────────────────────────────────────────
const el = {
  authGate: document.getElementById("authGate"),
  authForm: document.getElementById("authForm"),
  authTokenInput: document.getElementById("authTokenInput"),
  authError: document.getElementById("authError"),
  logoutBtn: document.getElementById("logoutBtn"),
  sidebar: document.getElementById("sidebar"),
  openSidebarBtn: document.getElementById("openSidebarBtn"),
  closeSidebarBtn: document.getElementById("closeSidebarBtn"),
  navItems: document.querySelectorAll(".nav-item"),
  viewTitle: document.getElementById("viewTitle"),
  viewRange: document.getElementById("viewRange"),
  periodPills: document.getElementById("periodPills"),
  startDateFilter: document.getElementById("startDateFilter"),
  endDateFilter: document.getElementById("endDateFilter"),
  compareToggle: document.getElementById("compareToggle"),
  providerFilter: document.getElementById("providerFilter"),
  accountFilter: document.getElementById("accountFilter"),
  modelFilter: document.getElementById("modelFilter"),
  clearFiltersBtn: document.getElementById("clearFiltersBtn"),
  favoritesBtn: document.getElementById("favoritesBtn"),
  currencyToggle: document.getElementById("currencyToggle"),
  exportCsvTop: document.getElementById("exportCsvTop"),
  manualRefreshBtn: document.getElementById("manualRefreshBtn"),
  autoRefreshToggle: document.getElementById("autoRefreshToggle"),
  refreshCountdown: document.getElementById("refreshCountdown"),
  healthDot: document.getElementById("healthDot"),
  healthText: document.getElementById("healthText"),
  lastUpdated: document.getElementById("lastUpdated"),
  errorBanner: document.getElementById("errorBanner"),
  contentRoot: document.getElementById("contentRoot"),
  tooltip: document.getElementById("chartTooltip"),
  drawer: document.getElementById("detailDrawer"),
  drawerBackdrop: document.getElementById("drawerBackdrop"),
  drawerEyebrow: document.getElementById("drawerEyebrow"),
  drawerTitle: document.getElementById("drawerTitle"),
  drawerBody: document.getElementById("drawerBody"),
  closeDrawerBtn: document.getElementById("closeDrawerBtn"),
};

// ── Utilities & Formatters ──────────────────────────────────────────────────
function esc(val) {
  return String(val ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function isGenericAcct(a) {
  const low = String(a || "").trim().toLowerCase();
  return low === "" || low === "default" || low === "prepaid";
}
// Privacy mask: first 3 chars + bullets unless privacy is off or the account was clicked open.
function acct(a) {
  const s = String(a || "").trim();
  if (!state.privacy || isGenericAcct(s) || state.revealed.has(s)) return s;
  const local = s.includes("@") ? s.slice(0, s.indexOf("@")) : s;
  return `${local.slice(0, 3)}•••`;
}
function maskEmailsInText(txt) {
  if (!state.privacy || !txt) return String(txt || "");
  return String(txt).replace(/([a-zA-Z0-9._%+-]{3})[a-zA-Z0-9._%+-]*@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g, (full, p3) => state.revealed.has(full) ? full : `${p3}•••`);
}
function acctHtml(a) {
  const s = String(a || "").trim();
  if (isGenericAcct(s)) return esc(s || "Default account");
  return `<span class="acct-mask" data-acct="${esc(s)}" style="cursor:pointer" title="clique para mostrar/ocultar">${esc(acct(s))}</span>`;
}

function fmtTokens(n) {
  const v = Number(n) || 0;
  const abs = Math.abs(v);
  if (abs >= 1e9) return (v / 1e9).toFixed(2) + "B";
  if (abs >= 1e6) return (v / 1e6).toFixed(2) + "M";
  if (abs >= 1e3) return (v / 1e3).toFixed(1) + "K";
  return Math.round(v).toLocaleString("en-US");
}

function fmtExact(n) {
  return Math.round(Number(n) || 0).toLocaleString("en-US");
}

function fmtMoney(usd, decimals = 2) {
  const v = Number(usd) || 0;
  if (state.currency === "BRL") {
    const brl = v * state.usdBrl;
    if (brl !== 0 && Math.abs(brl) < 0.01) {
      return brl < 0 ? "-< R$ 0,01" : "< R$ 0,01";
    }
    return "R$ " + brl.toLocaleString("pt-BR", { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
  }
  if (v !== 0 && Math.abs(v) < 0.01) {
    return v < 0 ? "-< US$ 0,01" : "< US$ 0,01";
  }
  return "$" + v.toLocaleString("en-US", { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
}

function fmtPct(v, decimals = 1) {
  if (v === null || v === undefined || Number.isNaN(Number(v))) return "—";
  return Number(v).toFixed(decimals) + "%";
}

function fmtDelta(pct, partial = false) {
  if (pct === null || pct === undefined || Number.isNaN(Number(pct))) {
    return `<span class="badge badge-muted">no prior</span>`;
  }
  const n = Number(pct);
  const sign = n > 0 ? "+" : "";
  const cls = n > 15 ? "badge-amber" : n < 0 ? "badge-emerald" : "badge-cyan";
  if (partial) {
    return `<span class="badge badge-muted" title="O período anterior tem dados em menos de 60% dos dias — a variação (${sign}${n.toFixed(0)}%) não é confiável.">⚠ base parcial</span>`;
  }
  return `<span class="badge ${cls}">${sign}${n.toFixed(1)}% vs prev</span>`;
}

const LOCAL_TZ = Intl.DateTimeFormat().resolvedOptions().timeZone;
function fmtDateTime(iso) {
  if (!iso) return "—";
  const norm = typeof iso === "string" && /^\d{4}-\d{2}-\d{2}$/.test(iso) ? `${iso}T00:00:00` : iso;
  const d = new Date(typeof norm === "number" && norm < 1e12 ? norm * 1000 : norm);
  if (Number.isNaN(d.getTime())) return String(iso);
  return d.toLocaleString(locale(), { month: "short", day: "2-digit", hour: "2-digit", minute: "2-digit", timeZone: LOCAL_TZ });
}

function tierBadge(tier, label) {
  const t = (tier || "").toLowerCase();
  const txt = label || tier || "—";
  if (t === "high" || txt === "Eco") return `<span class="badge badge-emerald">${esc(txt)}</span>`;
  if (t === "medium" || txt === "Balanced" || txt === "Mid") return `<span class="badge badge-amber">${esc(txt)}</span>`;
  return `<span class="badge badge-rose">${esc(txt)}</span>`;
}

function severityBadge(sev) {
  const s = (sev || "info").toLowerCase();
  if (s === "critical") return `<span class="badge badge-rose">Critical</span>`;
  if (s === "warning") return `<span class="badge badge-amber">Warning</span>`;
  if (s === "positive") return `<span class="badge badge-emerald">Optimal</span>`;
  return `<span class="badge badge-cyan">Info</span>`;
}

function provenanceBadge(status) {
  const s = String(status || "Unavailable");
  const norm = s.toLowerCase().replace(/\s+/g, "-");
  const labels = {
    medido: "MEASURED",
    importado: "IMPORTED",
    estimado: "ESTIMATED",
    "sem-atribuição": "UNATTRIBUTED",
  };
  const display = labels[norm] || s.toUpperCase();
  return `<span class="badge prov-${esc(norm)}" title="Data provenance: ${esc(display)}">${esc(display)}</span>`;
}

function intelBadge(iq, coding) {
  if (iq === null || iq === undefined) {
    return `<span class="badge badge-muted" title="Unindexed / aggregate model row">—</span>`;
  }
  const codeTxt = coding !== null && coding !== undefined ? ` · Code ${coding}` : "";
  return `<span class="badge badge-violet" title="Artificial Analysis / Reference: Intelligence ${iq}/100${coding != null ? `, Coding ${coding}/100` : ""}">IQ ${iq}${codeTxt}</span>`;
}

function errorRateBadge(ratePct, count, totalSteps) {
  if (ratePct === null || ratePct === undefined) {
    return `<span class="badge badge-muted" title="No attributed transcript.jsonl steps in period">No transcript</span>`;
  }
  const r = Number(ratePct) || 0;
  const c = count ?? 0;
  const stepTxt = totalSteps ? `${c}/${totalSteps}` : `${c}`;
  const cls = r === 0 ? "badge-emerald" : r < 2 ? "badge-cyan" : r < 8 ? "badge-amber" : "badge-rose";
  return `<span class="badge ${cls}" title="${c} failed step(s)${totalSteps ? ` of ${totalSteps}` : ""} in transcript.jsonl">${r.toFixed(2)}% (${stepTxt})</span>`;
}

function buildQuery(extra = {}) {
  const params = new URLSearchParams();
  params.set("period", extra.period ?? state.period);
  if (state.provider) params.set("provider", state.provider);
  if (state.account) params.set("account", state.account);
  if (state.model) params.set("model", state.model);
  if (state.startDate) params.set("start_date", state.startDate);
  if (state.endDate) params.set("end_date", state.endDate);
  params.set("compare", state.compare ? "1" : "0");
  for (const [k, v] of Object.entries(extra)) {
    if (k !== "period" && v !== undefined && v !== null && v !== "") params.set(k, String(v));
  }
  return params.toString();
}

function syncFiltersToUrl() {
  const params = new URLSearchParams();
  if (state.view && state.view !== "overview") params.set("tab", state.view);
  if (state.period && state.period !== "month") params.set("period", state.period);
  if (state.provider) params.set("provider", state.provider);
  if (state.account) params.set("account", state.account);
  if (state.model) params.set("model", state.model);
  if (state.startDate) params.set("start_date", state.startDate);
  if (state.endDate) params.set("end_date", state.endDate);
  if (state.compare) params.set("compare", "1");
  const hash = params.toString();
  const next = hash ? `#${hash}` : window.location.pathname + window.location.search;
  window.history.replaceState(null, "", next);
}

function loadFiltersFromUrl() {
  const raw = window.location.hash ? window.location.hash.slice(1) : window.location.search.slice(1);
  if (!raw) return;
  const params = new URLSearchParams(raw);
  if (params.get("tab") && VIEW_TITLES[params.get("tab")]) state.view = params.get("tab");
  if (params.get("period")) state.period = params.get("period");
  if (params.get("provider")) state.provider = params.get("provider");
  if (params.get("account")) state.account = params.get("account");
  if (params.get("model")) state.model = params.get("model");
  if (params.get("start_date")) state.startDate = params.get("start_date");
  if (params.get("end_date")) state.endDate = params.get("end_date");
  if (params.get("compare") === "1") state.compare = true;
}

const FAVORITES_KEY = "omatokens_filter_favorites_v1";
function getFavorites() {
  try {
    return JSON.parse(localStorage.getItem(FAVORITES_KEY) || "[]");
  } catch {
    return [];
  }
}
function saveFavorites(list) {
  localStorage.setItem(FAVORITES_KEY, JSON.stringify(list));
}

async function fetchJSON(path) {
  const res = await fetch(path, { cache: "no-store", credentials: "same-origin" });
  if (res.status === 401) {
    setLockedState();
    const err = new Error("Authentication required");
    err.authRequired = true;
    throw err;
  }
  if (!res.ok) throw new Error(`HTTP ${res.status} on ${path.split("?")[0]}`);
  const data = await res.json();
  if (data.status === "error") throw new Error(data.error || path);
  return data;
}

function setLockedState() {
  state.authEpoch++;
  state.authenticated = false;
  state.provider = "";
  state.account = "";
  state.model = "";
  state.filtersMeta = null;
  state.filters = null;
  state.health = null;
  state.cache = {};
  state.revealed.clear();
  for (const select of [el.providerFilter, el.accountFilter, el.modelFilter]) {
    select.replaceChildren(new Option(select.getAttribute("aria-label") || "", ""));
    select.value = "";
  }
  el.contentRoot.replaceChildren();
  closeDrawer();
  el.drawerEyebrow.textContent = "";
  el.drawerTitle.textContent = "";
  el.drawerBody.replaceChildren();
  el.tooltip.replaceChildren();
  el.tooltip.hidden = true;
  el.authTokenInput.value = "";
  el.authGate.hidden = false;
  el.contentRoot.hidden = true;
  el.logoutBtn.hidden = true;
  el.authError.hidden = true;
}

function setUnlockedState() {
  state.authenticated = true;
  el.authGate.hidden = true;
  el.contentRoot.hidden = false;
  el.logoutBtn.hidden = false;
  el.authTokenInput.value = "";
  el.authError.hidden = true;
}

async function initAuth() {
  try {
    const res = await fetch("/api/auth/status", { cache: "no-store", credentials: "same-origin" });
    const status = await res.json();
    if (status.authenticated) setUnlockedState();
    else setLockedState();
  } catch {
    setLockedState();
    el.authError.textContent = "Unable to reach the local dashboard service.";
    el.authError.hidden = false;
  }
}

function showError(msg) {
  if (!msg) {
    el.errorBanner.hidden = true;
    el.errorBanner.textContent = "";
  } else {
    el.errorBanner.hidden = false;
    el.errorBanner.textContent = msg;
  }
}

// ── Tooltip & Drawer ────────────────────────────────────────────────────────
function showTooltip(evt, html) {
  el.tooltip.innerHTML = html;
  el.tooltip.hidden = false;
  moveTooltip(evt);
}

function moveTooltip(evt) {
  if (el.tooltip.hidden) return;
  const pad = 14;
  const rect = el.tooltip.getBoundingClientRect();
  let x = evt.clientX + pad;
  let y = evt.clientY + pad;
  if (x + rect.width > window.innerWidth - 10) x = evt.clientX - rect.width - pad;
  if (y + rect.height > window.innerHeight - 10) y = evt.clientY - rect.height - pad;
  el.tooltip.style.left = Math.max(8, x) + "px";
  el.tooltip.style.top = Math.max(8, y) + "px";
}

function hideTooltip() {
  el.tooltip.hidden = true;
}

function openDrawer(eyebrow, title, bodyHtml) {
  el.drawerEyebrow.textContent = eyebrow;
  el.drawerTitle.textContent = title;
  el.drawerBody.innerHTML = bodyHtml;
  el.drawerBackdrop.hidden = false;
  el.drawer.classList.add("open");
  el.drawer.setAttribute("aria-hidden", "false");
}

function closeDrawer() {
  el.drawer.classList.remove("open");
  el.drawer.setAttribute("aria-hidden", "true");
  el.drawerBackdrop.hidden = true;
}

// ── Reusable SVG Chart Builders ─────────────────────────────────────────────
function renderAreaBarChart(container, items, { valueKey = "tokens", labelKey = "label", color = "#06b6d4", formatVal = fmtTokens, onBarClick = null, height = 210 } = {}) {
  if (!items || !items.length) {
    container.innerHTML = `<div class="empty-state">No data points in this range.</div>`;
    return;
  }
  const W = 720;
  const H = height;
  const pad = { top: 16, right: 16, bottom: 28, left: 80 };
  const plotW = W - pad.left - pad.right;
  const plotH = H - pad.top - pad.bottom;
  const maxVal = Math.max(1, ...items.map((d) => Number(d[valueKey]) || 0));
  const barGap = items.length > 80 ? 0.5 : items.length > 25 ? 2 : 5;
  const barW = Math.max(0.8, (plotW - barGap * (items.length - 1)) / items.length);

  const gridLines = [0, 0.25, 0.5, 0.75, 1].map((t) => {
    const y = pad.top + plotH * (1 - t);
    const val = maxVal * t;
    return `
      <line x1="${pad.left}" y1="${y}" x2="${W - pad.right}" y2="${y}" stroke="rgba(148,163,184,0.1)" stroke-dasharray="${t === 0 ? "" : "3,3"}" />
      <text x="${pad.left - 8}" y="${y + 4}" text-anchor="end" fill="#64748b" font-size="10.5" font-family="var(--font-mono)">${esc(formatVal(val))}</text>
    `;
  }).join("");

  const labelStep = Math.max(1, Math.ceil(items.length / 8));
  const bars = items.map((d, i) => {
    const val = Number(d[valueKey]) || 0;
    const h = Math.max(2, (val / maxVal) * plotH);
    const x = pad.left + i * (barW + barGap);
    const y = pad.top + plotH - h;
    const last = items.length - 1;
    const showLbl = i % labelStep === 0 || (i === last && last % labelStep > labelStep * 0.6);
    const rawLbl = String(d[labelKey] || d.date || "");
    const shortLbl = /^\d{4}-\d{2}-\d{2}$/.test(rawLbl) ? rawLbl.slice(5) : rawLbl;
    const lbl = showLbl
      ? `<text x="${x + barW / 2}" y="${H - 8}" text-anchor="middle" fill="#64748b" font-size="10.5" font-family="var(--font-mono)">${esc(shortLbl)}</text>`
      : "";
    const ariaLbl = `${d[labelKey] || d.date || ""}: ${formatVal(val)}`;
    return `
      <g class="svg-bar-item" data-idx="${i}" tabindex="0" role="button" aria-label="${esc(ariaLbl)}" style="cursor:${onBarClick ? "pointer" : "default"}">
        <rect x="${x}" y="${pad.top}" width="${barW}" height="${plotH}" fill="transparent" />
        <rect x="${x}" y="${y}" width="${barW}" height="${h}" rx="3" fill="${color}" fill-opacity="0.78" class="bar-rect" />
        ${lbl}
      </g>
    `;
  }).join("");

  // Trend polyline overlay
  const pts = items.map((d, i) => {
    const val = Number(d[valueKey]) || 0;
    const x = pad.left + i * (barW + barGap) + barW / 2;
    const y = pad.top + plotH - (val / maxVal) * plotH;
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  }).join(" ");

  container.innerHTML = `
    <svg class="chart-svg" viewBox="0 0 ${W} ${H}" preserveAspectRatio="xMidYMid meet">
      ${gridLines}
      ${bars}
      <polyline points="${pts}" fill="none" stroke="${color}" stroke-width="2" stroke-opacity="0.95" pointer-events="none" />
    </svg>
  `;

  container.querySelectorAll(".svg-bar-item").forEach((node) => {
    const idx = Number(node.dataset.idx);
    const item = items[idx];
    node.addEventListener("mouseenter", (e) => {
      node.querySelector(".bar-rect").setAttribute("fill-opacity", "1");
      const extra = item.est_api_usd !== undefined ? `<div class="tt-row"><span class="tt-muted">Est. Cost</span><span>${fmtMoney(item.est_api_usd)}</span></div>` : "";
      showTooltip(e, `
        <div class="tt-title">${esc(item.date || item[labelKey])}</div>
        <div class="tt-row"><span class="tt-muted">${valueKey === "est_api_usd" ? "Est. API Cost" : "Tokens"}</span><span>${esc(formatVal(item[valueKey]))}</span></div>
        ${valueKey !== "est_api_usd" ? extra : `<div class="tt-row"><span class="tt-muted">Tokens</span><span>${fmtTokens(item.total_tokens)}</span></div>`}
      `);
    });
    node.addEventListener("mousemove", moveTooltip);
    node.addEventListener("mouseleave", () => {
      node.querySelector(".bar-rect").setAttribute("fill-opacity", "0.78");
      hideTooltip();
    });
    if (onBarClick) {
      node.addEventListener("click", () => onBarClick(item));
      node.addEventListener("keydown", (e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          onBarClick(item);
        }
      });
    }
  });

  // Accessible data table toggle (Item 19)
  const tblRows = items.map((d) => `<tr><td>${esc(d.date || d[labelKey] || "")}</td><td class="num">${esc(formatVal(d[valueKey]))}</td></tr>`).join("");
  const toggleBtn = document.createElement("button");
  toggleBtn.type = "button";
  toggleBtn.className = "btn btn-ghost btn-xs chart-table-toggle";
  toggleBtn.textContent = T("Show data table");
  toggleBtn.setAttribute("aria-expanded", "false");
  const tblWrap = document.createElement("div");
  tblWrap.className = "chart-a11y-table";
  tblWrap.hidden = true;
  tblWrap.innerHTML = `<table class="data-table"><thead><tr><th>Period</th><th class="num">Value</th></tr></thead><tbody>${tblRows}</tbody></table>`;
  toggleBtn.addEventListener("click", () => {
    const show = tblWrap.hidden;
    tblWrap.hidden = !show;
    toggleBtn.setAttribute("aria-expanded", String(show));
    toggleBtn.textContent = T(show ? "Hide data table" : "Show data table");
  });
  container.appendChild(toggleBtn);
  container.appendChild(tblWrap);
}

function renderDonutChart(container, segments, centerTop, centerSub) {
  const total = segments.reduce((s, x) => s + (Number(x.value) || 0), 0);
  const size = 156;
  const r = 56;
  const cx = size / 2;
  const cy = size / 2;
  const circ = 2 * Math.PI * r;
  let offset = 0;

  const arcs = total > 0 ? segments.map((seg, i) => {
    const frac = (Number(seg.value) || 0) / total;
    const len = frac * circ;
    const dash = `${len.toFixed(2)} ${(circ - len).toFixed(2)}`;
    const html = `
      <circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="${seg.color}" stroke-width="18"
        stroke-dasharray="${dash}" stroke-dashoffset="${(-offset).toFixed(2)}"
        transform="rotate(-90 ${cx} ${cy})" data-idx="${i}" class="donut-seg" style="cursor:pointer" />
    `;
    offset += len;
    return html;
  }).join("") : `<circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="rgba(148,163,184,0.15)" stroke-width="18" />`;

  container.innerHTML = `
    <svg viewBox="0 0 ${size} ${size}" width="${size}" height="${size}" style="display:block;margin:0 auto">
      ${arcs}
      <text x="${cx}" y="${cy - 3}" text-anchor="middle" fill="#e8edf7" font-size="16" font-weight="700" font-family="var(--font-mono)">${esc(centerTop)}</text>
      <text x="${cx}" y="${cy + 14}" text-anchor="middle" fill="#8b98b0" font-size="10.5">${esc(centerSub)}</text>
    </svg>
  `;

  container.querySelectorAll(".donut-seg").forEach((node) => {
    const seg = segments[Number(node.dataset.idx)];
    const pct = total > 0 ? ((seg.value / total) * 100).toFixed(1) : "0.0";
    node.addEventListener("mouseenter", (e) => {
      showTooltip(e, `
        <div class="tt-title">${esc(seg.label)}</div>
        <div class="tt-row"><span class="tt-muted">Tokens</span><span>${fmtExact(seg.value)}</span></div>
        <div class="tt-row"><span class="tt-muted">Share</span><span>${pct}%</span></div>
      `);
    });
    node.addEventListener("mousemove", moveTooltip);
    node.addEventListener("mouseleave", hideTooltip);
  });
}

function renderComparisonBanner(data) {
  const cmp = data.comparison || null;
  const inProgress = Boolean(data.in_progress || cmp?.in_progress);
  const lengthMismatch = Boolean(data.length_mismatch || cmp?.length_mismatch);
  const warnings = [];
  if (inProgress) warnings.push(T("Current period is still in progress; totals may be partial."));
  if (lengthMismatch) warnings.push("Comparison windows have unequal lengths; interpret deltas with caution.");

  const warnHtml = warnings.length
    ? `<div class="banner banner-amber" role="status"><strong>Window Notice:</strong> ${warnings.map(esc).join(" ")}</div>`
    : "";

  const cmpHtml = cmp && cmp.previous
    ? `<div class="card cmp-card">
        <div class="card-header">
          <div>
            <h2 class="card-title">Side-by-Side Period Comparison</h2>
            <div class="card-sub">${esc(cmp.current_label || "Current")} vs ${esc(cmp.previous_label || "Previous")}</div>
          </div>
          ${cmp.length_mismatch ? `<span class="badge badge-amber">Unequal Window</span>` : `<span class="badge badge-cyan">Matched Window</span>`}
        </div>
        <div class="cmp-grid">
          <div class="cmp-col">
            <div class="cmp-label">Current Tokens</div>
            <div class="cmp-val">${fmtTokens(cmp.current?.total_tokens ?? data.totals?.total_tokens)}</div>
          </div>
          <div class="cmp-col">
            <div class="cmp-label">Previous Tokens</div>
            <div class="cmp-val">${fmtTokens(cmp.previous?.total_tokens)}</div>
          </div>
          <div class="cmp-col">
            <div class="cmp-label">Current Est. Cost</div>
            <div class="cmp-val">${fmtMoney(cmp.current?.est_api_usd ?? data.totals?.est_api_usd)}</div>
          </div>
          <div class="cmp-col">
            <div class="cmp-label">Previous Est. Cost</div>
            <div class="cmp-val">${fmtMoney(cmp.previous?.est_api_usd)}</div>
          </div>
        </div>
      </div>`
    : "";

  return warnHtml + cmpHtml;
}

// ── VIEW 1: OVERVIEW ────────────────────────────────────────────────────────
function renderOverview(data) {
  const t = data.totals || {};
  const d = data.deltas || {};
  const w = data.summary_windows || {};
  const quotas = data.quotas || [];
  const alerts = data.alerts || [];

  const totalTok = Number(t.total_tokens) || 0;
  const distSegs = [
    { label: "Cache Read", value: t.cache_read_tokens || 0, color: "#10b981" },
    { label: "Input", value: t.input_tokens || 0, color: "#06b6d4" },
    { label: "Output", value: t.output_tokens || 0, color: "#f59e0b" },
    { label: "Cache Create", value: t.cache_creation_tokens || 0, color: "#a855f7" },
  ];

  const activeQuotas = quotas.filter((q) => q.active || (q.percent || 0) > 0);
  const shownQuotas = (activeQuotas.length ? activeQuotas : quotas).slice(0, 12);
  const attr = data.attribution_breakdown || [];
  const quality = data.data_quality || {};

  el.contentRoot.innerHTML = `
    <section class="card">
      <div class="card-header"><div><h2 class="card-title">${T("Data coverage and confidence")}</h2>
      <div class="card-sub">${T("Token provenance may mix reported and estimated history; cost uses estimated API-equivalent rates.")}</div></div></div>
      <div class="kv-row"><span class="kv-label">${T("Tokens without model detail")}</span><span class="mono">${fmtTokens(quality.unsplit_tokens)} · ${quality.unsplit_share_pct == null ? "—" : fmtPct(quality.unsplit_share_pct)}</span></div>
      <div class="kv-row"><span class="kv-label">${T("Latest token sample (all providers)")}</span><span class="mono">${quality.last_sample_ts ? fmtDateTime(quality.last_sample_ts) : "—"}</span></div>
      <div class="kv-row"><span class="kv-label">${T("Timed samples / daily totals")}</span><span class="mono">${fmtTokens(quality.sample_tokens)} / ${fmtTokens(quality.total_tokens)}</span></div>
      <div class="card-sub">${T("Samples may cover only part of a period; when they exceed daily totals, the sources disagree.")}</div>
    </section>
    <section class="card">
      <div class="card-header">
        <div>
          <h2 class="card-title">Agent Attribution Breakdown</h2>
          <div class="card-sub">Usage attributed only when confirmed session IDs exist</div>
        </div>
      </div>
      <div class="grid grid-3">
        ${attr.map((a) => `
          <div class="kpi-card" style="padding:12px">
            <div class="kpi-label"><span>${esc(a.label || a.role)}</span>${provenanceBadge(a.provenance || (a.role === "unattributed" ? "sem atribuição" : "medido"))}</div>
            <div class="kpi-value" style="font-size:20px">${a.tokens != null ? fmtTokens(a.tokens) : `${fmtExact(a.steps || 0)} steps`}</div>
            <div class="kpi-meta">${fmtExact(a.sessions || 0)} session(s)${a.tokens == null ? " · Tokens: Unavailable" : ""}</div>
          </div>
        `).join("")}
      </div>
    </section>
    ${renderComparisonBanner(data)}
    <section class="card"><div class="card-header"><div><h2 class="card-title">${T("Manually recorded task outcomes")}</h2>
      <div class="card-sub">${T("Optional observations supplied by you; not linked automatically to usage or accounts. Cost is an API-equivalent estimate.")}</div></div></div>
      ${(data.manual_task_summary || []).map((item) => `<div class="kv-row"><span>${esc(item.provider)} · ${esc(item.model)} · ${esc(item.category)}</span><span class="mono">${item.successes}/${item.tasks} ${T("successful")} · ${fmtTokens(item.tokens)} · ${fmtMoney(item.est_api_usd)} · ${T("per task")}: ${fmtMoney(item.est_api_usd / item.tasks, 4)}${item.successes ? ` · ${T("per success")}: ${fmtMoney(item.est_api_usd / item.successes, 4)}` : ""}</span></div>`).join("") || `<div class="empty-state">${T("No matching manual observations")}</div>`}
    </section>
    <section class="card">
      <div class="card-header"><div><h2 class="card-title">${T("Accounts and providers")}</h2>
      <div class="card-sub">${T("Selected period; previous period shown only when comparison is enabled and windows match. Costs are API-equivalent estimates.")}</div></div></div>
      ${(data.account_comparison || []).slice(0, 20).map((item) => `
        <div class="kv-row"><span>${esc(item.provider)} · ${acctHtml(item.account)}</span>
          <span class="mono">${fmtTokens(item.current.tokens)} · ${fmtMoney(item.current.est_api_usd)}${item.previous ? ` <span class="tt-muted">(${T("previous")}: ${fmtTokens(item.previous.tokens)} · ${fmtMoney(item.previous.est_api_usd)})</span>` : ""}</span></div>
      `).join("") || `<div class="empty-state">${T("No data for this period")}</div>`}
    </section>
    <!-- Window Comparison Strip -->
    <section class="window-strip">
      ${["day", "week", "month", "all"].map((win) => {
        const wd = w[win] || {};
        const labels = { day: "Today", week: "Last 7 Days", month: "This Month", all: "All Time" };
        return `
          <div class="window-tile ${state.period === win ? "active" : ""}" data-win="${win}">
            <span class="window-tile-label">${labels[win]}</span>
            <span class="window-tile-val">${fmtTokens(wd.total_tokens)}</span>
            <span class="window-tile-sub">${fmtMoney(wd.est_api_usd)} · ${fmtPct(wd.cache_hit_pct, 0)} cache</span>
          </div>
        `;
      }).join("")}
    </section>

    <!-- Primary KPIs -->
    <section class="grid grid-4">
      <div class="card kpi-card" style="--accent: var(--cyan)">
        <div class="kpi-label"><span>Total Tokens</span>${data.provenance?.tokens ? provenanceBadge(data.provenance.tokens) : `<span class="badge badge-cyan">${esc(state.period.toUpperCase())}</span>`}</div>
        <div class="kpi-value">${fmtTokens(totalTok)}</div>
        <div class="kpi-meta">${fmtDelta(d.tokens_delta_pct, d.base_partial)} <span class="mono">${fmtExact(totalTok)}</span></div>
      </div>

      <div class="card kpi-card" style="--accent: var(--emerald)">
        <div class="kpi-label"><span>Est. API-Equiv Cost</span>${provenanceBadge(data.provenance?.cost || "estimado")}</div>
        <div class="kpi-value">${fmtMoney(t.est_api_usd)}</div>
        <div class="kpi-meta">${fmtDelta(d.cost_delta_pct, d.base_partial)} <span class="mono">${data.delta_base_label ? esc(data.delta_base_label) : "API pricing equiv."}</span></div>
      </div>

      <div class="card kpi-card" style="--accent: var(--violet)">
        <div class="kpi-label"><span>Prompt Cache Hit</span><span class="badge badge-emerald">${fmtTokens(t.cache_read_tokens)} read</span></div>
        <div class="kpi-value">${fmtPct(t.cache_hit_pct)}</div>
        <div class="kpi-meta"><span>Input: ${fmtTokens(t.input_tokens)}</span> · <span>Output: ${fmtTokens(t.output_tokens)}</span> · <span title="Denominator">${esc(t.cache_denominator_label || "read/(in+read)")}</span></div>
      </div>

      <div class="card kpi-card" style="--accent: var(--amber)">
        <div class="kpi-label"><span>Top Model & Provider</span><span class="badge badge-amber">${esc(t.top_provider || "—")}${t.top_model_share_pct != null ? ` · ${fmtPct(t.top_model_share_pct)}` : ""}</span></div>
        <div class="kpi-value" style="font-size:17px;line-height:1.35;word-break:break-word">${esc(t.top_model || "—")}</div>
        <div class="kpi-meta"><span>${data.last_collection_ts ? `Last sync: ${fmtDateTime(data.last_collection_ts)}` : "Primary consumer in period"}</span></div>
      </div>
    </section>

    <!-- Trend + Token Distribution -->
    <section class="grid grid-2-1">
      <div class="card">
        <div class="card-header">
          <div>
            <h2 class="card-title">Recent Token Trend</h2>
            <div class="card-sub">Daily token volume over the recent 14-day window</div>
          </div>
          <span class="badge prov-Reported">Reported</span>
        </div>
        <div class="chart-wrap" id="ovTrendChart"></div>
      </div>

      <div class="card">
        <div class="card-header">
          <div>
            <h2 class="card-title">Token Distribution</h2>
            <div class="card-sub">Input, output, and cache breakdown</div>
          </div>
        </div>
        <div class="donut-layout">
          <div id="ovDonut"></div>
          <div class="breakdown-list">
            ${distSegs.map((s) => {
              const pct = totalTok > 0 ? (s.value / totalTok) * 100 : 0;
              return `
                <div class="breakdown-row">
                  <div class="breakdown-head">
                    <span><span class="legend-swatch" style="display:inline-block;background:${s.color};margin-right:6px"></span>${esc(s.label)}</span>
                    <span class="mono">${fmtTokens(s.value)} (${pct.toFixed(1)}%)</span>
                  </div>
                  <div class="progress-track"><div class="progress-fill" style="width:${Math.min(100, pct)}%;background:${s.color}"></div></div>
                </div>
              `;
            }).join("")}
          </div>
        </div>
      </div>
    </section>

    <!-- Alerts + Quotas -->
    <section class="grid grid-1-2">
      <div class="card">
        <div class="card-header">
          <div>
            <h2 class="card-title">Quota & Usage Alerts</h2>
            <div class="card-sub">${alerts.length} active signal(s)</div>
          </div>
        </div>
        ${alerts.length ? `
          <div class="alerts-stack">
            ${alerts.map((a) => `
              <div class="alert-item alert-${esc(a.severity || "info")}">
                <div>${severityBadge(a.severity)}</div>
                <div>
                  <div style="font-weight:600">${esc(a.title)}</div>
                  <div style="color:var(--text-muted);font-size:12px">${esc(maskEmailsInText(a.message))}</div>
                </div>
              </div>
            `).join("")}
          </div>
        ` : `<div class="empty-state">All quotas and daily thresholds look healthy.</div>`}
      </div>

      <div class="card">
        <div class="card-header">
          <div>
            <h2 class="card-title">Live Subscription Quotas</h2>
            <div class="card-sub">Click any quota card for burn-rate details</div>
          </div>
          <span class="badge badge-muted">${quotas.length} tracked</span>
        </div>
        ${shownQuotas.length ? `
          <div class="quota-grid" id="ovQuotaGrid">
            ${shownQuotas.map((q, idx) => {
              const pctUsed = Math.min(100, Math.max(0, (Number(q.percent) || 0) * 100));
              const barColor = pctUsed >= 85 ? "var(--rose)" : pctUsed >= 60 ? "var(--amber)" : "var(--emerald)";
              const hasAlert = Boolean(q.alert || pctUsed >= 80);
              const etaTxt = q.eta_label || (q.eta_min_ts && q.eta_max_ts ? `${fmtDateTime(q.eta_min_ts)} – ${fmtDateTime(q.eta_max_ts)}` : "");
              return `
                <div class="quota-card ${hasAlert ? "quota-card-alert" : ""}" data-qidx="${idx}">
                  <div class="quota-top">
                    <span class="quota-name">${esc(q.name || q.provider)} · ${esc(q.label)}</span>
                    ${hasAlert ? `<span class="badge badge-rose">ALERT</span>` : q.active ? `<span class="badge badge-emerald">ACTIVE</span>` : `<span class="badge badge-muted">${esc(q.tier || "Idle")}</span>`}
                  </div>
                  <div class="quota-acct">${acctHtml(q.account)}</div>
                  <div class="progress-track"><div class="progress-fill" style="width:${pctUsed.toFixed(1)}%;background:${barColor}"></div></div>
                  <div class="quota-meta">
                    <span>${pctUsed.toFixed(1)}% used</span>
                    <span>${q.resets_in && q.resets_in !== "unknown" ? `resets ${esc(q.resets_in)}` : "reset n/a"}${q.snapshot_age_label ? ` · ${esc(q.snapshot_age_label)}` : ""}</span>
                  </div>
                  ${etaTxt ? `<div class="quota-eta">ETA: ${esc(etaTxt)}</div>` : ""}
                </div>
              `;
            }).join("")}
          </div>
        ` : `<div class="empty-state">No quota snapshots available.</div>`}
      </div>
    </section>
  `;

  // Bind window strip clicks
  el.contentRoot.querySelectorAll(".window-tile").forEach((tile) => {
    tile.addEventListener("click", () => setPeriod(tile.dataset.win));
  });

  renderAreaBarChart(document.getElementById("ovTrendChart"), data.recent_trend || [], {
    valueKey: "tokens",
    labelKey: "label",
    color: "#06b6d4",
  });
  renderDonutChart(document.getElementById("ovDonut"), distSegs, fmtPct(t.cache_hit_pct, 0), "Cache Hit");

  // Bind quota drill-down
  el.contentRoot.querySelectorAll(".quota-card").forEach((card) => {
    card.addEventListener("click", () => {
      const q = shownQuotas[Number(card.dataset.qidx)];
      if (!q) return;
      const pctUsed = (Number(q.percent) || 0) * 100;
      openDrawer("Quota Telemetry", `${q.name || q.provider} — ${q.label}`, `
        <div class="card">
          <div class="kv-row"><span class="kv-label">Account</span><span class="mono">${acctHtml(q.account)}</span></div>
          <div class="kv-row"><span class="kv-label">Plan Tier</span><span>${esc(q.tier || "—")}</span></div>
          <div class="kv-row"><span class="kv-label">Status</span><span>${q.active ? '<span class="badge badge-emerald">ACTIVE</span>' : '<span class="badge badge-muted">Inactive</span>'}</span></div>
          <div class="kv-row"><span class="kv-label">Used</span><span class="mono">${pctUsed.toFixed(2)}%</span></div>
          <div class="kv-row"><span class="kv-label">Remaining</span><span class="mono">${(100 - pctUsed).toFixed(2)}%</span></div>
          <div class="kv-row"><span class="kv-label">Resets In</span><span class="mono">${esc(q.resets_in || "—")}</span></div>
          <div class="kv-row"><span class="kv-label">Exhaustion ETA</span><span class="mono">${esc(q.eta_label || (q.eta_min_ts ? `${fmtDateTime(q.eta_min_ts)} – ${fmtDateTime(q.eta_max_ts)}` : "—"))}</span></div>
          <div class="kv-row"><span class="kv-label">Samples / Snapshots</span><span class="mono">${q.sample_count ?? "—"} / ${q.snapshot_count ?? "—"}</span></div>
          <div class="kv-row"><span class="kv-label">Burn Rate (Tokens / 1%)</span><span class="mono">${q.tokens_per_1pct ? fmtTokens(q.tokens_per_1pct) : "—"}</span></div>
          <div class="kv-row"><span class="kv-label">Est. Remaining Tokens</span><span class="mono">${q.est_remaining_tokens ? fmtTokens(q.est_remaining_tokens) : "—"}</span></div>
          <div class="kv-row"><span class="kv-label">Avg Cost / 1M Tokens</span><span class="mono">${q.avg_cost_per_m ? fmtMoney(q.avg_cost_per_m, 3) : "—"}</span></div>
        </div>
      `);
    });
  });
}

// ── VIEW 2: MODEL ANALYTICS ─────────────────────────────────────────────────
function openModelDrawer(m) {
  const iqPerDollar = m.intelligence_index != null && m.cost_per_m > 0
    ? (m.intelligence_index / m.cost_per_m).toFixed(1) + " IQ / $1"
    : "—";
  openDrawer("Model Telemetry", m.model, `
    <div style="display:flex;gap:8px;flex-wrap:wrap">
      <span class="badge badge-cyan">${esc(m.provider)}</span>
      ${tierBadge(m.efficiency_tier, m.efficiency_label)}
      <span class="badge badge-muted">Rank #${m.efficiency_rank ?? "—"}</span>
      ${intelBadge(m.intelligence_index, m.coding_index)}
      ${errorRateBadge(m.error_rate_pct, m.error_count)}
      ${m.recommended_for ? `<span class="badge badge-violet">${esc(m.recommended_for)}</span>` : ""}
    </div>
    <div class="card">
      <div class="kv-row"><span class="kv-label">Total Tokens</span><span class="mono">${fmtExact(m.total_tokens)} (${fmtPct(m.share_pct)})</span></div>
      <div class="kv-row"><span class="kv-label">Input Tokens</span><span class="mono">${fmtExact(m.input_tokens)}</span></div>
      <div class="kv-row"><span class="kv-label">Output Tokens</span><span class="mono">${fmtExact(m.output_tokens)}</span></div>
      <div class="kv-row"><span class="kv-label">Cache Read Tokens</span><span class="mono">${fmtExact(m.cache_read_tokens)}</span></div>
      <div class="kv-row"><span class="kv-label">Cache Hit Rate</span><span class="mono">${fmtPct(m.cache_hit_pct)}</span></div>
    </div>
    <div class="card">
      <div class="kv-row"><span class="kv-label">Est. API Cost</span><span class="mono">${fmtMoney(m.est_api_usd)}</span></div>
      <div class="kv-row"><span class="kv-label">Cost / 1M Tokens</span><span class="mono">${fmtMoney(m.cost_per_m, 3)}</span></div>
      <div class="kv-row"><span class="kv-label">${T("Simulated cost / 200k tokens")}</span><span class="mono">${fmtMoney(m.cost_per_task_usd, 4)}</span></div>
      <div class="kv-row"><span class="kv-label">Value Score (35% P · 25% Cota · 40% Qual)</span><span class="mono">${m.efficiency_score ?? "—"} / 100${m.score_components ? ` (P:${m.score_components.price} C:${m.score_components.quota} Q:${m.score_components.quality})` : ""}</span></div>
      <div class="kv-row"><span class="kv-label">Quota Burn / 1M Tokens</span><span class="mono">${m.quota_pct_per_m != null ? m.quota_pct_per_m.toFixed(4) + "%" : "—"}</span></div>
      <div class="kv-row"><span class="kv-label">Tokens / 1% Quota</span><span class="mono">${m.tokens_per_1pct ? fmtTokens(m.tokens_per_1pct) : "—"}</span></div>
      <div class="kv-row"><span class="kv-label">Quota Bucket</span><span>${esc(m.quota_label || "—")}</span></div>
    </div>
    <div class="card">
      <div class="card-header">
        <h3 class="card-title">Quality & Reliability (Benchmarks & Errors)</h3>
      </div>
      <div class="kv-row"><span class="kv-label">Intelligence Index</span><span class="mono">${m.intelligence_index != null ? `${m.intelligence_index} / 100` : "—"}</span></div>
      <div class="kv-row"><span class="kv-label">Coding Index</span><span class="mono">${m.coding_index != null ? `${m.coding_index} / 100` : "—"}</span></div>
      <div class="kv-row"><span class="kv-label">Quality-per-Dollar</span><span class="mono">${iqPerDollar}</span></div>
      <div class="kv-row"><span class="kv-label">Benchmark Provenance</span><span class="mono" style="font-size:11px">${esc(m.benchmark_source || "Unavailable (aggregate / unindexed)")}</span></div>
      <div class="kv-row"><span class="kv-label">Step Error Count</span><span class="mono">${m.error_count != null ? fmtExact(m.error_count) : "—"}</span></div>
      <div class="kv-row"><span class="kv-label">Step Error Rate</span><span class="mono">${m.error_rate_pct != null ? fmtPct(m.error_rate_pct, 2) : "—"}</span></div>
      <div class="kv-row"><span class="kv-label">Error Provenance</span><span class="mono" style="font-size:11px">${esc(m.error_provenance || "Unavailable")}</span></div>
    </div>
  `);
}

function renderScatterChart(container, models) {
  const yMode = state.matrixYMode || "efficiency";
  const xScale = state.matrixScale || "log";
  const xMode = state.matrixXMode || "cost";
  const provSel = state.matrixProv || "all";
  const getX = (m) => (xMode === "quota" ? (m.quota_pct_per_m == null ? null : Number(m.quota_pct_per_m)) : Number(m.cost_per_m));
  const fmtX = (v) => (xMode === "quota" ? `${v >= 10 ? v.toFixed(0) : v.toFixed(2)}%` : fmtMoney(v, 2));

  let plotted = models.filter((m) => (provSel === "all" || m.provider === provSel) && getX(m) != null && Number(m.total_tokens) >= 100000);
  if (yMode === "intelligence") plotted = plotted.filter((m) => m.intelligence_index != null);
  else if (yMode === "error_rate") plotted = plotted.filter((m) => m.error_rate_pct != null);
  if (!plotted.length) {
    container.innerHTML = `<div class="empty-state">Sem modelos com dados para esta combinação de eixos/filtro.</div>`;
    return;
  }

  const W = 620;
  const H = 288;
  const pad = { top: 22, right: 34, bottom: 40, left: 56 };
  const plotW = W - pad.left - pad.right;
  const plotH = H - pad.top - pad.bottom;

  const xs = plotted.map(getX);
  const positive = xs.filter((c) => c > 0);
  const minPos = positive.length ? Math.min(...positive) : 0.04;
  const maxRaw = Math.max(minPos * 1.5, ...xs);
  const minFloor = Math.max(0.0015, minPos * 0.78);
  const maxCeil = xScale === "log" ? maxRaw * 1.18 : Math.max(0.2, maxRaw) * 1.12;
  const logMin = Math.log10(minFloor);
  const logMax = Math.log10(Math.max(minFloor * 2, maxCeil));
  const xToPx = (v) => {
    const c = Math.max(0, Number(v) || 0);
    if (xScale === "log") {
      const norm = (Math.log10(Math.max(minFloor, c)) - logMin) / Math.max(1e-6, logMax - logMin);
      return pad.left + Math.min(1, Math.max(0, norm)) * plotW;
    }
    return pad.left + Math.min(1, c / maxCeil) * plotW;
  };
  const tToX = (t) => (xScale === "log" ? Math.pow(10, logMin + t * (logMax - logMin)) : maxCeil * t);

  let yMin = 0, yMax = 100, yTickVals = [0, 25, 50, 75, 100];
  let yAxisLabel = "Value Score (preço + cota + qualidade)";
  let getYVal = (m) => Math.min(100, Math.max(0, Number(m.efficiency_score) || 0));
  let fmtYTick = (v) => String(v);
  let yHigherBetter = true;
  if (yMode === "intelligence") {
    getYVal = (m) => Number(m.intelligence_index) || 0;
    yMin = Math.min(...plotted.map(getYVal)) >= 50 ? 50 : 0;
    yTickVals = yMin === 50 ? [50, 62, 75, 88, 100] : [0, 25, 50, 75, 100];
    yAxisLabel = "Intelligence Index (AA)";
  } else if (yMode === "error_rate") {
    getYVal = (m) => Math.max(0, Number(m.error_rate_pct) || 0);
    const maxErr = Math.max(4, Math.ceil(Math.max(0, ...plotted.map(getYVal)) * 1.15));
    yMax = maxErr;
    yTickVals = [0, 0.25, 0.5, 0.75, 1].map((t) => Number((maxErr * t).toFixed(1)));
    yAxisLabel = "Step Error Rate (%)";
    fmtYTick = (v) => `${v}%`;
    yHigherBetter = false;
  }
  const yToPx = (val) => pad.top + plotH * (1 - Math.min(1, Math.max(0, (val - yMin) / Math.max(1e-6, yMax - yMin))));

  const maxTok = Math.max(1, ...plotted.map((m) => Number(m.total_tokens) || 0));
  const tierColor = (tier) => (tier === "high" ? "#10b981" : tier === "medium" ? "#f59e0b" : "#f43f5e");

  // Pareto frontier: nobody is cheaper AND better
  const dominated = plotted.map((m, i) => plotted.some((o, j) => {
    if (i === j) return false;
    const ox = getX(o), mx = getX(m), oy = getYVal(o), my = getYVal(m);
    const betterY = yHigherBetter ? oy >= my : oy <= my;
    const strict = ox < mx || (yHigherBetter ? oy > my : oy < my);
    return ox <= mx && betterY && strict;
  }));
  const frontier = plotted.map((m, i) => ({ m, i })).filter((o) => !dominated[o.i]).sort((a, b) => getX(a.m) - getX(b.m));
  const frontierPath = frontier.length > 1
    ? `<polyline points="${frontier.map((o) => `${xToPx(getX(o.m)).toFixed(1)},${yToPx(getYVal(o.m)).toFixed(1)}`).join(" ")}" fill="none" stroke="#38bdf8" stroke-width="1.4" stroke-dasharray="5,4" opacity="0.7" pointer-events="none" />`
    : "";

  const yTicks = yTickVals.map((v) => {
    const y = yToPx(v);
    return `<line x1="${pad.left}" y1="${y}" x2="${W - pad.right}" y2="${y}" stroke="rgba(148,163,184,0.1)" stroke-dasharray="3,3" />
      <text x="${pad.left - 8}" y="${y + 4}" text-anchor="end" fill="#64748b" font-size="10.5" font-family="var(--font-mono)">${esc(fmtYTick(v))}</text>`;
  }).join("");
  const xTicks = [0, 0.25, 0.5, 0.75, 1].map((t) => {
    const x = pad.left + plotW * t;
    return `<line x1="${x}" y1="${pad.top}" x2="${x}" y2="${pad.top + plotH}" stroke="rgba(148,163,184,0.08)" stroke-dasharray="3,3" />
      <text x="${x}" y="${H - 18}" text-anchor="middle" fill="#64748b" font-size="10.5" font-family="var(--font-mono)">${esc(fmtX(tToX(t)))}</text>`;
  }).join("");

  // Draw big bubbles first so small ones stay clickable on top
  const order = plotted.map((m, i) => i).sort((a, b) => (Number(plotted[b].total_tokens) || 0) - (Number(plotted[a].total_tokens) || 0));
  const radius = (m) => 4.5 + Math.sqrt((Number(m.total_tokens) || 0) / maxTok) * 13;
  const boxes = [];
  const labelFor = new Map();
  for (const i of order) {
    if (labelFor.size >= 14) break;
    const m = plotted[i];
    if (m.model.includes("unsplit")) continue;
    const cx = xToPx(getX(m)), cy = yToPx(getYVal(m)), r = radius(m);
    const text = m.model.replace(/^gemini-/, "g-").replace(/^claude-/, "c-").replace(/^openrouter/, "or").slice(0, 20);
    const w = text.length * 5.6;
    const anchorEnd = cx + r + 4 + w > W - 4;
    const x0 = anchorEnd ? cx - r - 4 - w : cx + r + 4;
    const box = { x0, x1: x0 + w, y0: cy - 6, y1: cy + 6 };
    if (boxes.some((b) => box.x0 < b.x1 && box.x1 > b.x0 && box.y0 < b.y1 && box.y1 > b.y0)) continue;
    boxes.push(box);
    labelFor.set(i, { text, x: anchorEnd ? cx - r - 4 : cx + r + 4, y: cy + 3, anchor: anchorEnd ? "end" : "start" });
  }
  const dots = order.map((i) => {
    const m = plotted[i];
    const cx = xToPx(getX(m)), cy = yToPx(getYVal(m));
    const col = tierColor(m.efficiency_tier);
    const dim = dominated[i];
    return `<circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="${radius(m).toFixed(1)}" fill="${col}" fill-opacity="${dim ? 0.3 : 0.7}" stroke="${col}" stroke-width="${dim ? 1 : 2}" class="scatter-dot" data-midx="${i}" style="cursor:pointer" />`;
  }).join("");
  const labels = [...labelFor.entries()].map(([i, l]) =>
    `<text x="${l.x.toFixed(1)}" y="${l.y.toFixed(1)}" text-anchor="${l.anchor}" fill="${dominated[i] ? "#7d8aa3" : "#e2e8f0"}" font-size="9.5" font-family="var(--font-mono)" pointer-events="none" style="text-shadow:0 1px 3px rgba(0,0,0,0.95)">${esc(l.text)}</text>`).join("");

  const scaleTag = xScale === "log" ? "log" : "linear";
  const xTitle = xMode === "quota"
    ? `Cota consumida por 1M tokens (% da janela semanal, ${scaleTag}) — menor = mais barato`
    : `Custo por 1M tokens (${state.currency}, ${scaleTag}) — menor = mais barato`;
  container.innerHTML = `
    <svg class="chart-svg" viewBox="0 0 ${W} ${H}">
      ${yTicks}${xTicks}
      <text x="${W / 2}" y="${H - 2}" text-anchor="middle" fill="#8b98b0" font-size="11">${esc(xTitle)} →</text>
      <text x="14" y="${H / 2}" text-anchor="middle" fill="#8b98b0" font-size="11" transform="rotate(-90 14 ${H / 2})">${esc(yAxisLabel)}</text>
      ${frontierPath}${dots}${labels}
    </svg>
    <div class="card-sub" style="margin-top:4px"><span style="color:#38bdf8">┄┄</span> fronteira de Pareto (ninguém é mais barato e melhor) · bolhas opacas fora da linha = dominadas</div>`;

  container.querySelectorAll(".scatter-dot").forEach((dot) => {
    const m = plotted[Number(dot.dataset.midx)];
    const base = dot.getAttribute("fill-opacity");
    dot.addEventListener("mouseenter", (e) => {
      dot.setAttribute("fill-opacity", "0.95");
      showTooltip(e, `
        <div class="tt-title">${esc(m.model)} <span class="tt-muted">· ${esc(m.provider)}</span></div>
        <div class="tt-row"><span class="tt-muted">Value score</span><span>${m.efficiency_score}/100 (${esc(m.efficiency_label)}${m.score_confidence === "low" ? ", baixa confiança" : ""})</span></div>
        ${m.score_components ? `<div class="tt-row"><span class="tt-muted">Componentes (35/25/40)</span><span class="mono">P ${m.score_components.price} · Cota ${m.score_components.quota} · Qual ${m.score_components.quality}</span></div>` : ""}
        <div class="tt-row"><span class="tt-muted">Qualidade ajustada</span><span>${m.quality_adjusted != null ? m.quality_adjusted : "—"}</span></div>
        <div class="tt-row"><span class="tt-muted">Intelligence (AA)</span><span>${m.intelligence_index != null ? `IQ ${m.intelligence_index} · Code ${m.coding_index ?? "—"}` : "sem benchmark"}</span></div>
        <div class="tt-row"><span class="tt-muted">Erro/step</span><span>${m.error_rate_pct != null ? `${m.error_rate_pct.toFixed(2)}% (${m.error_count} err)` : "sem dado"}</span></div>
        <div class="tt-row"><span class="tt-muted">Custo / 1M</span><span>${fmtMoney(m.cost_per_m, 3)}</span></div>
        <div class="tt-row"><span class="tt-muted">${T("Simulated cost / 200k tokens")}</span><span>${m.cost_per_task_usd != null ? fmtMoney(m.cost_per_task_usd, 3) : "—"}</span></div>
        <div class="tt-row"><span class="tt-muted">Cota / 1M</span><span>${m.quota_pct_per_m != null ? `${m.quota_pct_per_m}%${m.tokens_per_1pct ? ` · ${fmtTokens(m.tokens_per_1pct)} tk/1%` : ""}` : "—"}${m.quota_label ? ` <span class="tt-muted">(${esc(m.quota_label)})</span>` : ""}</span></div>
        <div class="tt-row"><span class="tt-muted">Tokens</span><span>${fmtTokens(m.total_tokens)} · cache ${fmtPct(m.cache_hit_pct)}</span></div>
      `);
    });
    dot.addEventListener("mousemove", moveTooltip);
    dot.addEventListener("mouseleave", () => { dot.setAttribute("fill-opacity", base); hideTooltip(); });
    dot.addEventListener("click", () => openModelDrawer(m));
  });
}

function renderMultiLineChart(container, legendContainer, dailySeries) {
  const dates = dailySeries?.dates || [];
  const seriesObj = dailySeries?.series || {};
  const keys = Object.keys(seriesObj).slice(0, PALETTE.length);
  if (!dates.length || !keys.length) {
    container.innerHTML = `<div class="empty-state">No multi-day model series available.</div>`;
    if (legendContainer) legendContainer.innerHTML = "";
    return;
  }
  const activeKeys = keys.filter((k) => !state.hiddenSeries.has(k));
  const totals = dates.map((_, i) => activeKeys.reduce((a, k) => a + (Number(seriesObj[k]?.[i]) || 0), 0));
  const maxVal = Math.max(1, ...totals);
  const W = 720, H = 230;
  const pad = { top: 14, right: 16, bottom: 28, left: 56 };
  const plotW = W - pad.left - pad.right;
  const plotH = H - pad.top - pad.bottom;
  const xStep = dates.length > 1 ? plotW / (dates.length - 1) : plotW;
  const yOf = (v) => pad.top + plotH - (v / maxVal) * plotH;

  const yGrid = [0, 0.25, 0.5, 0.75, 1].map((t) => {
    const y = pad.top + plotH * (1 - t);
    return `<line x1="${pad.left}" y1="${y}" x2="${W - pad.right}" y2="${y}" stroke="rgba(148,163,184,0.1)" stroke-dasharray="${t === 0 ? "" : "3,3"}" />
      <text x="${pad.left - 8}" y="${y + 4}" text-anchor="end" fill="#64748b" font-size="10.5" font-family="var(--font-mono)">${esc(fmtTokens(maxVal * t))}</text>`;
  }).join("");
  const lblStep = Math.max(1, Math.ceil(dates.length / 7));
  const xLabels = dates.map((dt, i) => (i % lblStep === 0 || (i === dates.length - 1 && (dates.length - 1) % lblStep > lblStep * 0.6))
    ? `<text x="${pad.left + i * xStep}" y="${H - 8}" text-anchor="middle" fill="#64748b" font-size="10.5" font-family="var(--font-mono)">${esc(dt.slice(5))}</text>` : "").join("");

  // stacked areas (bottom → top in legend order)
  const base = dates.map(() => 0);
  const areas = activeKeys.map((k) => {
    const col = PALETTE[keys.indexOf(k) % PALETTE.length];
    const lower = base.slice();
    const upper = base.map((b, i) => b + (Number(seriesObj[k]?.[i]) || 0));
    upper.forEach((u, i) => { base[i] = u; });
    const top = upper.map((u, i) => `${(pad.left + i * xStep).toFixed(1)},${yOf(u).toFixed(1)}`);
    const bot = lower.map((l, i) => `${(pad.left + i * xStep).toFixed(1)},${yOf(l).toFixed(1)}`).reverse();
    if (dates.length === 1) {
      const u = Number(seriesObj[k]?.[0]) || 0;
      const cx = pad.left + plotW / 2;
      return `<circle cx="${cx.toFixed(1)}" cy="${yOf(u).toFixed(1)}" r="4.5" fill="${col}" />`;
    }
    return `<polygon points="${top.concat(bot).join(" ")}" fill="${col}" fill-opacity="0.55" stroke="${col}" stroke-width="1" stroke-linejoin="round" />`;
  }).join("");

  const bandW = dates.length > 1 ? plotW / dates.length : plotW;
  const hoverBands = dates.map((dt, i) => {
    const x = pad.left + i * xStep - bandW / 2;
    return `<rect x="${Math.max(pad.left, x)}" y="${pad.top}" width="${bandW}" height="${plotH}" fill="transparent" class="ml-band" data-didx="${i}" />`;
  }).join("");
  container.innerHTML = `<svg class="chart-svg" viewBox="0 0 ${W} ${H}">${yGrid}${xLabels}${areas}${hoverBands}</svg>`;

  container.querySelectorAll(".ml-band").forEach((band) => {
    const di = Number(band.dataset.didx);
    band.addEventListener("mouseenter", (e) => {
      const rows = activeKeys.filter((k) => (seriesObj[k]?.[di] || 0) > 0).sort((a, b) => (seriesObj[b][di] || 0) - (seriesObj[a][di] || 0)).map((k) => {
        const col = PALETTE[keys.indexOf(k) % PALETTE.length];
        const v = seriesObj[k]?.[di] || 0;
        return `<div class="tt-row"><span style="color:${col}">${esc(k)}</span><span>${fmtTokens(v)} · ${totals[di] ? ((100 * v) / totals[di]).toFixed(0) : 0}%</span></div>`;
      }).join("");
      showTooltip(e, `<div class="tt-title">${esc(dates[di])} · total ${fmtTokens(totals[di])}</div>${rows}`);
    });
    band.addEventListener("mousemove", moveTooltip);
    band.addEventListener("mouseleave", hideTooltip);
  });

  if (legendContainer) {
    legendContainer.innerHTML = keys.map((k, ki) => {
      const col = PALETTE[ki % PALETTE.length];
      const dim = state.hiddenSeries.has(k) ? "dimmed" : "";
      return `<span class="legend-item ${dim}" data-skey="${esc(k)}"><span class="legend-swatch" style="background:${col}"></span>${esc(k)}</span>`;
    }).join("");
    legendContainer.querySelectorAll(".legend-item").forEach((item) => {
      item.addEventListener("click", () => {
        const k = item.dataset.skey;
        if (state.hiddenSeries.has(k)) state.hiddenSeries.delete(k); else state.hiddenSeries.add(k);
        renderMultiLineChart(container, legendContainer, dailySeries);
      });
    });
  }
}

function renderModels(data) {
  const models = data.models || [];
  if (!state.compareA && models[0]) state.compareA = models[0].model;
  if (!state.compareB && models[1]) state.compareB = models[1].model;
  if (!models.some((m) => m.model === state.compareA) && models[0]) state.compareA = models[0].model;
  if (!models.some((m) => m.model === state.compareB) && models[1]) state.compareB = models[1].model;

  const cmpA = models.find((m) => m.model === state.compareA) || models[0];
  const cmpB = models.find((m) => m.model === state.compareB) || models[1] || models[0];

  const q = state.modelSearch.trim().toLowerCase();
  const filtered = models.filter((m) => !q || m.model.toLowerCase().includes(q) || (m.provider || "").toLowerCase().includes(q));
  const { key, dir } = state.modelSort;
  const sorted = [...filtered].sort((a, b) => {
    const rawA = a[key], rawB = b[key];
    if (rawA == null && rawB == null) return 0;
    if (rawA == null) return 1;
    if (rawB == null) return -1;
    if (typeof rawA === "string" || typeof rawB === "string") {
      return dir === "asc" ? String(rawA).localeCompare(String(rawB)) : String(rawB).localeCompare(String(rawA));
    }
    return dir === "asc" ? rawA - rawB : rawB - rawA;
  });

  const sortArrow = (k) => (state.modelSort.key === k ? (state.modelSort.dir === "asc" ? " ↑" : " ↓") : "");
  const matrixTitles = {
    efficiency: "Cost vs. Value Matrix",
    intelligence: "Cost vs. Intelligence Matrix (Artificial Analysis)",
    error_rate: "Cost vs. Step Error Rate Matrix",
  };
  const matrixSubs = {
    efficiency: "Value = 35% price + 25% quota burn + 40% quality (AA IQ penalized by errors) · bubble = volume · top-left = best",
    intelligence: "Bubble size = token volume · top-left = highest intelligence per dollar",
    error_rate: "Bubble size = token volume · bottom-left = lowest cost & lowest error rate (transcript.jsonl)",
  };

  const hasGenericRate = Boolean(data.is_generic_rate || models.some((m) => m.is_generic_rate));
  const rateBanner = (data.rate_table_version || hasGenericRate)
    ? `<div class="banner ${hasGenericRate ? "banner-amber" : "banner-info"}">
        <span><strong>Rate Table:</strong> ${esc(data.rate_table_version || "default")} ${data.rate_table_source ? `(${esc(data.rate_table_source)})` : ""}</span>
        ${hasGenericRate ? `<span class="badge badge-amber">Generic fallback rate used for some models</span>` : ""}
      </div>`
    : "";
  const attr = data.attribution_breakdown || [];

  el.contentRoot.innerHTML = `
    <section class="card">
      <div class="card-header">
        <div>
          <h2 class="card-title">Agent Attribution Breakdown</h2>
          <div class="card-sub">Usage attributed only when confirmed session IDs exist</div>
        </div>
      </div>
      <div class="grid grid-3">
        ${attr.map((a) => `
          <div class="kpi-card" style="padding:12px">
            <div class="kpi-label"><span>${esc(a.label || a.role)}</span>${provenanceBadge(a.provenance || (a.role === "unattributed" ? "sem atribuição" : "medido"))}</div>
            <div class="kpi-value" style="font-size:20px">${a.tokens != null ? fmtTokens(a.tokens) : `${fmtExact(a.steps || 0)} steps`}</div>
            <div class="kpi-meta">${fmtExact(a.sessions || 0)} session(s)${a.tokens == null ? " · Tokens: Unavailable" : ""}</div>
          </div>
        `).join("")}
      </div>
    </section>
    ${rateBanner}
    <section class="grid grid-2">
      <div class="card">
        <div class="card-header">
          <div>
            <h2 class="card-title">${esc(matrixTitles[state.matrixYMode] || matrixTitles.efficiency)}</h2>
            <div class="card-sub">${esc(matrixSubs[state.matrixYMode] || matrixSubs.efficiency)}</div>
          </div>
          <div style="display:flex;gap:6px">
            <span class="badge badge-emerald" title="Value score ≥ 70">Good value</span>
            <span class="badge badge-amber" title="Value score 50–69">Balanced</span>
            <span class="badge badge-rose" title="Value score < 50">Poor value</span>
          </div>
        </div>
        <div class="matrix-controls">
          <div class="matrix-control-group">
            <span class="matrix-control-label">Y-Axis:</span>
            <div class="period-pills" id="matrixYPills">
              <button class="pill ${state.matrixYMode === "efficiency" ? "active" : ""}" data-ymode="efficiency">Efficiency Score</button>
              <button class="pill ${state.matrixYMode === "intelligence" ? "active" : ""}" data-ymode="intelligence">Intelligence Index</button>
              <button class="pill ${state.matrixYMode === "error_rate" ? "active" : ""}" data-ymode="error_rate">Error Rate %</button>
            </div>
          </div>
          <div class="matrix-control-group">
            <span class="matrix-control-label">X:</span>
            <div class="period-pills" id="matrixXPills">
              <button class="pill ${state.matrixXMode === "cost" ? "active" : ""}" data-xmode="cost">Custo</button>
              <button class="pill ${state.matrixXMode === "quota" ? "active" : ""}" data-xmode="quota">Cota %</button>
            </div>
          </div>
          <div class="matrix-control-group">
            <span class="matrix-control-label">Provider:</span>
            <div class="period-pills" id="matrixProvPills">
              ${["all", ...new Set(models.map((m) => m.provider))].map((pv) => `<button class="pill ${state.matrixProv === pv ? "active" : ""}" data-prov="${esc(pv)}">${pv === "all" ? "Todos" : esc(pv)}</button>`).join("")}
            </div>
          </div>
          <div class="matrix-control-group">
            <span class="matrix-control-label">X-Scale:</span>
            <div class="period-pills" id="matrixScalePills">
              <button class="pill ${state.matrixScale === "log" ? "active" : ""}" data-scale="log">Log</button>
              <button class="pill ${state.matrixScale === "linear" ? "active" : ""}" data-scale="linear">Linear</button>
            </div>
          </div>
        </div>
        <div class="chart-wrap" id="modelScatter"></div>
      </div>

      <div class="card">
        <div class="card-header">
          <div>
            <h2 class="card-title">Side-by-Side Model Comparison</h2>
            <div class="card-sub">Compare cost, intelligence index, error rate, and quota burn</div>
          </div>
        </div>
        ${models.length ? `
          <div class="compare-grid">
            <select class="filter-select" id="cmpSelectA" style="max-width:100%">
              ${models.map((m) => `<option value="${esc(m.model)}" ${m.model === state.compareA ? "selected" : ""}>${esc(m.model)} (${esc(m.provider)})</option>`).join("")}
            </select>
            <select class="filter-select" id="cmpSelectB" style="max-width:100%">
              ${models.map((m) => `<option value="${esc(m.model)}" ${m.model === state.compareB ? "selected" : ""}>${esc(m.model)} (${esc(m.provider)})</option>`).join("")}
            </select>
          </div>
          <div class="compare-grid">
            ${[cmpA, cmpB].map((m) => m ? `
              <div class="compare-box">
                <div style="display:flex;justify-content:space-between;align-items:center;gap:6px">
                  <strong style="font-size:13px;word-break:break-word">${esc(m.model)}</strong>
                  ${tierBadge(m.efficiency_tier, m.efficiency_label)}
                </div>
                <div class="kv-row"><span class="kv-label">Tokens</span><span class="mono">${fmtTokens(m.total_tokens)} (${fmtPct(m.share_pct)})</span></div>
                <div class="kv-row"><span class="kv-label">Est. Cost</span><span class="mono">${fmtMoney(m.est_api_usd)}</span></div>
                <div class="kv-row"><span class="kv-label">Cost / 1M</span><span class="mono">${fmtMoney(m.cost_per_m, 3)}</span></div>
                <div class="kv-row"><span class="kv-label">${T("Simulated cost / 200k tokens")}</span><span class="mono">${fmtMoney(m.cost_per_task_usd, 4)}</span></div>
                <div class="kv-row"><span class="kv-label">Intelligence (AA)</span><span class="mono">${m.intelligence_index != null ? `IQ ${m.intelligence_index} · Code ${m.coding_index ?? "—"}` : "—"}</span></div>
                <div class="kv-row"><span class="kv-label">Quality / $1</span><span class="mono">${m.intelligence_index != null && m.cost_per_m > 0 ? `${(m.intelligence_index / m.cost_per_m).toFixed(1)} IQ/$` : "—"}</span></div>
                <div class="kv-row"><span class="kv-label">Step Error Rate</span><span>${errorRateBadge(m.error_rate_pct, m.error_count)}</span></div>
                <div class="kv-row"><span class="kv-label">Cache Hit</span><span class="mono">${fmtPct(m.cache_hit_pct)}</span></div>
                <div class="kv-row"><span class="kv-label">Quota % / 1M</span><span class="mono">${m.quota_pct_per_m != null ? m.quota_pct_per_m.toFixed(4) + "%" : "—"}</span></div>
                <div class="kv-row"><span class="kv-label">Efficiency Score</span><span class="mono">${m.efficiency_score}/100</span></div>
              </div>
            ` : `<div class="compare-box"><div class="empty-state">Select a model</div></div>`).join("")}
          </div>
        ` : `<div class="empty-state">No models available to compare.</div>`}
      </div>
    </section>

    <section class="card">
      <div class="card-header">
        <div>
          <h2 class="card-title">Daily Model Usage Series</h2>
          <div class="card-sub">Top models over time — click legend items to toggle</div>
        </div>
      </div>
      <div class="chart-legend" id="modelSeriesLegend"></div>
      <div class="chart-wrap" id="modelSeriesChart"></div>
    </section>

    <section class="card">
      <div class="toolbar">
        <div>
          <h2 class="card-title">Interactive Model Ranking (${sorted.length})</h2>
          <div class="card-sub">Click headers to sort · click any row for full telemetry drawer</div>
        </div>
        <input class="search-input" id="modelSearchInput" placeholder="Search model or provider..." value="${esc(state.modelSearch)}" />
      </div>
      <div class="table-wrap">
        <table class="data-table">
          <thead>
            <tr>
              <th class="sortable" data-sort="efficiency_rank">Rank${sortArrow("efficiency_rank")}</th>
              <th class="sortable" data-sort="model">Model${sortArrow("model")}</th>
              <th class="sortable" data-sort="provider">Provider${sortArrow("provider")}</th>
              <th class="sortable num" data-sort="total_tokens">Tokens${sortArrow("total_tokens")}</th>
              <th class="sortable num" data-sort="share_pct">Share${sortArrow("share_pct")}</th>
              <th class="sortable num" data-sort="est_api_usd">Est. Cost${sortArrow("est_api_usd")}</th>
              <th class="sortable num" data-sort="cost_per_m">Cost/1M${sortArrow("cost_per_m")}</th>
              <th class="sortable num" data-sort="intelligence_index">IQ / Coding${sortArrow("intelligence_index")}</th>
              <th class="sortable num" data-sort="error_rate_pct">Errors${sortArrow("error_rate_pct")}</th>
              <th class="sortable num" data-sort="cache_hit_pct">Cache%${sortArrow("cache_hit_pct")}</th>
              <th class="sortable num" data-sort="cache_savings_usd">Cache Saved${sortArrow("cache_savings_usd")}</th>
              <th class="sortable num" data-sort="tokens_per_session">Tok/Sess${sortArrow("tokens_per_session")}</th>
              <th class="sortable num" data-sort="sample_count">Consumption Samples${sortArrow("sample_count")}</th>
              <th class="sortable num" data-sort="quota_pct_per_m">Quota%/1M${sortArrow("quota_pct_per_m")}</th>
              <th class="sortable num" data-sort="efficiency_score">Efficiency${sortArrow("efficiency_score")}</th>
            </tr>
          </thead>
          <tbody>
            ${sorted.map((m, idx) => `
              <tr data-ridx="${idx}" tabindex="0" role="button">
                <td class="mono">#${m.efficiency_rank ?? "—"}</td>
                <td><strong>${esc(m.model)}</strong> ${m.is_generic_rate ? `<span class="badge badge-amber" title="Generic fallback rate">Generic</span>` : ""}<div style="font-size:11px;color:var(--text-muted)">${esc(m.recommended_for || "")}</div></td>
                <td><span class="badge badge-muted">${esc(m.provider)}</span></td>
                <td class="num">${fmtTokens(m.total_tokens)}</td>
                <td class="num">${fmtPct(m.share_pct)}</td>
                <td class="num">${fmtMoney(m.est_api_usd)}</td>
                <td class="num">${fmtMoney(m.cost_per_m, 3)}</td>
                <td class="num">${intelBadge(m.intelligence_index, m.coding_index)}</td>
                <td class="num">${errorRateBadge(m.error_rate_pct, m.error_count, m.evaluated_steps)}</td>
                <td class="num">${fmtPct(m.cache_hit_pct ?? m.cache_hit_rate)}</td>
                <td class="num">${m.cache_savings_usd != null ? fmtMoney(m.cache_savings_usd) : "—"}</td>
                <td class="num">${m.tokens_per_session != null ? fmtTokens(m.tokens_per_session) : "—"}</td>
                <td class="num">${m.sample_count != null ? fmtExact(m.sample_count) : "—"}</td>
                <td class="num">${m.quota_pct_per_m != null ? m.quota_pct_per_m.toFixed(4) + "%" : "—"}</td>
                <td class="num">${tierBadge(m.efficiency_tier, `${m.efficiency_score} · ${m.efficiency_label}`)}</td>
              </tr>
            `).join("")}
          </tbody>
        </table>
      </div>
      <div class="prov-footer">
        <span><strong>Benchmark Provenance:</strong> ${esc(data.benchmark_source || "Artificial Analysis / Reference")}</span>
        <span><strong>Error Provenance:</strong> ${esc(data.error_provenance || "transcript.jsonl (status == ERROR, attributed via preceding model step)")}</span>
      </div>
    </section>
  `;

  renderScatterChart(document.getElementById("modelScatter"), models);
  renderMultiLineChart(
    document.getElementById("modelSeriesChart"),
    document.getElementById("modelSeriesLegend"),
    data.daily_series
  );

  el.contentRoot.querySelectorAll("#matrixYPills .pill").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.matrixYMode = btn.dataset.ymode;
      renderModels(data);
    });
  });

  el.contentRoot.querySelectorAll("#matrixXPills .pill").forEach((btn) => {
    btn.addEventListener("click", () => { state.matrixXMode = btn.dataset.xmode; renderModels(data); });
  });
  el.contentRoot.querySelectorAll("#matrixProvPills .pill").forEach((btn) => {
    btn.addEventListener("click", () => { state.matrixProv = btn.dataset.prov; renderModels(data); });
  });

  el.contentRoot.querySelectorAll("#matrixScalePills .pill").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.matrixScale = btn.dataset.scale;
      renderModels(data);
    });
  });

  const selA = document.getElementById("cmpSelectA");
  const selB = document.getElementById("cmpSelectB");
  if (selA) selA.addEventListener("change", (e) => { state.compareA = e.target.value; renderModels(data); });
  if (selB) selB.addEventListener("change", (e) => { state.compareB = e.target.value; renderModels(data); });

  const search = document.getElementById("modelSearchInput");
  if (search) {
    search.addEventListener("input", (e) => {
      state.modelSearch = e.target.value;
      renderModels(data);
      const next = document.getElementById("modelSearchInput");
      if (next) { next.focus(); next.setSelectionRange(next.value.length, next.value.length); }
    });
  }

  el.contentRoot.querySelectorAll("th.sortable").forEach((th) => {
    th.addEventListener("click", () => {
      const k = th.dataset.sort;
      if (state.modelSort.key === k) state.modelSort.dir = state.modelSort.dir === "asc" ? "desc" : "asc";
      else state.modelSort = { key: k, dir: k === "model" || k === "provider" || k === "efficiency_rank" ? "asc" : "desc" };
      renderModels(data);
    });
  });

  el.contentRoot.querySelectorAll("tr[data-ridx]").forEach((tr) => {
    const open = () => openModelDrawer(sorted[Number(tr.dataset.ridx)]);
    tr.addEventListener("click", open);
    tr.addEventListener("keydown", (e) => {
      if (e.key !== "Enter" && e.key !== " ") return;
      e.preventDefault();
      open();
    });
  });
}

// ── VIEW 3: AGENT ANALYTICS ─────────────────────────────────────────────────
function openSessionDrawer(s, allSessions) {
  const tr = s.transcript;
  const children = allSessions.filter((x) => x.parent_conversation_id === s.conversation_id);
  openDrawer("Agent Session Telemetry", s.title || s.conversation_id, `
    <div style="display:flex;gap:6px;flex-wrap:wrap">
      <span class="badge badge-cyan">${esc(s.agent_name || "agent")}</span>
      <span class="badge ${s.nesting_depth > 0 ? "badge-violet" : "badge-emerald"}">${esc(s.role_type || (s.nesting_depth > 0 ? "subagent" : "root"))}</span>
      <span class="badge badge-muted">Depth ${s.nesting_depth ?? 0}</span>
      ${provenanceBadge("Reported")}
    </div>
    <div class="card">
      <div class="kv-row"><span class="kv-label">Conversation ID</span><span class="mono" style="font-size:11px">${esc(s.conversation_id)}</span></div>
      <div class="kv-row"><span class="kv-label">Parent ID</span><span class="mono" style="font-size:11px">${esc(s.parent_conversation_id || "Root (none)")}</span></div>
      <div class="kv-row"><span class="kv-label">Workspace / Project</span><span>${esc(s.project || s.workspace || "—")}</span></div>
      <div class="kv-row"><span class="kv-label">Steps</span><span class="mono">${fmtExact(s.step_count)}</span></div>
      <div class="kv-row"><span class="kv-label">Subagent Children</span><span class="mono">${s.children_count ?? children.length}</span></div>
      <div class="kv-row"><span class="kv-label">Status</span><span>${esc(s.status || "—")}</span></div>
      <div class="kv-row"><span class="kv-label">Last Active</span><span class="mono">${fmtDateTime(s.last_modified_time)}</span></div>
    </div>

    ${tr ? `
      <div class="card">
        <div class="card-header">
          <h3 class="card-title">Transcript Telemetry</h3>
          <span class="badge prov-Reported">transcript.jsonl</span>
        </div>
        <div class="kv-row"><span class="kv-label">Planner Steps ${provenanceBadge("Reported")}</span><span class="mono">${fmtExact(tr.planner_steps)}</span></div>
        <div class="kv-row"><span class="kv-label">Step Errors ${provenanceBadge("Reported")}</span><span>${errorRateBadge(tr.error_rate_pct, tr.error_count)}</span></div>
        <div class="kv-row"><span class="kv-label">Total Tokens ${provenanceBadge("Reported")}</span><span class="mono">${fmtExact(tr.total_tokens)}</span></div>
        <div class="kv-row"><span class="kv-label">Input / Output ${provenanceBadge("Reported")}</span><span class="mono">${fmtTokens(tr.input_tokens)} / ${fmtTokens(tr.output_tokens)}</span></div>
        <div class="kv-row"><span class="kv-label">Cache Read ${provenanceBadge("Reported")}</span><span class="mono">${fmtTokens(tr.cache_read_tokens)}</span></div>
        <div class="kv-row"><span class="kv-label">Peak Context ${provenanceBadge("Reported")}</span><span class="mono">${fmtExact(tr.peak_context_tokens)}</span></div>
        <div class="kv-row"><span class="kv-label">Avg Step Latency ${provenanceBadge("Calculated")}</span><span class="mono">${tr.avg_step_latency_s != null ? tr.avg_step_latency_s + "s" : "—"}</span></div>
        <div class="kv-row"><span class="kv-label">Compactions ${provenanceBadge("Calculated")}</span><span class="mono">${tr.compaction_events ?? 0}</span></div>
        <div class="kv-row"><span class="kv-label">Est. Thinking Tokens ${provenanceBadge("Estimated")}</span><span class="mono">${fmtExact(tr.est_thinking_tokens)}</span></div>
        <div class="kv-row"><span class="kv-label">Models Used</span><span class="mono" style="font-size:11px">${esc((tr.models_used || []).join(", ") || "—")}</span></div>
        <div class="kv-row"><span class="kv-label">Raw API TTFT / Quota ${provenanceBadge("Unavailable")}</span><span class="mono">Not logged</span></div>
      </div>
    ` : `
      <div class="card">
        <div class="card-sub">Per-step transcript metrics are parsed for the most recent 25 sessions. Raw API TTFT and per-session quota are ${provenanceBadge("Unavailable")}.</div>
      </div>
    `}

    ${children.length ? `
      <div class="card">
        <h3 class="card-title">Spawned Subagents (${children.length})</h3>
        ${children.map((c) => `
          <div class="kv-row">
            <span><strong>${esc(c.agent_name)}</strong> · ${esc((c.title || c.conversation_id).slice(0, 42))}</span>
            <span class="mono">${c.step_count} steps</span>
          </div>
        `).join("")}
      </div>
    ` : ""}
  `);
}

function buildHierarchyList(sessions) {
  const byId = new Map(sessions.map((s) => [s.conversation_id, s]));
  const childrenMap = new Map();
  const roots = [];

  for (const s of sessions) {
    if (s.parent_conversation_id && byId.has(s.parent_conversation_id)) {
      if (!childrenMap.has(s.parent_conversation_id)) childrenMap.set(s.parent_conversation_id, []);
      childrenMap.get(s.parent_conversation_id).push(s);
    } else {
      roots.push(s);
    }
  }

  const ordered = [];
  const visited = new Set();
  const visit = (node, visualDepth) => {
    if (!node || visited.has(node.conversation_id)) return;
    visited.add(node.conversation_id);
    ordered.push({ session: node, visualDepth });
    const kids = childrenMap.get(node.conversation_id) || [];
    for (const k of kids) visit(k, visualDepth + 1);
  };
  for (const r of roots) visit(r, 0);
  for (const s of sessions) {
    if (!visited.has(s.conversation_id)) visit(s, 0);
  }
  return ordered;
}

function renderAgents(data) {
  if (!data.available) {
    el.contentRoot.innerHTML = `<div class="card"><div class="empty-state"><code>conversation_summaries.db</code> is currently unavailable on this machine.</div></div>`;
    return;
  }
  const sum = data.summary || {};
  const agents = data.agent_breakdown || [];
  const workspaces = data.workspace_breakdown || [];
  const sessions = data.sessions || [];
  const prov = data.provenance || {};

  const q = state.agentSearch.trim().toLowerCase();
  const filtered = sessions.filter((s) =>
    !q ||
    (s.title || "").toLowerCase().includes(q) ||
    (s.agent_name || "").toLowerCase().includes(q) ||
    (s.project || "").toLowerCase().includes(q) ||
    (s.conversation_id || "").toLowerCase().includes(q)
  );
  const rows = state.agentTreeMode && !q
    ? buildHierarchyList(filtered)
    : filtered.map((s) => ({ session: s, visualDepth: s.nesting_depth || 0 }));

  const maxAgentSteps = Math.max(1, ...agents.map((a) => a.steps || 0));
  const maxWsSteps = Math.max(1, ...workspaces.map((w) => w.steps || 0));

  const mainSessions = sessions.filter((s) => !(s.nesting_depth > 0));
  const subSessions = sessions.filter((s) => s.nesting_depth > 0);
  const mainTokens = mainSessions.reduce((acc, s) => acc + (s.total_tokens || 0), 0);
  const subTokens = subSessions.reduce((acc, s) => acc + (s.total_tokens || 0), 0);
  const mainSteps = mainSessions.reduce((acc, s) => acc + (s.step_count || 0), 0);
  const subSteps = subSessions.reduce((acc, s) => acc + (s.step_count || 0), 0);
  const hasTokenAttr = mainTokens > 0 || subTokens > 0;
  const attr = data.attribution_breakdown || [
    { role: "main", label: "Main Agent", tokens: hasTokenAttr ? (sum.main_tokens ?? mainTokens) : null, steps: mainSteps, sessions: sum.root_sessions ?? mainSessions.length, provenance: "measured" },
    { role: "subagent", label: "Subagents", tokens: hasTokenAttr ? (sum.subagent_tokens ?? subTokens) : null, steps: subSteps, sessions: sum.subagent_sessions ?? subSessions.length, provenance: "measured" },
    { role: "unattributed", label: "Unattributed", tokens: hasTokenAttr ? (sum.unattributed_tokens ?? 0) : null, steps: 0, sessions: sum.unattributed_sessions ?? 0, provenance: "unattributed" },
  ];

  el.contentRoot.innerHTML = `
    <section class="card">
      <div class="card-header">
        <div>
          <h2 class="card-title">Agent Attribution Breakdown</h2>
          <div class="card-sub">Usage attributed only when confirmed session IDs exist</div>
        </div>
      </div>
      <div class="grid grid-3">
        ${attr.map((a) => `
          <div class="kpi-card" style="padding:12px">
            <div class="kpi-label"><span>${esc(a.label || a.role)}</span>${provenanceBadge(a.provenance || (a.role === "unattributed" ? "sem atribuição" : "medido"))}</div>
            <div class="kpi-value" style="font-size:20px">${a.tokens != null ? fmtTokens(a.tokens) : `${fmtExact(a.steps || 0)} steps`}</div>
            <div class="kpi-meta">${fmtExact(a.sessions || 0)} session(s)${a.tokens == null ? " · Tokens: Unavailable" : ""}</div>
          </div>
        `).join("")}
      </div>
    </section>
    <!-- KPIs -->
    <section class="grid grid-4">
      <div class="card kpi-card" style="--accent: var(--cyan)">
        <div class="kpi-label"><span>Total Sessions</span>${provenanceBadge("Reported")}</div>
        <div class="kpi-value">${fmtExact(sum.total_sessions)}</div>
        <div class="kpi-meta"><span>${fmtExact(sum.root_sessions)} root</span> · <span>${fmtExact(sum.subagent_sessions)} subagents</span></div>
      </div>
      <div class="card kpi-card" style="--accent: var(--violet)">
        <div class="kpi-label"><span>Total Agent Steps</span>${provenanceBadge("Reported")}</div>
        <div class="kpi-value">${fmtExact(sum.total_steps)}</div>
        <div class="kpi-meta"><span>Avg ${sum.total_sessions ? (sum.total_steps / sum.total_sessions).toFixed(1) : "0"} steps/session</span></div>
      </div>
      <div class="card kpi-card" style="--accent: var(--emerald)">
        <div class="kpi-label"><span>Max Nesting Depth</span>${provenanceBadge("Reported")}</div>
        <div class="kpi-value">${sum.max_nesting_depth ?? 0}</div>
        <div class="kpi-meta"><span>Multi-agent delegation depth</span></div>
      </div>
      <div class="card kpi-card" style="--accent: var(--amber)">
        <div class="kpi-label"><span>Transcript Error Rate</span>${provenanceBadge("Reported")}</div>
        <div class="kpi-value">${sum.error_rate_pct != null ? fmtPct(sum.error_rate_pct, 2) : "—"}</div>
        <div class="kpi-meta"><span>${sum.error_count != null ? `${fmtExact(sum.error_count)} failed steps` : "No transcript errors"}</span> · <span>${fmtExact(sum.active_projects)} projects</span></div>
      </div>
    </section>

    <!-- Data Provenance Transparency Matrix -->
    <section class="card">
      <div class="card-header">
        <div>
          <h2 class="card-title">Telemetry Data Provenance</h2>
          <div class="card-sub">Explicit labeling of Reported vs Calculated vs Estimated vs Unavailable metrics</div>
        </div>
      </div>
      <div class="prov-grid">
        ${Object.entries(prov).map(([k, p]) => `
          <div class="prov-item">
            <div style="display:flex;justify-content:space-between;align-items:center;gap:6px">
              <strong style="font-size:12px">${esc(k.replace(/_/g, " "))}</strong>
              ${provenanceBadge(p.status)}
            </div>
            <div style="color:var(--text-muted);font-size:11.5px">${esc(p.note)}</div>
            <div class="mono" style="color:var(--text-dim);font-size:10.5px">Source: ${esc(p.source)}</div>
          </div>
        `).join("")}
      </div>
    </section>

    <!-- Breakdowns -->
    <section class="grid grid-2">
      <div class="card">
        <div class="card-header">
          <div>
            <h2 class="card-title">Steps by Agent Role</h2>
            <div class="card-sub">Reported from conversation_summaries.db</div>
          </div>
        </div>
        <div class="hbar-list">
          ${agents.slice(0, 8).map((a, i) => `
            <div class="hbar-item">
              <div class="hbar-head">
                <span class="hbar-name">${esc(a.agent_name)}</span>
                <span class="mono">${fmtExact(a.steps)} steps · ${a.sessions} sess</span>
              </div>
              <div class="progress-track"><div class="progress-fill" style="width:${(a.steps / maxAgentSteps) * 100}%;background:${PALETTE[i % PALETTE.length]}"></div></div>
            </div>
          `).join("") || `<div class="empty-state">No agent records.</div>`}
        </div>
      </div>

      <div class="card">
        <div class="card-header">
          <div>
            <h2 class="card-title">Activity by Workspace / Project</h2>
            <div class="card-sub">Top active repositories & directories</div>
          </div>
        </div>
        <div class="hbar-list">
          ${workspaces.slice(0, 8).map((w, i) => `
            <div class="hbar-item">
              <div class="hbar-head">
                <span class="hbar-name">${esc(w.project)}</span>
                <span class="mono">${fmtExact(w.steps)} steps · ${w.sessions} sess</span>
              </div>
              <div class="progress-track"><div class="progress-fill" style="width:${(w.steps / maxWsSteps) * 100}%;background:${PALETTE[(i + 2) % PALETTE.length]}"></div></div>
            </div>
          `).join("") || `<div class="empty-state">No workspace records.</div>`}
        </div>
      </div>
    </section>

    <!-- Session Hierarchy Table -->
    <section class="card">
      <div class="toolbar">
        <div>
          <h2 class="card-title">Multi-Agent Session Hierarchy (${rows.length})</h2>
          <div class="card-sub">Click any session to inspect transcript tokens, latency, compactions & children</div>
        </div>
        <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">
          <button class="btn btn-sm ${state.agentTreeMode ? "btn-primary" : "btn-outline"}" id="toggleTreeBtn">
            ${state.agentTreeMode ? "Hierarchy View" : "Flat View"}
          </button>
          <input class="search-input" id="agentSearchInput" placeholder="Filter by title, agent, project..." value="${esc(state.agentSearch)}" />
        </div>
      </div>
      <div class="table-wrap">
        <table class="data-table">
          <thead>
            <tr>
              <th>Session / Hierarchy</th>
              <th>Agent & Role</th>
              <th>Project</th>
              <th class="num">Depth</th>
              <th class="num">Steps</th>
              <th class="num">Errors</th>
              <th class="num">Transcript Tokens</th>
              <th>Last Active</th>
            </tr>
          </thead>
          <tbody>
            ${rows.slice((state.agentPage || 0) * 25, ((state.agentPage || 0) + 1) * 25).map(({ session: s, visualDepth }, idx) => {
              const globalIdx = (state.agentPage || 0) * 25 + idx;
              const indentPx = Math.min(visualDepth, 4) * 18;
              const prefix = visualDepth > 0 ? `<span class="tree-connector">└─</span>` : "";
              const roleCls = s.nesting_depth > 0 ? "badge-violet" : (s.children_count > 0 ? "badge-cyan" : "badge-emerald");
              return `
                <tr data-sidx="${globalIdx}" tabindex="0" role="button">
                  <td class="col-session">
                    <div class="tree-indent" style="padding-left:${indentPx}px">
                      ${prefix}
                      <div>
                        <strong>${esc((s.title || s.conversation_id).slice(0, 68))}</strong>
                        ${s.children_count > 0 ? `<span class="badge badge-muted" style="margin-left:6px">+${s.children_count} sub</span>` : ""}
                      </div>
                    </div>
                  </td>
                  <td>
                    <span class="badge ${roleCls}">${esc(s.agent_name || "agent")}</span>
                    <span style="font-size:11px;color:var(--text-muted);margin-left:4px">${esc(s.role_type || "")}</span>
                  </td>
                  <td>${esc(s.project || "—")}</td>
                  <td class="num">${s.nesting_depth ?? 0}</td>
                  <td class="num">${fmtExact(s.step_count)}</td>
                  <td class="num">${errorRateBadge(s.error_rate_pct, s.error_count)}</td>
                  <td class="num">${s.transcript ? `<span class="mono">${fmtTokens(s.transcript.total_tokens)}</span>` : `<span style="color:var(--text-dim)">—</span>`}</td>
                  <td class="mono" style="font-size:11.5px;color:var(--text-muted)">${fmtDateTime(s.last_modified_time)}</td>
                </tr>
              `;
            }).join("")}
          </tbody>
        </table>
      </div>
      ${rows.length > 25 ? `
        <div class="pagination-bar" style="display:flex;justify-content:space-between;align-items:center;padding:10px 4px 2px">
          <span class="mono" style="font-size:12px;color:var(--text-muted)">Showing ${(state.agentPage || 0) * 25 + 1}–${Math.min(rows.length, ((state.agentPage || 0) + 1) * 25)} of ${rows.length}</span>
          <div style="display:flex;gap:6px">
            <button class="btn btn-outline btn-sm" id="agentPrevPage" ${(state.agentPage || 0) === 0 ? "disabled" : ""}>Prev</button>
            <button class="btn btn-outline btn-sm" id="agentNextPage" ${((state.agentPage || 0) + 1) * 25 >= rows.length ? "disabled" : ""}>Next</button>
          </div>
        </div>
      ` : ""}
    </section>
  `;

  document.getElementById("agentPrevPage")?.addEventListener("click", () => {
    state.agentPage = Math.max(0, (state.agentPage || 0) - 1);
    renderAgents(data);
  });
  document.getElementById("agentNextPage")?.addEventListener("click", () => {
    if (((state.agentPage || 0) + 1) * 25 < rows.length) {
      state.agentPage = (state.agentPage || 0) + 1;
      renderAgents(data);
    }
  });

  document.getElementById("toggleTreeBtn")?.addEventListener("click", () => {
    state.agentTreeMode = !state.agentTreeMode;
    renderAgents(data);
  });

  const search = document.getElementById("agentSearchInput");
  if (search) {
    search.addEventListener("input", (e) => {
      state.agentSearch = e.target.value;
      state.agentPage = 0;
      renderAgents(data);
      const next = document.getElementById("agentSearchInput");
      if (next) { next.focus(); next.setSelectionRange(next.value.length, next.value.length); }
    });
  }

  el.contentRoot.querySelectorAll("tbody tr").forEach((tr) => {
    const open = () => openSessionDrawer(rows[Number(tr.dataset.sidx)].session, sessions);
    tr.addEventListener("click", open);
    tr.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        open();
      }
    });
  });
}

// ── VIEW 4: COST INTELLIGENCE ───────────────────────────────────────────────
function renderCosts(data) {
  const t = data.totals || {};
  const proj = data.projections || {};
  const byProv = data.by_provider || [];
  const byMod = data.by_model || [];
  const byPeriod = data.by_period || [];
  const whatIf = data.what_if || [];

  const monthlyBase = Number(proj.projected_monthly_usd) || 0;
  // Interactive client-side simulation calibrated against API baseline
  const simShiftSavings = monthlyBase * (state.simShiftPct / 100) * 0.275;
  const simCacheSavings = monthlyBase * (state.simCacheBoostPct / 100) * 0.9;
  const simTotalSavings = Math.min(monthlyBase * 0.85, simShiftSavings + simCacheSavings);
  const simProjectedAfter = Math.max(0, monthlyBase - simTotalSavings);

  const maxModCost = Math.max(0.01, ...byMod.map((m) => Number(m.est_api_usd) || 0));

  const hasGenericRate = Boolean(data.is_generic_rate || byMod.some((m) => m.is_generic_rate));
  const rateBanner = (data.rate_table_version || hasGenericRate)
    ? `<div class="banner ${hasGenericRate ? "banner-amber" : "banner-info"}">
        <span><strong>Rate Table:</strong> ${esc(data.rate_table_version || "default")} ${data.rate_table_source ? `(${esc(data.rate_table_source)})` : ""}</span>
        ${hasGenericRate ? `<span class="badge badge-amber">Generic fallback rate used</span>` : ""}
      </div>`
    : "";

  el.contentRoot.innerHTML = `
    ${renderComparisonBanner(data)}
    ${rateBanner}
    <!-- Explicit Pricing Distinction Banner -->
    <div class="alert-item alert-info">
      <div>${provenanceBadge("Estimated")}</div>
      <div>
        <strong>${T("API-Equivalent Valuation vs. Included Subscriptions:")}</strong>
        <span style="color:var(--text-muted)">${esc(t.provenance || "API-equivalent rates are estimated from public token pricing. Subscription/quota plans (Antigravity, Claude, Codex) are covered by flat monthly plans, not per-token billing.")}</span>
      </div>
    </div>

    <!-- Cost KPIs -->
    <section class="grid grid-4">
      <div class="card kpi-card" style="--accent: var(--cyan)">
        <div class="kpi-label"><span>Total API-Equivalent</span><span class="badge prov-Estimated">Estimated</span></div>
        <div class="kpi-value">${fmtMoney(t.est_api_usd)}</div>
        <div class="kpi-meta"><span>Retail API value of consumed tokens</span></div>
      </div>
      <div class="card kpi-card" style="--accent: var(--violet)">
        <div class="kpi-label"><span>Subscription / Quota Equiv.</span><span class="badge badge-violet">Included</span></div>
        <div class="kpi-value">${fmtMoney(t.subscription_quota_equiv_usd)}</div>
        <div class="kpi-meta"><span>Covered by flat-rate quotas</span></div>
      </div>
      <div class="card kpi-card" style="--accent: var(--amber)">
        <div class="kpi-label"><span>Prepaid / Pay-as-you-go</span><span class="badge badge-amber">Direct API</span></div>
        <div class="kpi-value">${fmtMoney(t.prepaid_api_equiv_usd)}</div>
        <div class="kpi-meta"><span>${T("Estimated API-equivalent value; not actual balance consumption")}</span></div>
      </div>
      <div class="card kpi-card" style="--accent: var(--emerald)">
        <div class="kpi-label"><span>Prompt Cache Savings</span><span class="badge badge-emerald">Saved</span></div>
        <div class="kpi-value">${fmtMoney(t.cache_savings_usd)}</div>
        <div class="kpi-meta"><span>Avoided full-rate input billing</span></div>
      </div>
    </section>

    <!-- Cost Trend + Projections -->
    <section class="card"><div class="card-header"><div><h2 class="card-title">${T("Daily cache share")}</h2>
      <div class="card-sub">${T("Cache read / (input + cache read); compare with the estimated cost trend below. Days without input are omitted.")}</div></div></div>
      <div class="chart-wrap" id="costCacheChart"></div></section>
    <section class="grid grid-2-1">
      <div class="card">
        <div class="card-header">
          <div>
            <h2 class="card-title">Daily API-Equivalent Cost Trend</h2>
            <div class="card-sub">Estimated spend trajectory across the selected period</div>
          </div>
        </div>
        <div class="chart-wrap" id="costTrendChart"></div>
      </div>

      <div class="card">
        <div class="card-header">
          <div>
            <h2 class="card-title">Run-Rate Projections</h2>
            <div class="card-sub">${T("Extrapolated from {n} active day(s)", { n: proj.active_days || 0 })}</div>
          </div>
          ${provenanceBadge("Calculated")}
        </div>
        <div class="kv-row"><span class="kv-label">Daily Average</span><span class="mono" style="font-size:15px;font-weight:700">${fmtMoney(proj.daily_avg_usd)}</span></div>
        <div class="kv-row"><span class="kv-label">${T(proj.projection_basis === "last_7d" ? "Projected monthly (30d, last 7d pace)" : "Projected monthly (30d, period average)")}</span><span class="mono" style="font-size:15px;font-weight:700;color:var(--cyan)">${fmtMoney(proj.projected_monthly_usd)}</span></div>
        <div class="kv-row"><span class="kv-label">Projected Yearly (365d)</span><span class="mono" style="font-size:15px;font-weight:700;color:var(--violet)">${fmtMoney(proj.projected_yearly_usd)}</span></div>
        <div style="margin-top:6px;font-size:12px;color:var(--text-muted)">
          ${T("Estimated API-equivalent input savings from cache:")} <strong style="color:var(--emerald)">${fmtMoney(t.cache_savings_usd)}</strong>
        </div>
      </div>
    </section>

    <!-- Provider & Model Cost Breakdown -->
    <section class="grid grid-2">
      <div class="card">
        <div class="card-header">
          <div>
            <h2 class="card-title">Cost by Provider & Billing Type</h2>
            <div class="card-sub">Distinguishing included quotas from prepaid API accounts</div>
          </div>
        </div>
        <div class="hbar-list">
          ${byProv.map((p, i) => `
            <div class="hbar-item" data-pidx="${i}">
              <div class="hbar-head">
                <span class="hbar-name">
                  <strong>${esc(p.name || p.provider)}</strong>
                  <span class="badge ${p.billing_type === "subscription_quota" ? "badge-violet" : "badge-amber"}" style="margin-left:6px">
                    ${p.billing_type === "subscription_quota" ? "Quota Plan" : "Prepaid API"}
                  </span>
                </span>
                <span class="mono">${fmtMoney(p.est_api_usd)} (${fmtPct(p.share_pct)})</span>
              </div>
              <div class="progress-track"><div class="progress-fill" style="width:${Math.min(100, p.share_pct || 0)}%;background:${PALETTE[i % PALETTE.length]}"></div></div>
              <div style="display:flex;justify-content:space-between;font-size:11px;color:var(--text-muted)">
                <span>${fmtTokens(p.total_tokens)} tokens · Tier: ${esc(p.tier || "—")}</span>
                ${p.balance_remaining != null ? `<span class="mono">Bal: ${fmtMoney(p.balance_remaining)}</span>` : ""}
              </div>
            </div>
          `).join("") || `<div class="empty-state">No provider cost data.</div>`}
        </div>
      </div>

      <div class="card">
        <div class="card-header">
          <div>
            <h2 class="card-title">Top Cost Drivers by Model</h2>
            <div class="card-sub">Highest API-equivalent spend in period</div>
          </div>
        </div>
        <div class="hbar-list">
          ${byMod.slice(0, 8).map((m, i) => `
            <div class="hbar-item">
              <div class="hbar-head">
                <span class="hbar-name">${esc(m.model)} <span style="color:var(--text-dim)">(${esc(m.provider)})</span></span>
                <span class="mono">${fmtMoney(m.est_api_usd)} (${fmtPct(m.share_pct)})</span>
              </div>
              <div class="progress-track"><div class="progress-fill" style="width:${(m.est_api_usd / maxModCost) * 100}%;background:${PALETTE[(i + 1) % PALETTE.length]}"></div></div>
            </div>
          `).join("") || `<div class="empty-state">No model cost data.</div>`}
        </div>
      </div>
    </section>

    <!-- What-If Optimization Simulator -->
    <section class="card">
      <div class="card-header">
        <div>
          <h2 class="card-title">What-If Optimization Simulator</h2>
          <div class="card-sub">Model-routing and cache-hit scenarios to reduce API-equivalent burn</div>
        </div>
        <span class="badge badge-emerald" id="simSavingsBadge">Save ${fmtMoney(simTotalSavings)} / mo</span>
      </div>
      <div class="grid grid-2">
        <div style="display:flex;flex-direction:column;gap:10px">
          <div class="sim-control">
            <div style="display:flex;justify-content:space-between;font-size:12.5px">
              <span>Route heavy-model tasks to Flash / Eco tier</span>
              <strong class="mono" id="simShiftVal">${state.simShiftPct}%</strong>
            </div>
            <input type="range" id="simShiftRange" min="0" max="80" step="5" value="${state.simShiftPct}" />
          </div>
          <div class="sim-control">
            <div style="display:flex;justify-content:space-between;font-size:12.5px">
              <span>Boost prompt cache reuse rate</span>
              <strong class="mono" id="simCacheVal">+${state.simCacheBoostPct}%</strong>
            </div>
            <input type="range" id="simCacheRange" min="0" max="25" step="1" value="${state.simCacheBoostPct}" />
          </div>
          <div class="compare-box">
            <div class="kv-row"><span class="kv-label">Current Monthly Projection</span><span class="mono">${fmtMoney(monthlyBase)}</span></div>
            <div class="kv-row"><span class="kv-label">Simulated Monthly Savings</span><span class="mono" style="color:var(--emerald)" id="simMonthlySave">-${fmtMoney(simTotalSavings)}</span></div>
            <div class="kv-row"><span class="kv-label">Projected Monthly After</span><span class="mono" style="color:var(--cyan);font-weight:700" id="simAfterVal">${fmtMoney(simProjectedAfter)}</span></div>
          </div>
        </div>

        <div style="display:flex;flex-direction:column;gap:10px">
          <div style="font-size:12px;color:var(--text-muted);font-weight:600;text-transform:uppercase;letter-spacing:0.04em">Backend-Computed Scenarios</div>
          ${whatIf.map((w) => `
            <div class="compare-box">
              <div style="font-weight:600;font-size:13px">${esc(T(w.title))}</div>
              <div class="kv-row"><span class="kv-label">Period Savings</span><span class="mono" style="color:var(--emerald)">${fmtMoney(w.est_period_savings_usd)}</span></div>
              <div class="kv-row"><span class="kv-label">Monthly Savings</span><span class="mono" style="color:var(--emerald)">${fmtMoney(w.est_monthly_savings_usd)}</span></div>
              <div class="kv-row"><span class="kv-label">Monthly After</span><span class="mono">${fmtMoney(w.projected_monthly_after_usd)}</span></div>
            </div>
          `).join("") || `<div class="empty-state">No backend scenarios computed.</div>`}
        </div>
      </div>
    </section>
  `;

  renderAreaBarChart(document.getElementById("costCacheChart"), byPeriod.filter((day) => day.cache_hit_pct != null), {
    valueKey: "cache_hit_pct", labelKey: "date", color: "#06b6d4", formatVal: (v) => fmtPct(v),
  });
  renderAreaBarChart(document.getElementById("costTrendChart"), byPeriod, {
    valueKey: "est_api_usd",
    labelKey: "date",
    color: "#10b981",
    formatVal: (v) => fmtMoney(v, 1),
  });

  const updateSim = () => {
    const sShift = monthlyBase * (state.simShiftPct / 100) * 0.275;
    const sCache = monthlyBase * (state.simCacheBoostPct / 100) * 0.9;
    const tot = Math.min(monthlyBase * 0.85, sShift + sCache);
    const after = Math.max(0, monthlyBase - tot);
    document.getElementById("simShiftVal").textContent = `${state.simShiftPct}%`;
    document.getElementById("simCacheVal").textContent = `+${state.simCacheBoostPct}%`;
    document.getElementById("simSavingsBadge").textContent = `Save ${fmtMoney(tot)} / mo`;
    document.getElementById("simMonthlySave").textContent = `-${fmtMoney(tot)}`;
    document.getElementById("simAfterVal").textContent = fmtMoney(after);
  };

  document.getElementById("simShiftRange")?.addEventListener("input", (e) => {
    state.simShiftPct = Number(e.target.value);
    updateSim();
  });
  document.getElementById("simCacheRange")?.addEventListener("input", (e) => {
    state.simCacheBoostPct = Number(e.target.value);
    updateSim();
  });
}

// ── VIEW 5: USAGE TIMELINE ──────────────────────────────────────────────────
function renderStackedTimelineChart(container, series, mode, rangeStart = "") {
  if (!series || !series.length) {
    container.innerHTML = `<div class="empty-state">No timeline buckets in this range.</div>`;
    return;
  }
  const origSeries = series;
  if (mode === "nocache") {
    series = series.map((s0) => ({ ...s0, cache_read_tokens: 0, total_tokens: (Number(s0.input_tokens) || 0) + (Number(s0.output_tokens) || 0) + (Number(s0.cache_creation_tokens) || 0) }));
    mode = "stacked-bar";
  }
  if (mode === "cost") {
    renderAreaBarChart(container, series, {
      valueKey: "est_api_usd",
      labelKey: "label",
      color: "#f59e0b",
      formatVal: (v) => fmtMoney(v, 2),
      height: 250,
    });
    return;
  }

  const W = 780;
  const H = 250;
  const pad = { top: 18, right: 16, bottom: 30, left: 58 };
  const plotW = W - pad.left - pad.right;
  const plotH = H - pad.top - pad.bottom;
  const maxVal = Math.max(1, ...series.map((s) => Number(s.total_tokens) || 0));

  const yGrid = [0, 0.25, 0.5, 0.75, 1].map((t) => {
    const y = pad.top + plotH * (1 - t);
    return `
      <line x1="${pad.left}" y1="${y}" x2="${W - pad.right}" y2="${y}" stroke="rgba(148,163,184,0.1)" stroke-dasharray="${t === 0 ? "" : "3,3"}" />
      <text x="${pad.left - 8}" y="${y + 4}" text-anchor="end" fill="#64748b" font-size="10.5" font-family="var(--font-mono)">${esc(fmtTokens(maxVal * t))}</text>
    `;
  }).join("");

  const labelStep = Math.max(1, Math.ceil(series.length / 9));
  let bodySvg = "";

  if (mode === "area") {
    const xStep = series.length > 1 ? plotW / (series.length - 1) : plotW;
    const ptsTop = series.map((s, i) => `${(pad.left + i * xStep).toFixed(1)},${(pad.top + plotH - ((Number(s.total_tokens) || 0) / maxVal) * plotH).toFixed(1)}`);
    const baseRight = `${(pad.left + (series.length - 1) * xStep).toFixed(1)},${(pad.top + plotH).toFixed(1)}`;
    const baseLeft = `${pad.left},${(pad.top + plotH).toFixed(1)}`;
    const bandW = series.length > 1 ? plotW / series.length : plotW;

    bodySvg = `
      <defs>
        <linearGradient id="tlAreaGrad" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="#06b6d4" stop-opacity="0.45" />
          <stop offset="100%" stop-color="#06b6d4" stop-opacity="0.03" />
        </linearGradient>
      </defs>
      <polygon points="${ptsTop.join(" ")} ${baseRight} ${baseLeft}" fill="url(#tlAreaGrad)" />
      <polyline points="${ptsTop.join(" ")}" fill="none" stroke="#06b6d4" stroke-width="2.2" />
      ${series.length === 1 ? `<circle cx="${pad.left}" cy="${(pad.top + plotH - ((Number(series[0].total_tokens) || 0) / maxVal) * plotH).toFixed(1)}" r="4.5" fill="#06b6d4" />` : ""}
      ${series.map((s, i) => {
        const cx = pad.left + i * xStep;
        const lbl = (i % labelStep === 0 || i === series.length - 1)
          ? `<text x="${cx}" y="${H - 8}" text-anchor="middle" fill="#64748b" font-size="10.5" font-family="var(--font-mono)">${esc(s.label)}</text>` : "";
        return `
          <rect x="${Math.max(pad.left, cx - bandW / 2)}" y="${pad.top}" width="${bandW}" height="${plotH}" fill="transparent" class="tl-item" data-tidx="${i}" style="cursor:pointer" />
          ${lbl}
        `;
      }).join("")}
    `;
  } else {
    const gap = series.length > 80 ? 0.5 : series.length > 24 ? 2 : 5;
    const barW = Math.max(0.8, (plotW - gap * (series.length - 1)) / series.length);
    bodySvg = series.map((s, i) => {
      const x = pad.left + i * (barW + gap);
      const parts = [
        { v: Number(s.cache_read_tokens) || 0, c: "#10b981" },
        { v: Number(s.input_tokens) || 0, c: "#06b6d4" },
        { v: Number(s.output_tokens) || 0, c: "#f59e0b" },
        { v: Number(s.cache_creation_tokens) || 0, c: "#a855f7" },
      ];
      let curY = pad.top + plotH;
      const rects = parts.map((p) => {
        if (p.v <= 0) return "";
        const h = (p.v / maxVal) * plotH;
        curY -= h;
        return `<rect x="${x}" y="${curY.toFixed(1)}" width="${barW}" height="${Math.max(1, h).toFixed(1)}" fill="${p.c}" fill-opacity="0.85" />`;
      }).join("");
      const lbl = (i % labelStep === 0 || i === series.length - 1)
        ? `<text x="${x + barW / 2}" y="${H - 8}" text-anchor="middle" fill="#64748b" font-size="10.5" font-family="var(--font-mono)">${esc(s.label)}</text>` : "";
      const ariaLbl = `${s.date || s.hour || s.label}: ${fmtTokens(s.total_tokens)} tokens, ${fmtMoney(s.est_api_usd)}`;
      return `
        <g class="tl-item" data-tidx="${i}" tabindex="0" role="button" aria-label="${esc(ariaLbl)}" style="cursor:pointer">
          <rect x="${x}" y="${pad.top}" width="${barW}" height="${plotH}" fill="transparent" />
          ${rects}
          ${lbl}
        </g>
      `;
    }).join("");
  }

  container.innerHTML = `<svg class="chart-svg" viewBox="0 0 ${W} ${H}">${yGrid}${bodySvg}</svg>`;

  container.querySelectorAll(".tl-item").forEach((node) => {
    const idx = Number(node.dataset.tidx);
    const s = series[idx];
    const sOrig = origSeries[idx] || s;
    node.addEventListener("mouseenter", (e) => {
      showTooltip(e, `
        <div class="tt-title">${esc(s.date || s.hour || s.label)} ${s.partial ? "(partial)" : ""}</div>
        <div class="tt-row"><span class="tt-muted">Total</span><span>${fmtTokens(s.total_tokens)}</span></div>
        <div class="tt-row"><span style="color:#10b981">Cache Read</span><span>${fmtTokens(s.cache_read_tokens)}</span></div>
        <div class="tt-row"><span style="color:#06b6d4">Input</span><span>${fmtTokens(s.input_tokens)}</span></div>
        <div class="tt-row"><span style="color:#f59e0b">Output</span><span>${fmtTokens(s.output_tokens)}</span></div>
        <div class="tt-row"><span style="color:#a855f7">Cache Create</span><span>${fmtTokens(s.cache_creation_tokens)}</span></div>
        <div class="tt-row"><span class="tt-muted">Est. Cost</span><span>${fmtMoney(s.est_api_usd)}</span></div>
      `);
    });
    node.addEventListener("mousemove", moveTooltip);
    node.addEventListener("mouseleave", hideTooltip);
    const openBucket = async () => {
      const bucketKey = sOrig.bucket || sOrig.date || sOrig.hour || sOrig.label;
      openDrawer("Timeline Bucket", sOrig.date || sOrig.hour || sOrig.label, `
        <div class="card">
          <div class="kv-row"><span class="kv-label">Total Tokens</span><span class="mono">${fmtExact(sOrig.total_tokens)}</span></div>
          <div class="kv-row"><span class="kv-label">Cache Read</span><span class="mono">${fmtExact(sOrig.cache_read_tokens)}</span></div>
          <div class="kv-row"><span class="kv-label">Input Tokens</span><span class="mono">${fmtExact(sOrig.input_tokens)}</span></div>
          <div class="kv-row"><span class="kv-label">Output Tokens</span><span class="mono">${fmtExact(sOrig.output_tokens)}</span></div>
          <div class="kv-row"><span class="kv-label">Cache Creation</span><span class="mono">${fmtExact(sOrig.cache_creation_tokens)}</span></div>
          <div class="kv-row"><span class="kv-label">Est. API Cost</span><span class="mono">${fmtMoney(sOrig.est_api_usd)}</span></div>
        </div>
        <div id="bucketComposition" class="card" style="margin-top:12px"><div class="empty-state">Loading account, model &amp; session composition...</div></div>
      `);
      try {
        const bParams = { bucket: bucketKey };
        if (sOrig.date) bParams.date = sOrig.date;
        else if (sOrig.hour != null && rangeStart) bParams.date = rangeStart;
        if (sOrig.hour != null) bParams.hour = String(sOrig.hour);
        const comp = await fetchJSON(`/api/timeline/bucket?${buildQuery(bParams)}`);
        const target = document.getElementById("bucketComposition");
        if (!target) return;
        const accts = (comp.accounts || comp.by_account || []).map((a) => `<div class="kv-row"><span>${acctHtml(a.account)}</span><span class="mono">${fmtTokens(a.total_tokens)}</span></div>`).join("");
        const mods = (comp.models || comp.by_model || []).map((m) => `<div class="kv-row"><span>${esc(m.model || "—")}</span><span class="mono">${fmtTokens(m.total_tokens)}</span></div>`).join("");
        const sess = (comp.sessions || []).map((ss) => `<div class="kv-row"><span>${esc((ss.title || ss.conversation_id || "—").slice(0, 42))}</span><span class="mono">${fmtTokens(ss.total_tokens)}</span></div>`).join("");
        target.innerHTML = `
          <h3 class="card-title" style="margin-bottom:8px">Composition</h3>
          ${accts ? `<div class="cmp-label" style="margin-top:8px">Accounts</div>${accts}` : ""}
          ${mods ? `<div class="cmp-label" style="margin-top:8px">Models</div>${mods}` : ""}
          ${sess ? `<div class="cmp-label" style="margin-top:8px">Attributed Sessions</div>${sess}` : ""}
          ${!accts && !mods && !sess ? `<div class="empty-state">No granular composition recorded for this bucket.</div>` : ""}
        `;
      } catch {
        const target = document.getElementById("bucketComposition");
        if (target) target.innerHTML = `<div class="empty-state">Bucket composition unavailable.</div>`;
      }
    };
    node.addEventListener("click", openBucket);
    node.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        openBucket();
      }
    });
  });
}

function renderTimeline(data) {
  const series = data.series || [];
  const hm = data.heatmap || {};
  const weekdays = hm.weekdays || ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
  const hours = hm.hours || Array.from({ length: 24 }, (_, i) => i);
  const matrix = hm.matrix || [];
  const maxHm = Math.max(1, Number(hm.max_value) || 0);

  let peakCell = { day: "—", hour: 0, val: 0, model: "" };
  const hmMetric = hm.metric || "tokens";
  if (hmMetric === "model") {
    const counts = {};
    matrix.forEach((row, di) => {
      (row || []).forEach((v, hi) => {
        if (typeof v === "string" && v) {
          counts[v] = (counts[v] || 0) + 1;
          if (!peakCell.model) peakCell = { day: weekdays[di], hour: hi, val: 1, model: v };
        }
      });
    });
    const topM = Object.entries(counts).sort((a, b) => b[1] - a[1])[0];
    if (topM) peakCell.model = topM[0];
  } else {
    matrix.forEach((row, di) => {
      (row || []).forEach((val, hi) => {
        const nv = Number(val) || 0;
        if (nv > peakCell.val) peakCell = { day: weekdays[di], hour: hi, val: nv, model: "" };
      });
    });
  }

  const reconBanner = (state.period === "day" && (data.reconciliation_delta != null || data.known_timed_tokens != null))
    ? `<div class="banner banner-info">
        <span><strong>Daily Reconciliation:</strong> Timed samples: <span class="mono">${fmtTokens(data.known_timed_tokens)}</span> · Daily total: <span class="mono">${fmtTokens(data.daily_total_tokens)}</span> · Imported / Adjustment: <span class="mono">${fmtTokens(data.reconciliation_delta)}</span></span>
      </div>`
    : "";

  const priorBanner = (state.period === "all" && data.prior_block)
    ? `<div class="card prior-block-card">
        <div class="card-header">
          <div>
            <h2 class="card-title">Histórico sem data</h2>
            <div class="card-sub">Pre-dated / undated historical totals (excluded from time axis)</div>
          </div>
          ${provenanceBadge(data.prior_block.provenance || "importado")}
        </div>
        <div class="grid grid-3">
          <div><div class="cmp-label">Total Tokens</div><div class="cmp-val">${fmtTokens(data.prior_block.total_tokens)}</div></div>
          <div><div class="cmp-label">Est. API Cost</div><div class="cmp-val">${fmtMoney(data.prior_block.est_api_usd)}</div></div>
          <div><div class="cmp-label">Input / Output</div><div class="cmp-val" style="font-size:14px">${fmtTokens(data.prior_block.input_tokens)} / ${fmtTokens(data.prior_block.output_tokens)}</div></div>
        </div>
      </div>`
    : "";

  el.contentRoot.innerHTML = `
    ${renderComparisonBanner(data)}
    ${reconBanner}
    ${priorBanner}
    <section class="card">
      <div class="toolbar">
        <div>
          <h2 class="card-title">Token Consumption Timeline (${esc(data.granularity || "daily")})</h2>
          <div class="card-sub">Switch period in topbar for hourly (Day), daily (Week/Month), or monthly (Year/All) buckets</div>
        </div>
        <div class="period-pills" id="tlModePills">
          <button class="pill ${state.timelineMode === "stacked-bar" ? "active" : ""}" data-mode="stacked-bar">Stacked Bars</button>
          <button class="pill ${state.timelineMode === "area" ? "active" : ""}" data-mode="area">Area</button>
          <button class="pill ${state.timelineMode === "cost" ? "active" : ""}" data-mode="cost">Cost</button>
          <button class="pill ${state.timelineMode === "nocache" ? "active" : ""}" data-mode="nocache" title="Hide cache read (≈95% of tokens) to see real input/output">No cache</button>
        </div>
      </div>
      <div class="chart-legend">
        <span class="legend-item"><span class="legend-swatch" style="background:#10b981"></span>Cache Read</span>
        <span class="legend-item"><span class="legend-swatch" style="background:#06b6d4"></span>Input</span>
        <span class="legend-item"><span class="legend-swatch" style="background:#f59e0b"></span>Output</span>
        <span class="legend-item"><span class="legend-swatch" style="background:#a855f7"></span>Cache Create</span>
      </div>
      <div class="chart-wrap" id="tlMainChart"></div>
    </section>

    <section class="card">
      <div class="card-header">
        <div>
          <h2 class="card-title">Hour × Weekday Consumption Heatmap</h2>
          <div class="card-sub">${hmMetric === "model" ? `Top Model: <strong class="mono" style="color:var(--cyan)">${esc(peakCell.model || "—")}</strong>` : `Peak window: <strong class="mono" style="color:var(--cyan)">${esc(peakCell.day)} ${String(peakCell.hour).padStart(2, "0")}:00</strong> (${hmMetric === "cost" ? fmtMoney(peakCell.val, 2) : `${fmtTokens(peakCell.val)} tokens`})`}
            ${data.heatmap_coverage ? `<span class="badge ${data.heatmap_coverage.sample_cells < 84 ? "badge-amber" : "badge-muted"}" title="O mapa vem de amostras periódicas do coletor, não dos totais diários. Células vazias podem significar 'sem coleta', não 'sem uso'.">cobertura ${data.heatmap_coverage.sample_cells}/${data.heatmap_coverage.total_cells} células${data.heatmap_coverage.sample_cells < 84 ? " · amostra parcial" : ""}</span>` : ""}</div>
        </div>
        <div style="display:flex;align-items:center;gap:8px">
          <div class="period-pills" id="hmMetricPills">
            <button class="pill ${hmMetric === "tokens" ? "active" : ""}" data-hm="tokens">Tokens</button>
            <button class="pill ${hmMetric === "cost" ? "active" : ""}" data-hm="cost">Cost</button>
            <button class="pill ${hmMetric === "model" ? "active" : ""}" data-hm="model">Model</button>
          </div>
          <span class="badge prov-Reported">${esc(hm.provenance || "Reported")}</span>
        </div>
      </div>
      <div class="heatmap-wrap">
        <div class="heatmap-grid" id="hmGrid">
          <div></div>
          ${hours.map((h) => `<div class="hm-label">${String(h).padStart(2, "0")}</div>`).join("")}
          ${weekdays.map((day, di) => {
            const row = matrix[di] || [];
            return `
              <div class="hm-label hm-day">${esc(day)}</div>
              ${hours.map((h, hi) => {
                const raw = row[hi];
                let bg = `rgba(148, 163, 184, 0.05)`;
                if (hmMetric === "model") {
                  if (typeof raw === "string" && raw) {
                    let hash = 0;
                    for (let k = 0; k < raw.length; k++) hash = (hash * 31 + raw.charCodeAt(k)) | 0;
                    bg = PALETTE[Math.abs(hash) % PALETTE.length];
                  }
                } else {
                  const val = Number(raw) || 0;
                  const intensity = val > 0 ? Math.max(0.14, Math.pow(val / maxHm, 0.65)) : 0;
                  if (intensity > 0) {
                    bg = hmMetric === "cost"
                      ? `rgba(245, 158, 11, ${intensity.toFixed(2)})`
                      : `rgba(56, 189, 248, ${intensity.toFixed(2)})`;
                  }
                }
                return `<div class="hm-cell" style="background:${bg}" data-day="${esc(day)}" data-hour="${h}" data-val="${esc(raw ?? "")}"></div>`;
              }).join("")}
            `;
          }).join("")}
        </div>
      </div>
    </section>
  `;

  renderStackedTimelineChart(document.getElementById("tlMainChart"), series, state.timelineMode, data.start || "");

  el.contentRoot.querySelectorAll("#tlModePills .pill").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.timelineMode = btn.dataset.mode;
      renderCurrentView(data);
    });
  });

  el.contentRoot.querySelectorAll("#hmMetricPills .pill").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.heatmapMetric = btn.dataset.hm;
      loadActiveView();
    });
  });

  el.contentRoot.querySelectorAll(".hm-cell").forEach((cell) => {
    cell.addEventListener("mouseenter", (e) => {
      const h = String(cell.dataset.hour).padStart(2, "0");
      const raw = cell.dataset.val;
      let rowHtml = "";
      if (hmMetric === "model") {
        rowHtml = `<div class="tt-row"><span class="tt-muted">Top Model</span><span>${esc(raw || "—")}</span></div>`;
      } else if (hmMetric === "cost") {
        rowHtml = `<div class="tt-row"><span class="tt-muted">Est. Cost</span><span>${fmtMoney(Number(raw) || 0, 2)}</span></div>`;
      } else {
        rowHtml = `<div class="tt-row"><span class="tt-muted">Tokens</span><span>${fmtExact(Number(raw) || 0)}</span></div>`;
      }
      showTooltip(e, `
        <div class="tt-title">${esc(cell.dataset.day)} · ${h}:00 – ${h}:59</div>
        ${rowHtml}
      `);
    });
    cell.addEventListener("mousemove", moveTooltip);
    cell.addEventListener("mouseleave", hideTooltip);
  });
}

// ── VIEW 6: EFFICIENCY INSIGHTS ─────────────────────────────────────────────
function renderInsights(data) {
  const insights = data.insights || [];
  const routingRecs = data.routing_recommendations || [];
  const benchSource = data.benchmark_source || "Artificial Analysis / Reference";
  const exportQuery = buildQuery({ anonymize: state.privacy ? "1" : "" });
  const csvUrl = `/api/export.csv?${exportQuery}`;
  const jsonUrl = `/api/export.json?${exportQuery}`;

  const activeFilterDesc = [
    `Period: ${state.period}`,
    state.provider ? `Provider: ${state.provider}` : null,
    state.account ? `Account: ${acct(state.account)}` : null,
    state.model ? `Model: ${state.model}` : null,
  ].filter(Boolean).join(" · ");

  const accents = ["var(--emerald)", "var(--cyan)", "var(--violet)"];

  const health = state.health || {};
  const providersHealth = health.providers || health.collectors || Object.entries(health.last_collection_per_provider || {}).map(([provider, v]) => ({ provider, last_sync: v.last_ts, lag_seconds: v.lag_seconds, sample_count: v.sample_count }));
  const divergences = health.divergences || [];
  const failures = health.failures || health.recent_failures || [];
  const simModels = data.models || [];
  const modelKey = (m) => JSON.stringify([m.provider, m.model]);
  const selectedModel = (key, index) =>
    simModels.find((m) => modelKey(m) === state[key]) || simModels[index] || simModels[0];
  const modelOptions = (key, index) => {
    const selected = selectedModel(key, index);
    return simModels.map((m) => `<option value="${esc(modelKey(m))}" ${m === selected ? "selected" : ""}>${esc(m.model)} (${esc(m.provider)})</option>`).join("")
      || '<option value="">—</option>';
  };
  const simResults = () => {
    const totalSimTok = (state.simInputTokens + state.simOutputTokens + state.simCacheTokens) * state.simRuns;
    const modelResult = (m) => {
      if (!m) return '<div class="cmp-col"><div class="cmp-val">—</div></div>';
      const cost = (state.simInputTokens * m.input_rate + state.simOutputTokens * m.output_rate +
        state.simCacheTokens * m.cache_rate) * state.simRuns / 1e6;
      const reference = m.quota_reference_cost_per_m;
      const costPerM = totalSimTok > 0 ? cost * 1e6 / totalSimTok : 0;
      const weight = reference > 0 && costPerM > 0 ? Math.max(0.15, Math.min(8, costPerM / reference)) : 1;
      const quota = m.quota_tokens_per_pct > 0 ? `${(totalSimTok * weight / m.quota_tokens_per_pct).toFixed(2)}%` : "—";
      return `<div class="cmp-col"><div class="cmp-label">${esc(m.model)} Est. Cost</div>
        <div class="cmp-val">${fmtMoney(cost)} <span class="mono" style="font-size:11px;color:var(--text-muted)">(${quota} quota)</span></div></div>`;
    };
    return `<div class="cmp-col"><div class="cmp-label">Total Simulated Tokens</div><div class="cmp-val">${fmtTokens(totalSimTok)}</div></div>
      ${modelResult(selectedModel("simModelA", 0))}
      ${modelResult(selectedModel("simModelB", 1))}`;
  };

  el.contentRoot.innerHTML = `
    <section class="card">
      <div class="toolbar">
        <div>
          <h2 class="card-title">Data Export Center</h2>
          <div class="card-sub">Download filtered telemetry (${esc(activeFilterDesc)} · Currency: ${esc(state.currency)} · Rate: ${esc(state.usdBrl)})</div>
        </div>
        <div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap">
          <label class="toggle-label" style="font-size:12px">
            <input type="checkbox" id="exportAnonymizeChk" ${state.privacy ? "checked" : ""} />
            <span>Anonymize accounts</span>
          </label>
          <a class="btn btn-primary" id="exportCsvLink" href="${esc(csvUrl)}" download>Export CSV</a>
          <a class="btn btn-outline" id="exportJsonLink" href="${esc(jsonUrl)}" download>Export JSON</a>
        </div>
      </div>
    </section>

    <!-- Data Health Panel (Item 6) -->
    <section class="card">
      <div class="card-header">
        <div>
          <h2 class="card-title">Data Health &amp; Collector Sync</h2>
          <div class="card-sub">Provider last sync, lag, recent failures, and sample-vs-daily divergences</div>
        </div>
        <span class="badge ${failures.length || divergences.length ? "badge-amber" : "badge-emerald"}">${failures.length || divergences.length ? "Attention" : "Healthy"}</span>
      </div>
      ${providersHealth.length ? `
        <div class="table-wrap">
          <table class="data-table">
            <thead><tr><th>Provider</th><th>Last Sync</th><th class="num">Lag (s)</th><th>Status</th></tr></thead>
            <tbody>
              ${providersHealth.map((p) => `
                <tr>
                  <td><strong>${esc(p.provider || p.name || "—")}</strong></td>
                  <td class="mono">${fmtDateTime(p.last_sync || p.last_collected_at)}</td>
                  <td class="num mono">${p.lag_seconds != null ? fmtExact(p.lag_seconds) : "—"}</td>
                  <td>${p.error ? `<span class="badge badge-rose">${esc(p.error)}</span>` : `<span class="badge badge-emerald">OK</span>`}</td>
                </tr>
              `).join("")}
            </tbody>
          </table>
        </div>
      ` : `<div class="empty-state">No per-provider sync telemetry reported yet.</div>`}
      ${divergences.length ? `
        <div class="banner banner-amber" style="margin-top:10px">
          <strong>Sample vs. Daily Divergences (${divergences.length}):</strong>
          ${divergences.slice(0, 3).map((d) => `${esc(d.date || "")} (${esc(d.provider || "")}: ${fmtTokens(d.delta)})`).join(" · ")}
        </div>
      ` : ""}
    </section>

    <!-- Interactive Cost & Quota Simulator (Item 15) -->
    <section class="card">
      <div class="card-header">
        <div>
          <h2 class="card-title">Interactive Cost &amp; Quota Simulator</h2>
          <div class="card-sub">Edit token profile &amp; runs to compare models side-by-side</div>
        </div>
      </div>
      <div class="sim-controls-grid">
        <label class="sim-field"><span>Input Tokens / run</span><input type="number" id="simInTok" value="${state.simInputTokens}" min="0" step="1000" /></label>
        <label class="sim-field"><span>Output Tokens / run</span><input type="number" id="simOutTok" value="${state.simOutputTokens}" min="0" step="500" /></label>
        <label class="sim-field"><span>Cache Read / run</span><input type="number" id="simCacheTok" value="${state.simCacheTokens}" min="0" step="1000" /></label>
        <label class="sim-field"><span>Runs</span><input type="number" id="simRunsInp" value="${state.simRuns}" min="1" step="1" /></label>
        <label class="sim-field"><span>Model A</span>
          <select id="simModASel">${modelOptions("simModelA", 0)}</select>
        </label>
        <label class="sim-field"><span>Model B</span>
          <select id="simModBSel">${modelOptions("simModelB", 1)}</select>
        </label>
      </div>
      <div class="cmp-grid" id="insightSimResults" style="margin-top:12px">${simResults()}</div>
    </section>

    ${routingRecs.length ? `
      <section class="card">
        <div class="card-header">
          <div>
            <h2 class="card-title">Workflow & Multi-Agent Routing Playbook</h2>
            <div class="card-sub">${T("Heuristic routing based on unverified reference indices, estimated API-equivalent cost and observed step errors; not measured task quality.")}</div>
          </div>
          <span class="badge badge-violet">${esc(benchSource)}</span>
        </div>
        <div class="routing-grid">
          ${routingRecs.map((r, idx) => `
            <div class="routing-card" style="--accent: ${accents[idx % accents.length]}">
              <div class="routing-role">${esc(r.role)}</div>
              <div class="routing-model">${esc(r.recommended_model)}</div>
              <div class="routing-metrics">
                ${intelBadge(r.intelligence_index, r.coding_index)}
                <span class="badge badge-cyan">${fmtMoney(r.cost_per_m, 3)} / 1M</span>
                ${r.error_rate_pct !== null && r.error_rate_pct !== undefined
                  ? errorRateBadge(r.error_rate_pct, r.error_count)
                  : `<span class="badge badge-muted">${T("Error rate unavailable")}</span>`}
              </div>
              <div style="font-size:12.5px;color:var(--text-muted)">${esc(r.rationale)}</div>
            </div>
          `).join("")}
        </div>
      </section>
    ` : ""}

    <section class="grid grid-2">
      ${insights.map((ins) => `
        <div class="insight-card">
          <div class="insight-top">
            <div style="display:flex;flex-direction:column;gap:5px">
              <div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap">
                ${severityBadge(ins.severity)}
                <span class="badge badge-muted">${esc(ins.category || "insight")}</span>
                ${ins.benchmark_source ? `<span class="badge badge-violet">${esc(ins.benchmark_source)}</span>` : ""}
                ${ins.error_provenance ? `<span class="badge prov-Reported">transcript.jsonl</span>` : ""}
                ${ins.intelligence_index != null ? intelBadge(ins.intelligence_index, ins.coding_index) : ""}
                ${ins.error_rate_pct != null ? errorRateBadge(ins.error_rate_pct, ins.error_count) : ""}
              </div>
              <h3 class="card-title" style="font-size:15px">${esc(maskEmailsInText(ins.title))}</h3>
            </div>
            ${ins.metric_value !== null && ins.metric_value !== undefined ? `
              <div class="insight-metric">
                <div class="metric-big">${esc(ins.metric_value)}</div>
                <div style="font-size:11px;color:var(--text-muted)">${esc(ins.metric_label || "")}</div>
              </div>
            ` : ""}
          </div>
          <div style="color:var(--text-muted);font-size:13px">${esc(maskEmailsInText(ins.summary))}</div>
          ${ins.id === "volume_anomaly" && /^\d{4}-\d{2}-\d{2}$/.test(ins.date || "") ? `<button class="btn btn-outline btn-sm anomaly-timeline" data-date="${esc(ins.date)}">${T("Open day in timeline")}</button>` : ""}
          ${ins.recommendation ? `<div class="insight-rec"><strong>Recommendation:</strong> ${esc(ins.recommendation)}</div>` : ""}
        </div>
      `).join("") || `<div class="card"><div class="empty-state">No automated insights generated for the current filter scope.</div></div>`}
    </section>
  `;

  document.getElementById("exportAnonymizeChk")?.addEventListener("change", (e) => {
    const anon = e.target.checked ? "1" : "";
    const csvLink = document.getElementById("exportCsvLink");
    const jsonLink = document.getElementById("exportJsonLink");
    if (csvLink) csvLink.href = `/api/export.csv?${buildQuery({ anonymize: anon })}`;
    if (jsonLink) jsonLink.href = `/api/export.json?${buildQuery({ anonymize: anon })}`;
  });
  el.contentRoot.querySelectorAll(".anomaly-timeline").forEach((button) => button.addEventListener("click", () => {
    state.startDate = button.dataset.date;
    state.endDate = button.dataset.date;
    if (el.startDateFilter) el.startDateFilter.value = state.startDate;
    if (el.endDateFilter) el.endDateFilter.value = state.endDate;
    setView("timeline");
  }));

  const bindSim = (id, key, isNum = true) => {
    document.getElementById(id)?.addEventListener(isNum ? "input" : "change", (e) => {
      state[key] = isNum ? Math.max(key === "simRuns" ? 1 : 0, Number(e.target.value) || 0) : e.target.value;
      document.getElementById("insightSimResults").innerHTML = simResults();
    });
  };
  bindSim("simInTok", "simInputTokens");
  bindSim("simOutTok", "simOutputTokens");
  bindSim("simCacheTok", "simCacheTokens");
  bindSim("simRunsInp", "simRuns");
  bindSim("simModASel", "simModelA", false);
  bindSim("simModBSel", "simModelB", false);
}

// ── Data Loading & Orchestration ────────────────────────────────────────────
async function loadHealthAndFilters() {
  const authEpoch = state.authEpoch;
  try {
    const [health, filters] = await Promise.all([
      fetchJSON("/api/health"),
      fetchJSON("/api/filters"),
    ]);
    if (!state.authenticated || authEpoch !== state.authEpoch) return;
    state.health = health;
    state.filtersMeta = filters;
    if (filters.usd_brl) state.usdBrl = Number(filters.usd_brl);
    if (!localStorage.getItem("omatokens_currency") && filters.currency) {
      state.currency = filters.currency;
    }
    el.currencyToggle.textContent = state.currency;

    const ok = health.status === "ok" && health.tokens_db_ok;
    el.healthDot.className = `dot ${ok ? "dot-ok" : "dot-warn"}`;
    el.healthText.textContent = ok
      ? `Healthy · PID ${health.pid}`
      : "Degraded DB status";

    state.filters = filters;
    populateFilterDropdowns(filters);
  } catch (err) {
    if (!state.authenticated || authEpoch !== state.authEpoch) return;
    if (err.authRequired) return;
    el.healthDot.className = "dot dot-err";
    el.healthText.textContent = "API Offline";
    showError(`Unable to reach omatokens-web API: ${err.message}`);
  }
}

function populateFilterDropdowns(filters) {
  const fill = (selectEl, defaultLabel, items, current) => {
    const opts = [`<option value="">${esc(defaultLabel)}</option>`];
    for (const it of items) {
      const val = typeof it === "string" ? it : it.value;
      const lbl = typeof it === "string" ? it : it.label;
      opts.push(`<option value="${esc(val)}" ${val === current ? "selected" : ""}>${esc(lbl)}</option>`);
    }
    selectEl.innerHTML = opts.join("");
  };

  fill(el.providerFilter, "All Providers", filters.providers || [], state.provider);
  const accounts = (filters.accounts || []).filter((a) => !state.provider || a.provider === state.provider);
  const accountOptions = accounts.map((a) => ({
    value: JSON.stringify([a.provider, a.account]),
    label: `${a.alias || acct(a.account)} (${a.provider})`,
  }));
  const selectedAccount = state.account ? JSON.stringify([state.provider, state.account]) : "";
  if (selectedAccount && !accountOptions.some((option) => option.value === selectedAccount)) {
    accountOptions.unshift({ value: selectedAccount, label: acct(state.account) });
  }
  fill(
    el.accountFilter,
    "All Accounts",
    accountOptions,
    selectedAccount
  );
  fill(el.modelFilter, "All Models", filters.models || [], state.model);
}

let _loadSeq = 0;
async function loadActiveView() {
  const seq = ++_loadSeq;
  const authEpoch = state.authEpoch;
  const isCurrentAuth = () => state.authenticated && authEpoch === state.authEpoch;
  const q = buildQuery();
  const endpoints = {
    overview: `/api/overview?${q}`,
    models: `/api/models?${q}`,
    agents: `/api/agents?${buildQuery({ limit: 120 })}`,
    costs: `/api/costs?${q}`,
    timeline: `/api/timeline?${q}`,
    insights: `/api/insights?${q}`,
    quotas: `/api/quota_history?${buildQuery({ hours: state.quotaHours })}`,
  };

  try {
    showError("");
    const quotaAdvisorUrl = "/api/quota_history?hours=336&latest=1";
    const needsQuotaComparison = state.view === "quotas";
    const [data, quotaComparison] = await Promise.all([
      fetchJSON(endpoints[state.view]),
      needsQuotaComparison ? fetchJSON(quotaAdvisorUrl).catch(() => null) : null,
    ]);
    if (!isCurrentAuth()) return;
    if (needsQuotaComparison) data.quotaComparison = quotaComparison;
    if (seq !== _loadSeq) return;
    let heatmapError;
    if (state.view === "overview") {
      try { data._insights = (await fetchJSON(`/api/insights?${q}`)).insights || []; } catch (_) { data._insights = []; }
      if (!isCurrentAuth()) return;
    } else if (state.view === "timeline") {
      try { data._weekly = await fetchJSON(`/api/weekly_compare?${buildQuery()}`); } catch (_) { data._weekly = null; }
      if (!isCurrentAuth()) return;
      if (state.heatmapMetric !== "tokens") {
        try {
          const hmRes = await fetchJSON(`/api/heatmap?${buildQuery({ metric: state.heatmapMetric })}`);
          data.heatmap = hmRes.heatmap || hmRes;
        } catch (err) { heatmapError = err; }
        if (!isCurrentAuth()) return;
      }
    }
    if (!isCurrentAuth() || seq !== _loadSeq) return;
    state.cache[state.view] = data;
    if (data.usd_brl) state.usdBrl = Number(data.usd_brl);
    el.viewTitle.textContent = VIEW_TITLES[state.view] || "Analytics";
    if (state.view === "quotas") {
      el.viewRange.textContent = T("Quota history: last {n} hours", { n: state.quotaHours });
    } else {
      const range = data.start === "0000-00-00" ? T("All Time") : data.start && data.end
        ? `${data.start} → ${data.end}` : "";
      el.viewRange.textContent = (state.view === "agents" ? [range] : [range, state.provider, state.model]).filter(Boolean).join(" · ");
    }
    el.lastUpdated.textContent = `Updated: ${new Date().toLocaleTimeString(locale(), { hour: "2-digit", minute: "2-digit", second: "2-digit" })}`;
    renderCurrentView(data);
    if (heatmapError) showError(`Failed to load heatmap: ${heatmapError.message}`);
  } catch (err) {
    if (!isCurrentAuth() || seq !== _loadSeq) return;
    delete state.cache[state.view];
    el.viewTitle.textContent = VIEW_TITLES[state.view];
    el.viewRange.textContent = "";
    el.contentRoot.replaceChildren();
    showError(`Failed to load ${VIEW_TITLES[state.view]}: ${err.message}`);
  }
}

function renderCurrentView(data) {
  if (!data) return;
  hideTooltip();
  if (state.view === "overview") { renderOverview(data); el.contentRoot.insertAdjacentHTML("afterbegin", renderRecommendations(data)); }
  else if (state.view === "models") renderModels(data);
  else if (state.view === "agents") renderAgents(data);
  else if (state.view === "costs") renderCosts(data);
  else if (state.view === "timeline") { renderTimeline(data); el.contentRoot.insertAdjacentHTML("beforeend", renderWeeklyCompare(data)); }
  else if (state.view === "insights") renderInsights(data);
  else if (state.view === "quotas") renderQuotas(data);
}

function renderRecommendations(data) {
  const order = { critical: 0, warning: 1, info: 2, positive: 3 };
  const list = (data._insights || []).filter((i) => i.recommendation && i.severity !== "positive")
    .sort((a, b) => (order[a.severity] ?? 9) - (order[b.severity] ?? 9)).slice(0, 3);
  if (!list.length) return "";
  const cls = { critical: "badge-rose", warning: "badge-amber", info: "badge-cyan" };
  return `<section class="card" style="margin-bottom:12px"><div class="card-header"><div><h2 class="card-title">Recommended actions now</h2><div class="card-sub">Top ${list.length} Efficiency Insights, by urgency</div></div></div>
    ${list.map((i) => `<div class="kv-row" style="align-items:flex-start;gap:10px"><span class="badge ${cls[i.severity] || "badge-muted"}">${esc(i.severity)}</span><span style="flex:1"><strong>${esc(maskEmailsInText(i.title))}</strong><br><span class="tt-muted">${esc(maskEmailsInText(i.recommendation))}</span></span></div>`).join("")}</section>`;
}

function renderWeeklyCompare(data) {
  const w = data._weekly;
  if (!w || w.status !== "ok") return "";
  const cur = w.current || [], prev = w.previous || [];
  const max = Math.max(1, ...cur.map((d) => d.tokens), ...prev.map((d) => d.tokens));
  const pct = (a, b) => (b > 0 ? ((a - b) / b) * 100 : null);
  const dTok = pct(w.current_total.tokens, w.previous_total.tokens);
  const rows = cur.map((c, i) => {
    const p = prev[i] || { tokens: 0, usd: 0 };
    return `<div class="kv-row" style="gap:8px"><span class="mono" style="width:34px">${esc(c.weekday)}</span>
      <span style="flex:1"><div style="height:7px;border-radius:4px;background:#06b6d4;width:${(100 * c.tokens / max).toFixed(1)}%;margin-bottom:2px"></div><div style="height:7px;border-radius:4px;background:#64748b;opacity:.7;width:${(100 * p.tokens / max).toFixed(1)}%"></div></span>
      <span class="mono tt-muted" style="width:150px;text-align:right">${fmtTokens(c.tokens)} vs ${fmtTokens(p.tokens)}</span></div>`;
  }).join("");
  const partial = (w.prev_active_days || 0) < 4;
  return `<section class="card" style="margin-top:12px"><div class="card-header"><div><h2 class="card-title">Semana atual vs anterior (por dia da semana)</h2>
    <div class="card-sub"><span style="color:#06b6d4">■</span> últimos 7 dias · <span style="color:#64748b">■</span> 7 dias anteriores · total ${fmtTokens(w.current_total.tokens)} vs ${fmtTokens(w.previous_total.tokens)}</div></div>
    ${dTok == null ? "" : partial ? `<span class="badge badge-muted" title="Semana anterior com poucos dias de dados">⚠ base parcial</span>` : `<span class="badge ${dTok > 15 ? "badge-amber" : "badge-emerald"}">${dTok > 0 ? "+" : ""}${dTok.toFixed(0)}%</span>`}</div>${rows}</section>`;
}

function modelFamilyClass(name) {
  const s = String(name || "").toLowerCase();
  if (s.includes("flash")) return "fam-flash";
  if (s.includes("claude") || s.includes("sonnet") || s.includes("opus") || s.includes("haiku")) return "fam-claude";
  if (s.includes("gpt") || s.includes("codex")) return "fam-gpt";
  if (s.includes("gemini") || s.includes("neon") || s.includes("carbon") || s.includes("argon") || s.includes("hydrogen") || s.includes("orchestrator")) return "fam-gemini";
  return "fam-other";
}

function openQuotaDetailDrawer(b, S, data) {
  const pctUsed = (Number(b.current) || 0) * 100;
  const fmtLocal = (iso) => { const d = new Date(iso); return isNaN(d) ? "—" : d.toLocaleString(locale(), { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit", timeZone: LOCAL_TZ }); };
  const pts = b.points || [];
  const W = 440, H = 130, pad = { l: 34, r: 10, t: 10, b: 18 };
  const now = data.now_ts || Math.floor(Date.now() / 1000);
  const t0 = now - state.quotaHours * 3600;
  const X = (ts) => pad.l + Math.max(0, Math.min(1, (ts - t0) / (state.quotaHours * 3600))) * (W - pad.l - pad.r);
  const Y = (v) => pad.t + (H - pad.t - pad.b) * (1 - Math.max(0, Math.min(1, v)));
  const col = S.expired ? "#64748b" : (b.current >= 0.85 ? "#f43f5e" : b.current >= 0.6 ? "#f59e0b" : "#10b981");
  const visPts = pts.filter((p) => p[0] >= t0);
  const line = visPts.map((p) => `${X(p[0]).toFixed(1)},${Y(p[1]).toFixed(1)}`).join(" ");
  const resets = (b.reset_events || []).filter((ts) => ts >= t0).map((ts) => `<line x1="${X(ts).toFixed(1)}" y1="${pad.t}" x2="${X(ts).toFixed(1)}" y2="${H - pad.b}" stroke="#06b6d4" stroke-dasharray="2,2" stroke-opacity="0.65" />`).join("");
  const modelsHtml = (b.available_models || []).length
    ? `<div class="quota-model-chips" style="margin-top:6px">${b.available_models.map((m) => `<span class="quota-model-chip ${modelFamilyClass(m)}">${esc(m)}</span>`).join("")}</div>`
    : `<span class="tt-muted">—</span>`;

  openDrawer("Quota Telemetry", `${b.provider_name || b.provider} — ${b.label}`, `
    <div class="card" style="margin-bottom:10px">
      <svg viewBox="0 0 ${W} ${H}" class="chart-svg">
        ${[0, 0.5, 0.85, 1].map((v) => `<line x1="${pad.l}" y1="${Y(v)}" x2="${W - pad.r}" y2="${Y(v)}" stroke="rgba(148,163,184,${v === 0.85 ? 0.35 : 0.14})" stroke-dasharray="3,3" /><text x="${pad.l - 4}" y="${Y(v) + 3}" text-anchor="end" fill="#64748b" font-size="9" font-family="var(--font-mono)">${Math.round(v * 100)}%</text>`).join("")}
        ${resets}
        ${line ? `<polyline points="${line}" fill="none" stroke="${col}" stroke-width="2.2" stroke-linejoin="round" />` : ""}
      </svg>
    </div>
    <div class="card" style="margin-bottom:10px">
      <div class="kv-row"><span class="kv-label">${T("Account")}</span><span class="mono">${acctHtml(b.account)}</span></div>
      <div class="kv-row"><span class="kv-label">Plan Tier</span><span>${esc(b.tier || "—")}</span></div>
      <div class="kv-row"><span class="kv-label">${T("Used")} / ${T("Remaining")}</span><span class="mono">${pctUsed.toFixed(2)}% / ${(100 - pctUsed).toFixed(2)}%</span></div>
      <div class="kv-row"><span class="kv-label">${T("Peak")}</span><span class="mono">${b.peak_in_range != null ? (b.peak_in_range * 100).toFixed(1) + "%" : "—"}</span></div>
      <div class="kv-row"><span class="kv-label">${T("Actual:")} / ${T("Safe:")}</span><span class="mono">${b.pace_pct_per_hour != null ? b.pace_pct_per_hour.toFixed(2) + "%/h" : "—"} / ${b.safe_pace_pct_per_hour != null ? b.safe_pace_pct_per_hour.toFixed(2) + "%/h" : "—"}</span></div>
      <div class="kv-row"><span class="kv-label">${T("Exhaustion ETA")}</span><span class="mono">${b.eta_hours_to_100 != null ? `~${b.eta_hours_to_100}h` : "—"}</span></div>
      <div class="kv-row"><span class="kv-label">${T("Resets In")}</span><span class="mono">${esc(b.resets_in || "—")} (${fmtLocal(b.resets_at)})</span></div>
      <div class="kv-row"><span class="kv-label">${T("resets in window")}</span><span class="mono">${b.resets_in_range ?? 0}</span></div>
      <div class="kv-row"><span class="kv-label">${T("Burn Rate (Tokens / 1%)")}</span><span class="mono">${b.tokens_per_1pct ? fmtTokens(b.tokens_per_1pct) : "—"}</span></div>
      <div class="kv-row"><span class="kv-label">${T("Est. Remaining Tokens")}</span><span class="mono">${b.est_remaining_tokens ? fmtTokens(b.est_remaining_tokens) : "—"}</span></div>
      <div class="kv-row"><span class="kv-label">${T("Est. Bucket Capacity (100%)")}</span><span class="mono">${b.est_capacity_tokens ? fmtTokens(b.est_capacity_tokens) : "—"}</span></div>
      <div class="kv-row"><span class="kv-label">${T("Est. API-Equiv Budget")}</span><span class="mono">${b.est_remaining_usd != null ? `~${fmtMoney(b.est_remaining_usd, 2)}${b.est_capacity_usd ? ` / ~${fmtMoney(b.est_capacity_usd, 2)}` : ""}` : "—"}</span></div>
      <div class="kv-row"><span class="kv-label">${T("Avg Cost / 1M Tokens")}</span><span class="mono">${b.avg_cost_per_m ? fmtMoney(b.avg_cost_per_m, 3) : "—"}</span></div>
    </div>
    ${b.est_remaining_usd > 0 ? (() => {
      const lblL = (b.label || "").toLowerCase();
      const refs = lblL.includes("gemini")
        ? [["Flash (~$0.25/M)", 0.25], ["Hydrogen (~$0.80/M)", 0.80], ["Neon / Pro (~$2.00/M)", 2.00]]
        : (lblL.includes("claude") || lblL.includes("gpt"))
        ? [["Sonnet (~$1.50/M)", 1.50], ["Opus (~$4.50/M)", 4.50]]
        : [["Codex / GPT (~$1.25/M)", 1.25], ["Heavy Reasoning (~$3.00/M)", 3.00]];
      return `<div class="card" style="margin-bottom:10px">
        <div class="kv-label" style="font-size:11px;font-weight:600">${T("Token equivalence by model tier")}</div>
        <div class="card-sub" style="margin-bottom:6px">${T("Based on remaining API-equivalent budget (blended cache/IO)")}</div>
        ${refs.map(([name, rate]) => `<div class="kv-row"><span>${esc(name)}</span><span class="mono" style="color:var(--emerald)">~${fmtTokens((b.est_remaining_usd / rate) * 1e6)} tok</span></div>`).join("")}
      </div>`;
    })() : ""}
    <div class="card" style="margin-bottom:10px">
      <div class="kv-label" style="font-size:11px;font-weight:600">${T("Covered models")}</div>
      ${modelsHtml}
    </div>
    <button class="btn btn-primary btn-sm" id="drawerFilterAcctBtn" style="width:100%">${T("Filter dashboard to this account")}</button>
  `);
  document.getElementById("drawerFilterAcctBtn")?.addEventListener("click", () => {
    state.provider = b.provider;
    state.account = b.account;
    if (state.filters) populateFilterDropdowns(state.filters);
    updateClearFiltersVisibility();
    syncFiltersToUrl();
    closeDrawer();
    loadActiveView();
  });
}

function renderQuotaPriority(buckets, now, fmtDur) {
  const resetTimestamp = (bucket) => {
    const parsed = Date.parse(bucket.resets_at) / 1000;
    return Number.isFinite(parsed) && parsed >= 946684800 ? parsed : NaN;
  };
  const groups = new Map();
  for (const bucket of buckets) {
    const label = bucket.label.toLowerCase();
    const family = bucket.provider === "codex" ? "Codex"
      : bucket.provider === "agy" && label.includes("gemini") ? "Gemini"
      : bucket.provider === "agy" && /claude|gpt/.test(label) ? "Claude + GPT" : null;
    if (!family || !["5h", "weekly"].includes(bucket.window) || bucket.current_label === false) continue;
    const key = JSON.stringify([bucket.provider, bucket.account, family]);
    if (!groups.has(key)) groups.set(key, { family, account: bucket.account, isActive: false, windows: [] });
    groups.get(key).isActive ||= bucket.is_active_account === true;
    groups.get(key).windows.push(bucket);
  }

  const accounts = [...new Set([...groups.values()].map(({ account }) => account))].sort();
  const use = [], avoid = [], verify = [];
  for (const entry of groups.values()) {
    const windows = entry.windows.filter((b) => Number.isFinite(b.current));
    const limiting = windows.sort((a, b) => b.current - a.current)[0];
    if (!limiting) { verify.push(entry); continue; }
    const remaining = Math.max(0, Math.min(1, 1 - limiting.current));
    const reset = resetTimestamp(limiting);
    const seconds = reset > now ? reset - now : Infinity;
    const expired = windows.some((b) => {
      const reset = resetTimestamp(b);
      return Number.isFinite(reset) && reset <= now && (b.last_seen || 0) <= reset;
    });
    const needsLogin = windows.some((b) => !b.last_seen || now - b.last_seen > 48 * 3600 || !Number.isFinite(resetTimestamp(b))) || expired;
    const row = { ...entry, limiting, remaining, seconds, expired, needsLogin };
    if (expired) verify.push(row);
    else (limiting.current >= 0.75 ? avoid : use).push(row);
  }

  use.sort((a, b) => Number(b.seconds <= 86400) - Number(a.seconds <= 86400)
    || b.remaining - a.remaining || a.seconds - b.seconds);
  avoid.sort((a, b) => a.remaining - b.remaining || a.seconds - b.seconds);
  const accountLabel = (account) => {
    const prefix = account?.slice(0, 3);
    const matches = accounts.filter((name) => !isGenericAcct(name) && name.slice(0, 3) === prefix);
    const suffix = state.privacy && !state.revealed.has(account) && matches.length > 1
      ? ` · ${matches.indexOf(account) + 1}` : "";
    return acctHtml(account) + suffix;
  };
  const rowHtml = ({ account, family, isActive, limiting, remaining, needsLogin, windows = [] }) => {
    const estimate = limiting?.est_remaining_tokens;
    const estUsd = limiting?.est_remaining_usd;
    return `<li class="quota-priority-row">
      <div><strong>${esc(family)}</strong> <span class="quota-priority-account">${accountLabel(account)}</span>
        ${isActive ? `<span class="badge badge-emerald">${T("ACTIVE")}</span>` : ""}
        ${needsLogin ? `<span class="badge badge-amber">${T(isActive ? "Quota update needed" : "Sign in to refresh")}</span>` : ""}</div>
      ${limiting ? `<div class="quota-priority-balance">
        <strong>${new Intl.NumberFormat(locale(), { style: "percent", maximumFractionDigits: 1 }).format(remaining)}</strong>
        ${T("remaining")}${estUsd != null ? ` · <span class="mono">~${fmtMoney(estUsd, 2)}</span>` : ""}${estimate != null ? ` · ${T("~{n} tokens (est.)", { n: fmtTokens(estimate) })}` : ""}
        ${windows.map((b) => {
          const reset = resetTimestamp(b);
          const age = b.last_seen > 0 ? fmtDur(now - b.last_seen) : "—";
          const resetText = Number.isFinite(reset) ? (reset > now
            ? T("Resets in {time}", { time: fmtDur(reset - now) })
            : T("Reset expected {time} ago", { time: fmtDur(now - reset) })) : T("Reset unknown");
          return `<small>${esc(b.label)} · ${fmtPct(b.current * 100)} ${T("used")} · ${T("Last seen {time} ago", { time: age })} · ${resetText}</small>`;
        }).join("")}
      </div>` : ""}
    </li>`;
  };
  const column = (title, rows, empty, cls) => `<div class="quota-priority-column ${cls}">
    <h3>${T(title)}</h3>
    ${rows.length ? `<ol>${rows.map(rowHtml).join("")}</ol>` : `<p class="card-sub">${T(empty)}</p>`}
  </div>`;
  const verifyOpen = document.getElementById("qPriorityVerify")?.open;
  return `<section class="card quota-priority" aria-labelledby="qPriorityTitle">
    <h2 class="card-title" id="qPriorityTitle">${T("Which account should I use?")}</h2>
    <div class="quota-priority-grid">
      ${column("Use first", use, "No account with confirmed headroom.", "quota-priority-use")}
      ${column("Avoid for now", avoid, "No confirmed low quotas.", "quota-priority-avoid")}
    </div>
    ${verify.length ? `<details id="qPriorityVerify"${verifyOpen ? " open" : ""}>
      <summary>${T("Confirm quota")} (${verify.length})</summary>
      <p class="card-sub">${T("Reset expected; last reading remains visible until refreshed.")}</p>
      <ul>${verify.map(rowHtml).join("")}</ul>
    </details>` : ""}
  </section>`;
}

function renderQuotas(data) {
  const nowTs0 = data.now_ts || Math.floor(Date.now() / 1000);
  const comparison = data.quotaComparison || data;
  const priorityNow = comparison.now_ts || nowTs0;
  const freshest = {};
  (comparison.buckets || []).forEach((b) => { const k = b.provider + "|" + b.account; freshest[k] = Math.max(freshest[k] || 0, b.last_seen || 0); });
  const isLegacy = (b) => priorityNow - (b.last_seen || 0) > 1800 && freshest[b.provider + "|" + b.account] > (b.last_seen || 0) + 1800;
  const baseBuckets = (data.buckets || []).filter((b) => state.quotaShowIdle || (b.active && !isLegacy(b)));

  const fmtDur = (sec) => { if (!Number.isFinite(sec)) return "—"; sec = Math.max(0, sec); const m = Math.round(sec / 60); return m < 60 ? `${m}min` : m < 2880 ? `${Math.floor(m / 60)}h${String(m % 60).padStart(2, "0")}` : `${(m / 1440).toFixed(1)}d`; };
  const fmtLocal = (iso) => { const d = new Date(iso); return isNaN(d) ? "—" : d.toLocaleString(locale(), { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit", timeZone: LOCAL_TZ }); };
  const st = (b) => {
    const lastTs = b.last_seen || (b.points.length ? b.points[b.points.length - 1][0] : 0);
    const rs = b.resets_at ? Date.parse(b.resets_at) / 1000 : NaN;
    const expired = !isNaN(rs) && rs < nowTs0 && lastTs <= rs;
    return { age: nowTs0 - lastTs, expired, rs, stale: nowTs0 - lastTs > 900 };
  };

  const allSt = baseBuckets.map(st);
  const nExp = allSt.filter((x) => x.expired).length, nLive = baseBuckets.length - nExp;
  const capacity = data.capacity_history || {};
  const capacitySeries = capacity.series || [];
  const capacityReported = capacity.reported || [];
  const usd = (value) => value == null || !Number.isFinite(Number(value)) ? "—" : `US$ ${Number(value).toFixed(2)}`;
  const unknownTier = T("Unknown");
  const configuredAccounts = data.accounts || [];
  const capacitySeriesFor = (account, window) => capacitySeries
    .filter((item) => item.provider === account.provider && item.account === account.account && item.window === window);
  const lastCapacityPoint = (series) => (series.weeks || []).at(-1);
  const estimateRows = configuredAccounts.map((account) => {
    const rowFor = (window) => {
      const series = capacitySeriesFor(account, window);
      const reported = capacityReported.filter((item) => item.provider === account.provider && item.account === account.account && item.window === window);
      const seriesRows = series.length ? series.map((item) => {
        const latest = lastCapacityPoint(item);
        const tier = item.tier || unknownTier;
        const bucket = item.label || (window === "5h" ? T("5h") : T("Weekly"));
        const burn = latest?.observed_burn;
        return `<div class="quota-capacity-series"><div class="quota-capacity-window-head"><strong>${esc(bucket)}</strong><span class="badge badge-muted">${esc(tier)}</span></div>
          <div class="quota-capacity-values"><span>${T("Estimated API-equivalent capacity")}: <strong>${usd(latest?.estimated_usd)}</strong></span>
          <span>${T("Observed quota usage")}: <strong>${usd(latest?.observed_usage_usd)}</strong></span>
          <span>${T("Quota burn")}: <strong>${burn == null ? "—" : `${(Number(burn) * 100).toFixed(1)}%`}</strong></span>
          <small>${T("Last sample")}: ${esc(latest?.week || "—")} · ${Number(latest?.windows || 0)} ${T("Windows")}</small></div></div>`;
      }).join("") : `<div class="empty-state">${T("No estimate data for this window")}</div>`;
      const reportedRows = reported.length
        ? reported.map((item) => `<div class="quota-capacity-reported"><span>${T("Reported capacity")} · ${esc(item.label || item.tier || T("Reported"))}: <strong>${usd(item.capacity_usd)}</strong> <span class="badge badge-cyan">${T("Reported")}</span></div>`).join("")
        : `<div class="quota-capacity-reported tt-muted">${T("Reported USD unavailable")}</div>`;
      return `<div class="quota-capacity-window"><div class="quota-capacity-window-head"><strong>${window === "5h" ? T("5h") : T("Weekly")}</strong></div>
        ${seriesRows}${reportedRows}</div>`;
    };
    return `<article class="quota-capacity-account"><div class="quota-capacity-account-head"><strong>${esc(account.provider_name || account.provider)} · ${acctHtml(account.account)}</strong><span class="badge badge-muted">${esc(account.tier || unknownTier)}</span></div><div class="quota-capacity-windows">${rowFor("5h")}${rowFor("weekly")}</div></article>`;
  }).join("");
  const historyWindows = ["5h", "weekly"];
  const capacityHistoryRows = configuredAccounts.flatMap((account) => historyWindows.flatMap((window) => capacitySeriesFor(account, window).flatMap((series) =>
    (series.weeks || []).map((point) => ({ account, window, series, point }))
  )));
  const capacityHistory = capacityHistoryRows.length ? `<div class="table-wrap"><table class="data-table"><thead><tr><th>${T("Account")}</th><th>${T("Window")}</th><th>${T("Bucket")}</th><th>${T("Historical tier")}</th><th>${T("Week")}</th><th>${T("Estimated API-equivalent capacity")}</th><th>${T("Observed quota usage")}</th><th>${T("Quota burn")}</th><th>${T("Windows")}</th><th>${T("Change")}</th></tr></thead><tbody>${capacityHistoryRows.map(({ account, window, series, point }) => `<tr><td>${esc(account.provider_name || account.provider)} · ${acctHtml(account.account)}</td><td>${window === "5h" ? T("5h") : T("Weekly")}</td><td>${esc(series.label || "—")}</td><td>${esc(series.tier || unknownTier)}</td><td>${esc(point.week || "—")}${point.legacy ? ` <span class="badge badge-muted">${T("Legacy")}</span>` : ""}</td><td>${usd(point.estimated_usd)}</td><td>${usd(point.observed_usage_usd)}</td><td>${point.observed_burn == null ? "—" : `${(Number(point.observed_burn) * 100).toFixed(1)}%`}</td><td>${Number(point.windows || 0)}</td><td>${point.change_pct == null ? "—" : `${Number(point.change_pct) > 0 ? "+" : ""}${Number(point.change_pct).toFixed(1)}%`}</td></tr>`).join("")}</tbody></table></div>` : "";
  const capacityPanel = `<section class="card quota-capacity-panel"><div class="card-header"><div><h2 class="card-title">${T("Quota cost estimates")}</h2><div class="card-sub">${T("Estimates use locally sampled API-equivalent cost divided by quota burned. Workload affects estimates; compare only matching pricing, bucket, tier, and similar workload.")}</div></div><span class="badge badge-amber">${T("Estimates")}</span></div>
    ${configuredAccounts.length ? `<div class="quota-capacity-grid">${estimateRows}</div>` : `<div class="empty-state">${T("No configured accounts")}</div>`}
    ${capacityHistory ? `<details class="quota-capacity-history" ${state.quotaCapacityHistoryOpen ? "open" : ""}><summary>${T("Historical weekly comparison")}</summary>${capacityHistory}</details>` : `<div class="empty-state">${T("No weekly history available")}</div>`}
    <p class="card-sub quota-capacity-note">${T("Estimated values are local API-equivalent estimates; reported capacity is provider-reported data.")}</p></section>`;
  const worst = baseBuckets.filter((b, i) => !allSt[i].expired).sort((a, c) => c.current - a.current)[0];
  const upcomingResets = baseBuckets
    .map((b, i) => ({ b, S: allSt[i] }))
    .filter(({ S }) => !S.expired && Number.isFinite(S.rs) && S.rs > nowTs0)
    .sort((x, y) => x.S.rs - y.S.rs);
  const soonest = upcomingResets[0];
  const priorityHtml = data.quotaComparison === null
    ? `<section class="card quota-priority"><h2 class="card-title">${T("Which account should I use?")}</h2>
       <p class="card-sub">${T("Unable to load account quota comparison.")}</p></section>`
    : renderQuotaPriority(comparison.buckets || [], priorityNow, fmtDur);

  const summaryHtml = `<section class="quota-kpi-grid">
    <div class="kpi-card"><div class="kpi-label">${T("Active windows now")}</div><div class="kpi-value">${nLive}</div></div>
    <div class="kpi-card"><div class="kpi-label">${T("Already renewed (stale data)")}</div><div class="kpi-value" style="color:#94a3b8">${nExp}</div></div>
    <div class="kpi-card"><div class="kpi-label">${T("Most critical now")}</div><div class="kpi-value" style="font-size:16px">${worst ? `${(worst.current * 100).toFixed(0)}% <span style="font-size:11px;font-weight:400">${esc(worst.label)} · ${acctHtml(worst.account)}</span>` : "—"}</div></div>
    <div class="kpi-card"><div class="kpi-label">${T("Next reset")}</div><div class="kpi-value" style="font-size:16px">${soonest ? `${fmtDur(soonest.S.rs - nowTs0)} <span style="font-size:11px;font-weight:400">${esc(soonest.b.label)}</span>` : "—"}</div></div>
  </section>`;

  // 3. Upcoming Resets Strip
  const resetsStripHtml = upcomingResets.length ? `<div class="quota-reset-strip">
    <span class="quota-reset-chip" style="background:transparent;border-color:transparent;color:var(--text-dim);font-weight:600">${T("Upcoming resets")}:</span>
    ${upcomingResets.slice(0, 8).map(({ b, S }) => {
      const col = b.current >= 0.85 ? "#f43f5e" : b.current >= 0.6 ? "#f59e0b" : "#10b981";
      return `<div class="quota-reset-chip" title="${fmtLocal(b.resets_at)}">
        <span style="width:7px;height:7px;border-radius:50%;background:${col}"></span>
        <span class="mono" style="font-weight:600">${fmtDur(S.rs - nowTs0)}</span>
        <span>${esc(b.label)}</span>
        <span class="tt-muted">${acctHtml(b.account)}</span>
      </div>`;
    }).join("")}
  </div>` : "";

  // 4. Toolbar (kept outside #qDynamicBody so typing in search never blurs input)
  const hrsBtn = [6, 12, 24, 48, 168, 336].map((h) => `<button class="pill ${state.quotaHours === h ? "active" : ""}" data-qh="${h}">${h >= 168 ? `${h / 24}d` : `${h}h`}</button>`).join("");
  const filterBtns = [
    ["all", T("All")],
    ["5h", T("5h")],
    ["weekly", T("Weekly")],
    ["critical", T("Critical (≥75%)")],
    ["exhaust", T("Will exhaust")],
  ].map(([k, lbl]) => `<button class="pill ${state.quotaFilter === k ? "active" : ""}" data-qf="${k}">${lbl}</button>`).join("");

  const toolbarHtml = `<section class="card" style="margin-bottom:12px;padding:12px">
    <div class="quota-controls-bar" style="margin-bottom:8px">
      <div><h2 class="card-title">${T("Quota burn pace")}</h2>
      <div class="card-sub">${T("% used per window over time · dashed line = projection at current pace · 85% limit dotted")}</div></div>
      <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center">
        <div class="period-pills" id="qHours">${hrsBtn}</div>
        <button class="pill ${state.quotaGroupByAccount ? "active" : ""}" id="qGroup">${T("Group by account")}</button>
        <button class="pill ${state.quotaShowIdle ? "active" : ""}" id="qIdle">${state.quotaShowIdle ? T("Hide idle") : T("Show idle")}</button>
        <button class="btn btn-outline btn-sm" id="qCopy">${T("Copy summary")}</button>
      </div>
    </div>
    <div class="quota-controls-bar">
      <input type="search" class="quota-search-input" id="qSearch" value="${esc(state.quotaSearch)}" placeholder="${T("Search account, model, bucket...")}" />
      <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center">
        <div class="period-pills" id="qFilterPills">${filterBtns}</div>
        <select class="filter-select" id="qSort">
          <option value="used" ${state.quotaSort === "used" ? "selected" : ""}>${T("Sort: % Used")}</option>
          <option value="reset" ${state.quotaSort === "reset" ? "selected" : ""}>${T("Sort: Soonest reset")}</option>
          <option value="pace" ${state.quotaSort === "pace" ? "selected" : ""}>${T("Sort: Fastest burn")}</option>
          <option value="eta" ${state.quotaSort === "eta" ? "selected" : ""}>${T("Sort: Soonest ETA")}</option>
          <option value="account" ${state.quotaSort === "account" ? "selected" : ""}>${T("Sort: Account")}</option>
        </select>
      </div>
    </div>
  </section>`;

  el.contentRoot.innerHTML = priorityHtml + summaryHtml + resetsStripHtml + capacityPanel + toolbarHtml + `<div id="qDynamicBody"></div>`;
  el.contentRoot.querySelector(".quota-capacity-history")?.addEventListener("toggle", (event) => {
    state.quotaCapacityHistoryOpen = event.currentTarget.open;
  });

  const renderDynamicBody = () => {
    const q = (state.quotaSearch || "").trim().toLowerCase();
    const accounts = (data.accounts || []).filter((a) => {
      if (!q) return true;
      return (a.account || "").toLowerCase().includes(q)
        || (a.provider || "").toLowerCase().includes(q)
        || (a.provider_name || "").toLowerCase().includes(q)
        || (a.tier || "").toLowerCase().includes(q)
        || (a.plan_models || []).some((m) => (m.name || "").toLowerCase().includes(q))
        || (a.used_models || []).some((m) => (m.model || "").toLowerCase().includes(q));
    });

    const acctSectionHtml = `<section class="card" style="margin-bottom:12px;padding:12px">
      <div class="card-header" style="margin-bottom:${state.quotaAccountsCollapsed ? "0" : "10px"}">
        <div><h2 class="card-title">${T("Accounts & Available Models")}</h2>
        <div class="card-sub">${accounts.length} ${T("Accounts").toLowerCase()}</div></div>
        <button class="btn btn-ghost btn-sm" id="qToggleAccts">${state.quotaAccountsCollapsed ? T("Expand") : T("Collapse")}</button>
      </div>
      ${state.quotaAccountsCollapsed ? "" : (accounts.length ? `<div class="quota-accounts-grid">${accounts.map((a) => {
        const planChips = (a.plan_models || []).map((m) => `<span class="quota-model-chip ${modelFamilyClass(m.name)}" title="${esc(m.bucket)}">${esc(m.name)}</span>`).join("");
        const usedChips = (a.used_models || []).slice(0, 10).map((m) => `<span class="quota-model-chip chip-used ${modelFamilyClass(m.model)}" title="${fmtTokens(m.tokens)} · ${esc(m.last_used)}">${esc(m.model)}</span>`).join("");
        const balStr = a.balance_remaining != null ? `<span class="badge badge-cyan">${fmtMoney(a.balance_remaining, 2)}</span>` : "";
        const tl = (a.tier || "").toLowerCase();
        const tierCls = tl.includes("trial") ? "badge-amber" : (tl.includes("pro") || tl.includes("plus") || tl.includes("ultra")) ? "badge-cyan" : "badge-muted";
        const tierTitle = ` title="${T("Models shown reflect the last collected snapshot for this account (sign in to refresh)")}"`;
        const updStr = a.updated_ts ? ` · ${fmtLocal(new Date(a.updated_ts * 1000).toISOString())}` : "";
        const bktRows = (a.buckets_summary || []).filter((bs) => bs.est_remaining_tokens != null || bs.current > 0).map((bs) => {
          const usdTxt = bs.est_remaining_usd != null ? `<span style="color:var(--cyan)">~${fmtMoney(bs.est_remaining_usd, 2)}${bs.est_capacity_usd ? ` / ~${fmtMoney(bs.est_capacity_usd, 2)}` : ""}</span> · ` : "";
          const remTxt = bs.expired && bs.est_capacity_tokens ? `~${fmtTokens(bs.est_capacity_tokens)} tok` : (bs.est_remaining_tokens != null ? `~${fmtTokens(bs.est_remaining_tokens)}${bs.est_capacity_tokens ? ` / ~${fmtTokens(bs.est_capacity_tokens)}` : ""} tok` : T("no tok est."));
          return `<div class="kv-row" style="padding:2px 0;font-size:11px"><span>${esc(bs.label)}</span><span class="mono" style="color:var(--emerald)">${usdTxt}${remTxt} <span class="tt-muted">(${(bs.current * 100).toFixed(0)}%)</span></span></div>`;
        }).join("");
        return `<div class="card quota-acct-card">
          <div class="quota-acct-head">
            <div><div class="card-title" style="font-size:13px">${esc(a.provider_name || a.provider)} <span class="badge ${a.tier ? tierCls : "badge-muted"}"${tierTitle}>${esc(a.tier || unknownTier)}</span>${a.tier_source || a.tiersource ? ` <span class="badge badge-muted">${esc(a.tier_source || a.tiersource)}</span>` : ""}</div>
            <div class="card-sub mono">${acctHtml(a.account)}${updStr}</div></div>
            <div style="display:flex;gap:4px;align-items:center">${balStr}${a.is_active ? `<span class="badge badge-emerald">${T("ACTIVE")}</span>` : `<span class="badge badge-muted">${T("Inactive")}</span>`}</div>
          </div>
          ${bktRows ? `<div><div class="quota-model-section-lbl">${T("Available tokens by bucket")}</div>${bktRows}</div>` : ""}
          ${planChips ? `<div><div class="quota-model-section-lbl">${T("Plan / bucket models")}</div><div class="quota-model-chips">${planChips}</div></div>` : ""}
          ${usedChips ? `<div><div class="quota-model-section-lbl">${T("Recently used")}</div><div class="quota-model-chips">${usedChips}</div></div>` : ""}
        </div>`;
      }).join("")}</div>` : `<div class="empty-state">${T("No accounts match this filter.")}</div>`)}
    </section>`;

    let filtered = baseBuckets.map((b, i) => ({ b, S: allSt[i] })).filter(({ b, S }) => {
      if (q) {
        const hit = (b.account || "").toLowerCase().includes(q)
          || (b.provider || "").toLowerCase().includes(q)
          || (b.label || "").toLowerCase().includes(q)
          || (b.available_models || []).some((m) => m.toLowerCase().includes(q));
        if (!hit) return false;
      }
      if (state.quotaFilter === "5h" && b.window !== "5h") return false;
      if (state.quotaFilter === "weekly" && b.window !== "weekly") return false;
      if (state.quotaFilter === "critical" && (S.expired || b.current < 0.75)) return false;
      if (state.quotaFilter === "exhaust" && !b.will_exhaust_before_reset) return false;
      return true;
    });

    filtered.sort((x, y) => {
      if (state.quotaSort === "reset") return (x.S.rs || 9e12) - (y.S.rs || 9e12);
      if (state.quotaSort === "pace") return (y.b.pace_pct_per_hour ?? -1) - (x.b.pace_pct_per_hour ?? -1);
      if (state.quotaSort === "eta") return (x.b.eta_hours_to_100 ?? 9e9) - (y.b.eta_hours_to_100 ?? 9e9);
      if (state.quotaSort === "account") return (x.b.account || "").localeCompare(y.b.account || "") || y.b.current - x.b.current;
      return y.b.current - x.b.current;
    });

    const W = 330, H = 96, pad = { l: 30, r: 8, t: 8, b: 16 };
    const pw = W - pad.l - pad.r, ph = H - pad.t - pad.b;
    const t0 = nowTs0 - state.quotaHours * 3600;
    const X = (ts) => pad.l + Math.max(0, Math.min(1, (ts - t0) / (state.quotaHours * 3600))) * pw;
    const Y = (v) => pad.t + ph * (1 - Math.max(0, Math.min(1, v)));
    const color = (v) => (v >= 0.85 ? "#f43f5e" : v >= 0.6 ? "#f59e0b" : "#10b981");
    const etaTxt = (b) => {
      if (b.current >= 1) return `<span class="badge badge-rose">${T("exhausted")}</span>`;
      if (b.eta_hours_to_100 == null) return `<span class="badge badge-muted">${T("forecast unavailable")}</span>`;
      const h = b.eta_hours_to_100;
      const t = h < 1 ? `${Math.round(h * 60)}min` : h < 48 ? `${h.toFixed(1)}h` : `${(h / 24).toFixed(1)}d`;
      return `<span class="badge ${h < 3 ? "badge-rose" : h < 24 ? "badge-amber" : "badge-cyan"}">${T("100% in ~{t}", { t })}</span>`;
    };

    const renderCard = ({ b, S }, idx) => {
      const pts = b.points.filter((p) => p[0] >= t0);
      const line = pts.map((p) => `${X(p[0]).toFixed(1)},${Y(p[1]).toFixed(1)}`).join(" ");
      const area = pts.length ? `${X(pts[0][0]).toFixed(1)},${Y(0).toFixed(1)} ${line} ${X(pts[pts.length - 1][0]).toFixed(1)},${Y(0).toFixed(1)}` : "";
      const last = pts[pts.length - 1] || [nowTs0, b.current];
      let proj = "";
      if (b.eta_hours_to_100 != null && b.pace_pct_per_hour > 0) {
        const endV = Math.min(1, last[1] + (b.pace_pct_per_hour / 100) * (Math.max(0, nowTs0 - last[0]) / 3600));
        proj = `<line x1="${X(last[0]).toFixed(1)}" y1="${Y(last[1]).toFixed(1)}" x2="${X(nowTs0).toFixed(1)}" y2="${Y(endV).toFixed(1)}" stroke="${color(endV)}" stroke-dasharray="4,3" stroke-width="1.5" />`;
      }
      const resetsSvg = (b.reset_events || []).filter((ts) => ts >= t0).map((ts) => `<line x1="${X(ts).toFixed(1)}" y1="${pad.t}" x2="${X(ts).toFixed(1)}" y2="${H - pad.b}" stroke="#06b6d4" stroke-dasharray="2,2" stroke-opacity="0.55" />`).join("");
      const col = S.expired ? "#64748b" : color(b.current);
      const statusBadge = S.expired ? `<span class="badge badge-muted">${T("renewed {x} ago · likely 0% now", { x: fmtDur(nowTs0 - S.rs) })}</span>` : etaTxt(b);
      const resetInStr = Number.isFinite(S.rs) && S.rs > nowTs0 ? fmtDur(S.rs - nowTs0) : "—";
      const foot = S.expired ? T("last record {a} ago ({p}% before reset) · reset was {r}", { a: fmtDur(S.age), p: (b.current * 100).toFixed(0), r: fmtLocal(b.resets_at) }) : T("pace {p} · resets in {i} ({r})", { p: b.pace_pct_per_hour != null ? `${b.pace_pct_per_hour.toFixed(1)}%/h` : "—", i: resetInStr, r: fmtLocal(b.resets_at) }) + (S.stale ? ` · <span style="color:#f59e0b">${T("no update for {x}", { x: fmtDur(S.age) })}</span>` : "");
      const dualBar = b.window_elapsed_pct != null ? `<div class="quota-dual-bar" title="${T("Quota used")}: ${(b.current * 100).toFixed(1)}% · ${T("Window elapsed")}: ${b.window_elapsed_pct}%">
        <div class="quota-dual-track"><div class="quota-dual-fill" style="width:${Math.min(100, b.current * 100).toFixed(1)}%;background:${col}"></div></div>
        <div class="quota-dual-track"><div class="quota-dual-fill" style="width:${b.window_elapsed_pct}%;background:#64748b;opacity:.6"></div></div>
      </div>` : "";
      const micro = `<div class="quota-micro-row">
        ${b.safe_pace_pct_per_hour != null ? `<span>${T("Safe:")} ${b.safe_pace_pct_per_hour.toFixed(1)}%/h</span>` : ""}
        ${b.tokens_per_1pct ? `<span>${fmtTokens(b.tokens_per_1pct)}/1%</span>` : ""}
        ${b.est_remaining_tokens ? `<span>~${fmtTokens(b.est_remaining_tokens)} rem</span>` : ""}
        ${b.delta_1h != null ? `<span>Δ1h ${b.delta_1h >= 0 ? "+" : ""}${b.delta_1h}%</span>` : ""}
        ${b.resets_in_range ? `<span>↻${b.resets_in_range}</span>` : ""}
      </div>`;

      return `<div class="card quota-pace-card" data-qcard="${idx}" style="${S.expired ? "opacity:.6" : ""}">
        <div style="display:flex;justify-content:space-between;gap:8px">
          <div><div class="card-title" style="font-size:13px">${esc(b.label)}</div><div class="card-sub">${esc(b.provider)} · ${acctHtml(b.account)}</div></div>
          <div style="text-align:right"><div class="mono" style="font-size:18px;font-weight:700;color:${col}">${(b.current * 100).toFixed(1)}%${S.expired ? `<span style="font-size:10px"> ${T("(stale)")}</span>` : ""}</div>${statusBadge}</div>
        </div>
        ${b.est_remaining_tokens != null && !S.expired ? `<div style="margin-top:4px;font-size:11px" class="mono">${b.est_remaining_usd != null ? `<span style="color:var(--cyan);font-weight:600">~${fmtMoney(b.est_remaining_usd, 2)}</span>${b.est_capacity_usd ? ` <span class="tt-muted">/ ~${fmtMoney(b.est_capacity_usd, 2)} ${T("equiv.")}</span>` : ""} · ` : ""}<span style="color:var(--emerald);font-weight:600">~${fmtTokens(b.est_remaining_tokens)}</span>${b.est_capacity_tokens ? ` <span class="tt-muted">/ ~${fmtTokens(b.est_capacity_tokens)}</span>` : ""} <span class="tt-muted">tok ${T("avail")}</span></div>` : ""}
        ${b.will_exhaust_before_reset && !S.expired ? `<div style="margin-top:4px"><span class="badge badge-rose">${T("⚠ Exhausts before reset")}</span></div>` : ""}
        ${dualBar}
        <svg viewBox="0 0 ${W} ${H}" class="chart-svg quota-pace-svg" data-qsvg="${idx}" style="margin-top:4px">
          ${[0, 0.5, 0.85, 1].map((v) => `<line x1="${pad.l}" y1="${Y(v)}" x2="${W - pad.r}" y2="${Y(v)}" stroke="rgba(148,163,184,${v === 0.85 ? 0.35 : 0.12})" stroke-dasharray="${v === 0.85 ? "2,3" : "3,3"}" /><text x="${pad.l - 4}" y="${Y(v) + 3}" text-anchor="end" fill="#64748b" font-size="8.5" font-family="var(--font-mono)">${Math.round(v * 100)}</text>`).join("")}
          ${resetsSvg}
          ${area ? `<polygon points="${area}" fill="${col}" fill-opacity="0.10" />` : ""}
          ${line ? `<polyline points="${line}" fill="none" stroke="${col}" stroke-width="2" stroke-linejoin="round" />` : ""}${proj}
          <circle cx="${X(last[0]).toFixed(1)}" cy="${Y(last[1]).toFixed(1)}" r="3" fill="${col}" />
          <line class="q-xhair" x1="0" y1="${pad.t}" x2="0" y2="${H - pad.b}" stroke="#94a3b8" stroke-width="1" stroke-dasharray="2,2" style="display:none" />
          <circle class="q-xdot" cx="0" cy="0" r="3.5" fill="${col}" stroke="#0f172a" stroke-width="1.2" style="display:none" />
          <text x="${pad.l}" y="${H - 3}" fill="#64748b" font-size="8.5" font-family="var(--font-mono)">-${state.quotaHours >= 168 ? `${state.quotaHours / 24}d` : state.quotaHours + "h"}</text><text x="${W - pad.r}" y="${H - 3}" text-anchor="end" fill="#64748b" font-size="8.5" font-family="var(--font-mono)">${T("now")}</text>
        </svg>
        ${micro}
        <div class="card-sub" style="margin-top:3px">${foot}</div>
      </div>`;
    };

    let cardsHtml = "";
    if (!filtered.length) {
      cardsHtml = `<div class="empty-state">${T("No quota snapshots in this range.")}</div>`;
    } else if (state.quotaGroupByAccount) {
      const groups = new Map();
      filtered.forEach((item, idx) => {
        const k = `${item.b.provider}|${item.b.account}`;
        if (!groups.has(k)) groups.set(k, { prov: item.b.provider_name || item.b.provider, acct: item.b.account, items: [] });
        groups.get(k).items.push({ item, idx });
      });
      cardsHtml = Array.from(groups.values()).map((g) => `<div class="quota-group-header"><span>${esc(g.prov)} · <span class="mono">${acctHtml(g.acct)}</span></span><span class="badge badge-muted">${g.items.length}</span></div>
        <div class="grid grid-3" style="gap:12px">${g.items.map(({ item, idx }) => renderCard(item, idx)).join("")}</div>`).join("");
    } else {
      cardsHtml = `<div class="grid grid-3" style="gap:12px">${filtered.map((item, idx) => renderCard(item, idx)).join("")}</div>`;
    }

    const dyn = document.getElementById("qDynamicBody");
    if (dyn) dyn.innerHTML = acctSectionHtml + cardsHtml;

    document.getElementById("qToggleAccts")?.addEventListener("click", () => { state.quotaAccountsCollapsed = !state.quotaAccountsCollapsed; renderDynamicBody(); });
    dyn?.querySelectorAll(".quota-pace-card").forEach((card) => {
      card.addEventListener("click", (event) => {
        if (event.target.closest(".acct-mask")) return;
        const entry = filtered[Number(card.dataset.qcard)];
        if (entry) openQuotaDetailDrawer(entry.b, entry.S, data);
      });
    });
    dyn?.querySelectorAll(".quota-pace-svg").forEach((svgEl) => {
      const entry = filtered[Number(svgEl.dataset.qsvg)];
      if (!entry) return;
      const pts = entry.b.points.filter((p) => p[0] >= t0);
      if (!pts.length) return;
      const xhair = svgEl.querySelector(".q-xhair");
      const xdot = svgEl.querySelector(".q-xdot");
      svgEl.addEventListener("mousemove", (evt) => {
        const rect = svgEl.getBoundingClientRect();
        const relX = ((evt.clientX - rect.left) / rect.width) * W;
        const tsTarget = t0 + Math.max(0, Math.min(1, (relX - pad.l) / pw)) * (state.quotaHours * 3600);
        let best = pts[0], bestD = Math.abs(pts[0][0] - tsTarget);
        for (const p of pts) { const d = Math.abs(p[0] - tsTarget); if (d < bestD) { best = p; bestD = d; } }
        const cx = X(best[0]).toFixed(1), cy = Y(best[1]).toFixed(1);
        if (xhair) { xhair.setAttribute("x1", cx); xhair.setAttribute("x2", cx); xhair.style.display = ""; }
        if (xdot) { xdot.setAttribute("cx", cx); xdot.setAttribute("cy", cy); xdot.style.display = ""; }
        const dtStr = new Date(best[0] * 1000).toLocaleString(locale(), { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit", timeZone: LOCAL_TZ });
        showTooltip(evt, `<div class="tt-title">${esc(entry.b.label)}</div><div class="tt-row"><span class="tt-muted">${dtStr}</span><span class="mono">${(best[1] * 100).toFixed(2)}%</span></div>`);
      });
      svgEl.addEventListener("mouseleave", () => {
        if (xhair) xhair.style.display = "none";
        if (xdot) xdot.style.display = "none";
        hideTooltip();
      });
    });
  };

  renderDynamicBody();

  el.contentRoot.querySelectorAll("#qHours .pill").forEach((bt) => bt.addEventListener("click", () => { state.quotaHours = Number(bt.dataset.qh); loadActiveView(); }));
  el.contentRoot.querySelectorAll("#qFilterPills .pill").forEach((bt) => bt.addEventListener("click", () => {
    state.quotaFilter = bt.dataset.qf;
    el.contentRoot.querySelectorAll("#qFilterPills .pill").forEach((p) => p.classList.toggle("active", p.dataset.qf === state.quotaFilter));
    renderDynamicBody();
  }));
  document.getElementById("qSearch")?.addEventListener("input", (e) => { state.quotaSearch = e.target.value; renderDynamicBody(); });
  document.getElementById("qSort")?.addEventListener("change", (e) => { state.quotaSort = e.target.value; renderDynamicBody(); });
  document.getElementById("qGroup")?.addEventListener("click", (e) => { state.quotaGroupByAccount = !state.quotaGroupByAccount; e.target.classList.toggle("active", state.quotaGroupByAccount); renderDynamicBody(); });
  document.getElementById("qIdle")?.addEventListener("click", () => { state.quotaShowIdle = !state.quotaShowIdle; renderQuotas(data); });
  document.getElementById("qCopy")?.addEventListener("click", async (e) => {
    const lines = baseBuckets.filter((_, i) => !allSt[i].expired).map((b) => `- ${b.provider} (${acct(b.account)}) · ${b.label}: ${(b.current * 100).toFixed(1)}%${b.resets_in ? ` (resets ${b.resets_in})` : ""}`);
    try {
      await navigator.clipboard.writeText(lines.join("\n"));
      e.target.textContent = T("✓ Copied");
      setTimeout(() => { e.target.textContent = T("Copy summary"); }, 1500);
    } catch (_) {}
  });
}

function updateClearFiltersVisibility() {
  el.clearFiltersBtn.hidden = !(state.provider || state.account || state.model || state.startDate || state.endDate || state.compare);
}

function setPeriod(period) {
  state.period = period;
  state.startDate = "";
  state.endDate = "";
  if (el.startDateFilter) el.startDateFilter.value = "";
  if (el.endDateFilter) el.endDateFilter.value = "";
  el.periodPills.querySelectorAll(".pill").forEach((b) => {
    b.classList.toggle("active", b.dataset.period === period);
  });
  updateClearFiltersVisibility();
  syncFiltersToUrl();
  resetCountdown();
  loadActiveView();
}

function setView(view) {
  state.view = view;
  el.navItems.forEach((b) => b.classList.toggle("active", b.dataset.view === view));
  el.sidebar.classList.remove("open");
  syncViewControls();
  syncFiltersToUrl();
  loadActiveView();
}

function syncViewControls() {
  const quotas = state.view === "quotas";
  const agents = state.view === "agents";
  el.compareToggle.disabled = !["overview", "costs", "timeline"].includes(state.view);
  el.providerFilter.disabled = agents;
  el.accountFilter.disabled = agents;
  el.modelFilter.disabled = agents || quotas;
  el.startDateFilter.disabled = quotas;
  el.endDateFilter.disabled = quotas;
  el.periodPills.querySelectorAll("button").forEach((button) => { button.disabled = quotas; });
}

function resetCountdown() {
  state.countdown = 30;
  el.refreshCountdown.textContent = `${state.countdown}s`;
}

// ── Event Wiring ────────────────────────────────────────────────────────────
function init() {
  el.authForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    el.authError.hidden = true;
    try {
      const response = await fetch("/api/auth/login", {
        method: "POST", credentials: "same-origin", cache: "no-store",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token: el.authTokenInput.value }),
      });
      const result = await response.json();
      if (!response.ok || !result.authenticated) throw new Error(result.error || "Invalid token");
      setUnlockedState();
      await loadHealthAndFilters();
      await loadActiveView();
    } catch (error) {
      el.authError.textContent = error.message || "Authentication failed";
      el.authError.hidden = false;
    }
  });
  el.logoutBtn.addEventListener("click", async () => {
    try { await fetch("/api/auth/logout", { method: "POST", credentials: "same-origin", cache: "no-store" }); }
    finally { setLockedState(); }
  });
  loadFiltersFromUrl();
  syncViewControls();
  el.navItems.forEach((b) => b.classList.toggle("active", b.dataset.view === state.view));
  el.periodPills.querySelectorAll(".pill").forEach((b) => b.classList.toggle("active", b.dataset.period === state.period));
  if (el.startDateFilter) el.startDateFilter.value = state.startDate;
  if (el.endDateFilter) el.endDateFilter.value = state.endDate;
  if (el.compareToggle) {
    el.compareToggle.classList.toggle("active", state.compare);
    el.compareToggle.setAttribute("aria-pressed", String(state.compare));
  }
  updateClearFiltersVisibility();
  const savedTheme = localStorage.getItem("omatokens_theme");
  if (savedTheme === "light" || savedTheme === "dark") {
    document.documentElement.classList.remove("dark", "light");
    document.documentElement.classList.add(savedTheme);
  }
  const savedDensity = localStorage.getItem("omatokens_density");
  const densityBtn = document.getElementById("densityToggle");
  if (savedDensity === "compact") {
    document.body.classList.add("compact");
    if (densityBtn) densityBtn.classList.add("active");
  }

  const themeBtn = document.getElementById("themeToggle");
  if (themeBtn) {
    themeBtn.addEventListener("click", () => {
      const isDark = document.documentElement.classList.contains("dark");
      const next = isDark ? "light" : "dark";
      document.documentElement.classList.remove("dark", "light");
      document.documentElement.classList.add(next);
      localStorage.setItem("omatokens_theme", next);
    });
  }
  if (densityBtn) {
    densityBtn.addEventListener("click", () => {
      const compact = document.body.classList.toggle("compact");
      densityBtn.classList.toggle("active", compact);
      localStorage.setItem("omatokens_density", compact ? "compact" : "standard");
    });
  }

  const savedCurr = localStorage.getItem("omatokens_currency");
  if (savedCurr === "USD" || savedCurr === "BRL") {
    state.currency = savedCurr;
    el.currencyToggle.textContent = state.currency;
  }

  el.navItems.forEach((btn) => btn.addEventListener("click", () => setView(btn.dataset.view)));

  el.periodPills.querySelectorAll(".pill").forEach((btn) => {
    btn.addEventListener("click", () => setPeriod(btn.dataset.period));
  });

  el.providerFilter.addEventListener("change", (e) => {
    state.provider = e.target.value;
    state.account = "";
    if (state.filters) populateFilterDropdowns(state.filters);
    updateClearFiltersVisibility();
    syncFiltersToUrl();
    loadActiveView();
  });
  el.accountFilter.addEventListener("change", (e) => {
    if (e.target.value) [state.provider, state.account] = JSON.parse(e.target.value);
    else state.account = "";
    if (state.filters) populateFilterDropdowns(state.filters);
    updateClearFiltersVisibility();
    syncFiltersToUrl();
    loadActiveView();
  });
  el.modelFilter.addEventListener("change", (e) => {
    state.model = e.target.value;
    updateClearFiltersVisibility();
    syncFiltersToUrl();
    loadActiveView();
  });
  el.startDateFilter?.addEventListener("change", (e) => {
    state.startDate = e.target.value;
    if (state.startDate && !state.endDate) {
      state.endDate = state.startDate;
      if (el.endDateFilter) el.endDateFilter.value = state.endDate;
    }
    updateClearFiltersVisibility();
    syncFiltersToUrl();
    loadActiveView();
  });
  el.endDateFilter?.addEventListener("change", (e) => {
    state.endDate = e.target.value;
    if (state.endDate && !state.startDate) {
      state.startDate = state.endDate;
      if (el.startDateFilter) el.startDateFilter.value = state.startDate;
    }
    updateClearFiltersVisibility();
    syncFiltersToUrl();
    loadActiveView();
  });
  el.compareToggle?.addEventListener("click", () => {
    state.compare = !state.compare;
    el.compareToggle.classList.toggle("active", state.compare);
    el.compareToggle.setAttribute("aria-pressed", String(state.compare));
    updateClearFiltersVisibility();
    syncFiltersToUrl();
    loadActiveView();
  });
  el.favoritesBtn?.addEventListener("click", () => {
    const favs = getFavorites();
    const renderFavBody = () => `
      <div class="card">
        <div style="display:flex;gap:8px;margin-bottom:12px">
          <input class="search-input" id="favNameInput" placeholder="Preset name..." style="flex:1" />
          <button class="btn btn-primary btn-sm" id="saveFavBtn">Save Current</button>
        </div>
        ${favs.length ? favs.map((f, i) => `
          <div class="kv-row">
            <button class="btn btn-ghost btn-sm fav-load-btn" data-fidx="${i}">${esc(f.name)}</button>
            <button class="btn btn-ghost btn-xs fav-del-btn" data-fidx="${i}" aria-label="Delete preset">✕</button>
          </div>
        `).join("") : `<div class="empty-state">No saved presets yet.</div>`}
      </div>
    `;
    openDrawer("Filter Presets", "Saved Favorites", renderFavBody());
    document.getElementById("saveFavBtn")?.addEventListener("click", () => {
      const name = (document.getElementById("favNameInput")?.value || "").trim() || `${state.view} (${state.period})`;
      favs.push({ name, view: state.view, period: state.period, provider: state.provider, account: state.account, model: state.model, startDate: state.startDate, endDate: state.endDate, compare: state.compare });
      saveFavorites(favs);
      closeDrawer();
    });
    document.querySelectorAll(".fav-load-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        const f = favs[Number(btn.dataset.fidx)];
        if (!f) return;
        Object.assign(state, { view: f.view || "overview", period: f.period || "month", provider: f.provider || "", account: f.account || "", model: f.model || "", startDate: f.startDate || "", endDate: f.endDate || "", compare: Boolean(f.compare) });
        if (state.filters) populateFilterDropdowns(state.filters);
        el.periodPills.querySelectorAll(".pill").forEach((b) => b.classList.toggle("active", b.dataset.period === state.period));
        if (el.startDateFilter) el.startDateFilter.value = state.startDate;
        if (el.endDateFilter) el.endDateFilter.value = state.endDate;
        if (el.compareToggle) {
          el.compareToggle.classList.toggle("active", state.compare);
          el.compareToggle.setAttribute("aria-pressed", String(state.compare));
        }
        updateClearFiltersVisibility();
        syncFiltersToUrl();
        closeDrawer();
        setView(state.view);
      });
    });
    document.querySelectorAll(".fav-del-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        favs.splice(Number(btn.dataset.fidx), 1);
        saveFavorites(favs);
        closeDrawer();
      });
    });
  });
  el.clearFiltersBtn.addEventListener("click", () => {
    state.provider = "";
    state.account = "";
    state.model = "";
    state.startDate = "";
    state.endDate = "";
    state.compare = false;
    if (state.filters) populateFilterDropdowns(state.filters);
    if (el.startDateFilter) el.startDateFilter.value = "";
    if (el.endDateFilter) el.endDateFilter.value = "";
    if (el.compareToggle) {
      el.compareToggle.classList.remove("active");
      el.compareToggle.setAttribute("aria-pressed", "false");
    }
    updateClearFiltersVisibility();
    syncFiltersToUrl();
    loadActiveView();
  });

  el.currencyToggle.addEventListener("click", () => {
    state.currency = state.currency === "BRL" ? "USD" : "BRL";
    localStorage.setItem("omatokens_currency", state.currency);
    el.currencyToggle.textContent = state.currency;
    renderCurrentView(state.cache[state.view]);
  });

  const langBtn = document.getElementById("langToggle");
  const syncLang = () => { langBtn.textContent = lang === "pt" ? "PT" : "EN"; };
  syncLang();
  langBtn.addEventListener("click", () => { setLang(lang === "pt" ? "en" : "pt"); syncLang(); syncPriv(); renderCurrentView(state.cache[state.view]); loadActiveView(); });
  startI18n();
  const privBtn = document.getElementById("privacyToggle");
  const syncPriv = () => { privBtn.classList.toggle("active", state.privacy); privBtn.setAttribute("aria-pressed", String(state.privacy)); privBtn.textContent = state.privacy ? T("🙈 Privacy") : T("👁 Visible"); };
  syncPriv();
  privBtn.addEventListener("click", () => {
    state.privacy = !state.privacy;
    state.revealed.clear();
    localStorage.setItem("omatokens_privacy", state.privacy ? "on" : "off");
    syncPriv();
    if (state.filters) populateFilterDropdowns(state.filters);
    renderCurrentView(state.cache[state.view]);
  });
  document.getElementById("exportPngTop").addEventListener("click", () => {
    const svgs = [...el.contentRoot.querySelectorAll("svg.chart-svg")];
    if (!svgs.length) return;
    const svg = svgs.sort((a, b) => b.getBoundingClientRect().width * b.getBoundingClientRect().height - a.getBoundingClientRect().width * a.getBoundingClientRect().height)[0];
    const vb = svg.viewBox.baseVal; const w = vb.width * 2, h = vb.height * 2;
    const clone = svg.cloneNode(true); clone.setAttribute("xmlns", "http://www.w3.org/2000/svg"); clone.setAttribute("width", w); clone.setAttribute("height", h);
    const img = new Image();
    img.onload = () => {
      const c = document.createElement("canvas"); c.width = w; c.height = h; const ctx = c.getContext("2d");
      const bg = getComputedStyle(document.documentElement).getPropertyValue("--bg-card").trim() || "#0b0f14";
      ctx.fillStyle = bg; ctx.fillRect(0, 0, w, h); ctx.drawImage(img, 0, 0, w, h);
      const a = document.createElement("a"); a.download = `omatokens-${state.view}-${Date.now()}.png`; a.href = c.toDataURL("image/png"); a.click();
    };
    img.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(new XMLSerializer().serializeToString(clone));
  });
  el.exportCsvTop.addEventListener("click", () => {
    if (!state.authenticated) return;
    window.location.href = `/api/export.csv?${buildQuery({ anonymize: state.privacy ? "1" : "" })}`;
  });

  el.manualRefreshBtn.addEventListener("click", () => {
    resetCountdown();
    loadHealthAndFilters();
    loadActiveView();
  });

  el.autoRefreshToggle.addEventListener("change", (e) => {
    state.autoRefresh = e.target.checked;
    el.refreshCountdown.textContent = state.autoRefresh ? `${state.countdown}s` : "off";
  });

  el.openSidebarBtn.addEventListener("click", () => el.sidebar.classList.add("open"));
  el.closeSidebarBtn.addEventListener("click", () => el.sidebar.classList.remove("open"));
  el.closeDrawerBtn.addEventListener("click", closeDrawer);
  el.drawerBackdrop.addEventListener("click", closeDrawer);
  document.addEventListener("click", (e) => {
    const mask = e.target.closest(".acct-mask");
    if (!mask || !state.privacy) return;
    const account = mask.dataset.acct;
    if (state.revealed.has(account)) state.revealed.delete(account);
    else state.revealed.add(account);
    renderCurrentView(state.cache[state.view]);
    el.detailDrawer.querySelectorAll(".acct-mask").forEach((node) => {
      node.textContent = acct(node.dataset.acct);
    });
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") closeDrawer();
  });

  // 1s ticker for 30s auto-refresh
  setInterval(() => {
    if (!state.authenticated || !state.autoRefresh) return;
    state.countdown -= 1;
    if (state.countdown <= 0) {
      resetCountdown();
      const ae = document.activeElement;
      const editing = shouldPauseAutoRefresh(ae);
      if (!editing) {
        loadHealthAndFilters();
        loadActiveView();
      }
    } else {
      el.refreshCountdown.textContent = `${state.countdown}s`;
    }
  }, 1000);

  initAuth().then(() => {
    if (state.authenticated) return loadHealthAndFilters().then(loadActiveView);
  });
}

init();
