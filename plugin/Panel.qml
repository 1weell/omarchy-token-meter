import QtQuick
import QtQuick.Controls
import Quickshell
import Quickshell.Io
import qs.Commons
import qs.Ui

// Token Meter: live token totals on the bar, and a tabbed panel of usage
// broken down by Overview, Quotas, and Models (efficiency, price & quota burn).
Panel {
  id: root

  moduleName: "local.token-meter"
  ipcTarget: "local.token-meter"
  manageIpc: false
  implicitWidth: button.implicitWidth
  implicitHeight: button.implicitHeight

  IpcHandler {
    target: root.ipcTarget

    function open(): void { root.open() }
    function close(): void { root.close() }
    function show(): void { root.open() }
    function hide(): void { root.close() }
    function toggle(): void { root.toggle() }
    function accounts(): void {
      root.settingsOpen = false
      root.activeTab = "overview"
      root.accountSwitcherOpen = true
      if (!root.opened) root.open()
      root.accountAction("list", "", "")
    }
    function tab(name: string): void {
      if (name === "overview" || name === "quotas" || name === "models") {
        root.settingsOpen = false
        root.activeTab = name
        if (!root.opened) root.open()
      }
    }
  }

  readonly property string cli: (Quickshell.env("HOME") || "") + "/.local/bin/omatokens"
  readonly property string webCli: (Quickshell.env("HOME") || "") + "/.local/bin/omatokens-web"
  readonly property string iconToken: "\uF1C0"
  readonly property string iconRefresh: "\uF021"
  readonly property string iconCog: "\uF013"
  readonly property string iconBack: "\uF060"
  readonly property string iconChart: "\uF080"
  readonly property color foreground: bar ? bar.foreground : Color.foreground
  readonly property color urgent: bar ? bar.urgent : Color.urgent
  readonly property color accent: Color.accent
  readonly property color dim: Qt.darker(foreground, 1.55)
  readonly property color track: Style.selectedFillFor(foreground, Color.accent)
  readonly property string fontFamily: bar ? bar.fontFamily : Style.font.family

  readonly property int refreshIntervalSec: Util.clamp(Math.round(Number(setting("refreshIntervalSec", 15))), 5, 300)
  property int highTokenThreshold: Util.clamp(Math.round(Number(setting("highTokenThreshold", 50000000))), 100000, 500000000)

  property int customDaysVal: Util.clamp(Math.round(Number(setting("chartCustomDays", 14))), 1, 365)
  property string barLabelMode: {
    var m = String(setting("barLabelMode", "today") || "today")
    if (m === "month" || m === "all" || m === "quota") return m
    return "today"
  }

  property string activeTab: "overview"
  property string modelSortMode: "value"
  property bool showAllTimeline: false
  property bool showAllModels: false
  property string granularity: "week"
  property bool settingsOpen: false
  property bool syncingForce: false
  property real todayTokens: 0
  property real weekTokens: 0
  property real monthTokens: 0
  property real allTokens: 0
  property real rate15mTokens: 0
  property var providers: []
  property var quotas: []
  property var periodData: ({})
  property var chartPoints: []
  property bool healthy: true
  property string periodInflight: ""
  property string chartInflight: ""
  property bool periodPending: false
  property bool chartPending: false
  property string pendingBarMode: ""
  property int pendingCustomDays: 0
  property int pendingHighThreshold: 0
  property string pendingCurrency: ""
  property bool refreshRateAfterConfig: false
  property int configWriteEpoch: 0
  property int nowStartEpoch: 0
  property string displayCurrency: "USD"
  property real usdBrlRate: 5.80
  property var expandedIdleGroups: ({})
  property bool accountSwitcherOpen: false
  property var switchAccounts: []
  property var switchActive: ({})
  property string switchMessage: ""
  property string switchAction: ""

  function accountAction(action, provider, email) {
    if (accountProc.running) return
    switchAction = action
    accountProc.command = ["/usr/bin/python3", root.cli + "-accounts", action]
      .concat(provider ? [provider] : []).concat(email ? [email] : [])
    accountProc.running = true
  }

  // ---- Quota awareness (in-memory only) ----
  property real lastCollectionTs: 0          // epoch seconds, from /api/overview
  property var etaMap: ({})                  // quotaKey -> eta_label
  property bool privacyMode: false
  property string economyFeedback: ""
  property var notifiedKeys: ({})
  property var lastQuotaPct: ({})
  property var notifyQueue: []
  property real nowMs: Date.now()

  readonly property var gem5: {
    var list = Array.isArray(quotas) ? quotas : []
    var bestActive = null
    var bestAny = null
    for (var i = 0; i < list.length; i++) {
      var q = list[i]
      if (!q || String(q.provider || "") !== "agy") continue
      var lbl = String(q.label || "").toLowerCase()
      if (lbl.indexOf("gemini 5-hour") < 0 && lbl.indexOf("session (5-hour)") < 0) continue
      if (q.active === true && (bestActive === null || Number(q.percent || 0) > Number(bestActive.percent || 0))) bestActive = q
      if (bestAny === null || Number(q.percent || 0) > Number(bestAny.percent || 0)) bestAny = q
    }
    return bestActive !== null ? bestActive : bestAny
  }
  readonly property real gem5Pct: gem5 ? Number(gem5.percent || 0) : -1
  readonly property string quotaBarText: gem5 ? ("G5h " + Math.round(gem5Pct * 100) + "%") : ""
  readonly property color barQuotaColor: quotaColor(gem5Pct)
  readonly property bool quotaWarn: gem5Pct >= 0.60

  readonly property var topQuota: {
    var list = Array.isArray(quotas) ? quotas : []
    var bestActive = null
    var bestAny = null
    for (var i = 0; i < list.length; i++) {
      var q = list[i]
      if (!q || !q.resets_in || String(q.resets_in).toLowerCase() === "resetting") continue
      if (q.active === true && (bestActive === null || Number(q.percent || 0) > Number(bestActive.percent || 0))) bestActive = q
      if (bestAny === null || Number(q.percent || 0) > Number(bestAny.percent || 0)) bestAny = q
    }
    var best = bestActive !== null ? bestActive : bestAny
    return (best !== null && Number(best.percent || 0) > 0) ? best : null
  }
  readonly property string countdownText: topQuota
    ? plain(String(topQuota.label || "").replace(/5-hour/i, "5h") + " resets in " + topQuota.resets_in)
    : "No active quota window"

  readonly property int staleMin: lastCollectionTs > 0 ? Math.floor((nowMs / 1000 - lastCollectionTs) / 60) : 0
  readonly property bool isStale: staleMin > 10

  function quotaColor(p) {
    var v = Number(p)
    if (!isFinite(v) || v < 0) return foreground
    if (v >= 0.85) return urgent
    if (v >= 0.60) return accent
    return foreground
  }

  function quotaKey(q) {
    if (!q) return ""
    return String(q.provider || "") + "|" + String(q.account || "") + "|" + String(q.label || "")
  }

  function quotaEta(q) {
    if (!q) return ""
    var e = q.eta_label ? String(q.eta_label) : ""
    if (e === "" && etaMap && etaMap[quotaKey(q)]) e = String(etaMap[quotaKey(q)])
    return e
  }

  function applyOverview(text) {
    var d = parseJsonObject(text)
    if (!d || d.status !== "ok") return
    var ts = Number(d.last_collection_ts)
    if (isFinite(ts) && ts > 0) lastCollectionTs = ts
    var m = {}
    var list = Array.isArray(d.quotas) ? d.quotas : []
    for (var i = 0; i < list.length; i++) {
      if (list[i] && list[i].eta_label) m[quotaKey(list[i])] = String(list[i].eta_label)
    }
    etaMap = m
  }

  function checkQuotaAlerts() {
    var list = Array.isArray(quotas) ? quotas : []
    var seen = Object.assign({}, notifiedKeys)
    var lp = Object.assign({}, lastQuotaPct)
    for (var i = 0; i < list.length; i++) {
      var q = list[i]
      if (!q || q.active !== true) continue
      var key = quotaKey(q)
      var pct = Number(q.percent || 0)
      if (!isFinite(pct)) continue
      var prev = lp[key]
      if (prev !== undefined && pct < prev - 0.05) {
        delete seen[key + "@70"]
        delete seen[key + "@85"]
      }
      lp[key] = pct
      var thr = pct >= 0.85 ? 85 : (pct >= 0.70 ? 70 : 0)
      if (thr === 0 || seen[key + "@" + thr]) continue
      seen[key + "@70"] = true
      if (thr === 85) seen[key + "@85"] = true
      var who = isGenericAccount(q.account) ? "" : (" (" + (shortAccount(q.account).slice(0, 3) + "•••") + ")")
      notifyQueue.push([
        "Token Meter: quota at " + thr + "%",
        plain(String(q.label || "") + " · " + String(q.provider || "") + who + " — "
          + (pct * 100).toFixed(1) + "% used"
          + (q.resets_in ? ", resets in " + q.resets_in : "")),
        thr >= 85 ? "critical" : "normal"
      ])
    }
    notifiedKeys = seen
    lastQuotaPct = lp
    runNotify()
  }

  function runNotify() {
    if (notifyProc.running || notifyQueue.length === 0) return
    var n = notifyQueue.shift()
    notifyProc.command = ["notify-send", "-a", "Token Meter", "-u", n[2], n[0], n[1]]
    notifyProc.running = true
  }

  function copyEconomy() {
    if (ecoProc.running) return
    ecoProc.running = true
  }

  readonly property bool verticalBar: bar ? bar.vertical : false
  readonly property bool highUsage: todayTokens >= highTokenThreshold

  readonly property string barText: {
    if (!healthy) return iconToken + " --"
    if (barLabelMode === "quota") return iconToken + " " + (quotaBarText !== "" ? quotaBarText : "--")
    var val = todayTokens
    if (barLabelMode === "month") val = monthTokens
    else if (barLabelMode === "all") val = allTokens
    return iconToken + " " + formatTokens(val) + (quotaBarText !== "" ? (" · " + quotaBarText) : "")
  }

  readonly property string tooltipText: {
    var lines = []
    if (gem5) {
      var g = "Gemini 5h: " + (gem5Pct * 100).toFixed(1) + "%"
      if (gem5.resets_in) g += " · resets in " + gem5.resets_in
      lines.push(g)
      var ge = quotaEta(gem5)
      if (ge !== "") lines.push("Exhaustion ETA: " + ge)
    }
    if (isStale) lines.push("⚠ stale " + staleMin + "m (no recent collection)")
    lines = lines.concat([
      "Tokens Today: " + formatTokens(todayTokens),
      "This Week: " + formatTokens(weekTokens),
      "This Month: " + formatTokens(monthTokens),
      "All-Time: " + formatTokens(allTokens)
    ])
    for (var i = 0; i < providers.length; i++) {
      var p = providers[i]
      if (p.balance_remaining !== null && p.balance_remaining !== undefined) {
        lines.push(p.name + ": " + formatCurrency(p.balance_remaining, 2) + " left")
      }
    }
    lines.push("Right-click bar to cycle Today / Month / All / Quota")
    return lines.join("\n")
  }

  function plain(s) {
    return String(s || "").replace(/[<>]/g, "")
  }

  function formatTokens(n) {
    if (privacyMode) return "•••"
    var v = Number(n)
    if (!isFinite(v) || v <= 0) return "0"
    if (v >= 1e9) return (v / 1e9).toFixed(2) + "B"
    if (v >= 1e6) return (v / 1e6).toFixed(1) + "M"
    if (v >= 1e3) return (v / 1e3).toFixed(1) + "K"
    return String(Math.round(v))
  }

  function formatExact(n) {
    if (privacyMode) return "•••"
    var v = Math.round(Number(n) || 0)
    return v.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",")
  }

  function formatCurrency(usd, decimals) {
    if (privacyMode) return "•••"
    var v = Number(usd)
    if (!isFinite(v)) v = 0
    var d = (decimals === undefined || decimals === null) ? 2 : decimals
    if (displayCurrency === "BRL") return "R$" + (v * usdBrlRate).toFixed(d)
    return "$" + v.toFixed(d)
  }

  function efficiencyTag(m) {
    if (!m) return ""
    var lbl = String(m.efficiency_label || "").trim()
    if (lbl !== "") return lbl
    var t = String(m.efficiency_tier || "")
    if (t === "high") return "Eco"
    if (t === "medium") return "Balanced"
    if (t === "low") return "Heavy"
    return ""
  }

  function efficiencyColor(tier) {
    var t = String(tier || "")
    if (t === "high") return root.accent
    if (t === "low") return root.urgent
    return root.foreground
  }

  function efficiencyBadgeBg(tier) {
    var t = String(tier || "")
    if (t === "high") return Qt.rgba(root.accent.r, root.accent.g, root.accent.b, 0.18)
    if (t === "low") return Qt.rgba(root.urgent.r, root.urgent.g, root.urgent.b, 0.18)
    return root.track
  }

  function formatQuotaBurn(m) {
    if (!m) return ""
    if (m.quota_pct_per_m !== undefined && m.quota_pct_per_m !== null && isFinite(Number(m.quota_pct_per_m))) {
      var qp = Number(m.quota_pct_per_m)
      if (qp > 0) {
        return (qp >= 1 ? qp.toFixed(1) : qp.toFixed(2)) + "%/1M"
      }
    }
    if (m.tokens_per_1pct !== undefined && m.tokens_per_1pct !== null && isFinite(Number(m.tokens_per_1pct))) {
      var tp = Number(m.tokens_per_1pct)
      if (tp > 0) return formatTokens(tp) + "/1%"
    }
    return ""
  }

  function modelMetricsLine(m) {
    if (!m) return ""
    var parts = []
    if (m.cost_per_m !== undefined && m.cost_per_m !== null && isFinite(Number(m.cost_per_m))) {
      var cpm = Number(m.cost_per_m)
      var cpmShown = displayCurrency === "BRL" ? (cpm * usdBrlRate) : cpm
      parts.push(formatCurrency(cpm, cpmShown < 0.1 ? 3 : 2) + "/1M")
    }
    if (m.cost_per_task_usd !== undefined && m.cost_per_task_usd !== null && isFinite(Number(m.cost_per_task_usd))) {
      var cpt = Number(m.cost_per_task_usd)
      var cptShown = displayCurrency === "BRL" ? (cpt * usdBrlRate) : cpt
      if (cpt > 0) parts.push("~" + formatCurrency(cpt, cptShown < 0.1 ? 3 : 2) + "/task")
    }
    var qb = formatQuotaBurn(m)
    if (qb !== "") parts.push(qb + " quota")
    if (m.cache_hit_pct !== undefined && m.cache_hit_pct !== null && isFinite(Number(m.cache_hit_pct))) {
      parts.push(Math.round(Number(m.cache_hit_pct)) + "% cache")
    }
    if (parts.length === 0) return plain(m.provider)
    return plain(parts.join(" · "))
  }

  function modelSpendText(m) {
    if (!m) return ""
    var tok = formatTokens(m.total_tokens)
    if (m.est_api_usd !== undefined && m.est_api_usd !== null) {
      var usd = Number(m.est_api_usd)
      if (isFinite(usd) && usd > 0) {
        var shown = displayCurrency === "BRL" ? (usd * usdBrlRate) : usd
        return plain(tok + " · ~" + formatCurrency(usd, shown >= 100 ? 0 : 2))
      }
    }
    return plain(tok)
  }

  function modelScoreRatio(m) {
    if (!m) return 0
    if (m.efficiency_score !== undefined && m.efficiency_score !== null && isFinite(Number(m.efficiency_score))) {
      return Math.max(0.05, Math.min(1, Number(m.efficiency_score) / 100))
    }
    var t = String(m.efficiency_tier || "")
    if (t === "high") return 0.85
    if (t === "medium") return 0.55
    if (t === "low") return 0.25
    return 0.5
  }

  function modelTooltipText(m) {
    if (!m) return ""
    var tag = efficiencyTag(m)
    var rankStr = (m.efficiency_rank !== undefined && m.efficiency_rank !== null) ? ("#" + m.efficiency_rank + " ") : ""
    var lines = [
      rankStr + String(m.provider || "") + " / " + String(m.model || "") + (tag !== "" ? (" [" + tag + "]") : "")
    ]
    if (m.recommended_for) {
      lines.push("Best for: " + String(m.recommended_for))
    }
    if (m.efficiency_score !== undefined && m.efficiency_score !== null && isFinite(Number(m.efficiency_score))) {
      lines.push("Efficiency score: " + Math.round(Number(m.efficiency_score)) + "/100")
    }
    var rateParts = []
    if (m.cost_per_m !== undefined && m.cost_per_m !== null && isFinite(Number(m.cost_per_m))) {
      rateParts.push("Price: " + formatCurrency(m.cost_per_m, 3) + "/1M")
    }
    if (m.cost_per_task_usd !== undefined && m.cost_per_task_usd !== null && isFinite(Number(m.cost_per_task_usd))) {
      rateParts.push("Est task (200K): ~" + formatCurrency(m.cost_per_task_usd, 3))
    }
    if (rateParts.length > 0) lines.push(rateParts.join(" | "))
    var quotaParts = []
    var qb = formatQuotaBurn(m)
    if (qb !== "") quotaParts.push("Quota burn: " + qb)
    if (m.tokens_per_1pct !== undefined && m.tokens_per_1pct !== null && isFinite(Number(m.tokens_per_1pct))) {
      quotaParts.push(formatTokens(m.tokens_per_1pct) + " tok/1%")
    }
    if (m.quota_label) quotaParts.push("Bucket: " + String(m.quota_label))
    if (quotaParts.length > 0) lines.push(quotaParts.join(" · "))
    var hasUsd = m.est_api_usd !== undefined && m.est_api_usd !== null && isFinite(Number(m.est_api_usd))
    lines.push(
      "Period total: " + formatExact(m.total_tokens)
      + (hasUsd ? (" (~" + formatCurrency(m.est_api_usd, 2) + " API equiv)") : "")
    )
    if (m.cache_hit_pct !== undefined && m.cache_hit_pct !== null && isFinite(Number(m.cache_hit_pct))) {
      lines.push("Cache Hit: " + Number(m.cache_hit_pct).toFixed(1) + "%")
    }
    var hasSplit = (m.input_tokens !== undefined && m.input_tokens !== null)
      || (m.output_tokens !== undefined && m.output_tokens !== null)
    if (hasSplit) {
      lines.push("In: " + formatExact(m.input_tokens) + " | Out: " + formatExact(m.output_tokens))
    }
    if (m.cache_read_tokens !== undefined && m.cache_read_tokens !== null) {
      lines.push("Cache Read: " + formatExact(m.cache_read_tokens))
    }
    return plain(lines.join("\n"))
  }

  function shortAccount(acct) {
    var s = String(acct || "").trim()
    var at = s.indexOf("@")
    if (at > 0) return s.slice(0, at)
    return s
  }

  // Privacy: account names are masked (first 3 chars) until clicked.
  property var revealedAccts: ({})

  function isGenericAccount(acct) {
    var low = String(acct || "").trim().toLowerCase()
    return low === "" || low === "default" || low === "prepaid"
  }

  function isRevealed(acct) {
    return !privacyMode && revealedAccts[String(acct || "")] === true
  }

  function toggleAccount(acct) {
    if (privacyMode) return
    var key = String(acct || "")
    var next = {}
    for (var k in revealedAccts) next[k] = revealedAccts[k]
    if (next[key] === true) delete next[key]
    else next[key] = true
    revealedAccts = next
  }

  // Display name: "•••" in privacyMode, "pau•••" when hidden, local part when revealed.
  function maskAccount(acct) {
    var s = String(acct || "").trim()
    if (isGenericAccount(s)) return s
    if (privacyMode) return "•••"
    var local = shortAccount(s)
    if (isRevealed(s)) return local
    return local.slice(0, 3) + "•••"
  }

  // Tooltip name: never leaks the address unless revealed.
  function tipAccount(acct) {
    var s = String(acct || "").trim()
    if (isGenericAccount(s)) return s
    return isRevealed(s) ? s : maskAccount(s)
  }

  function shortQuotaWindow(lbl) {
    var s = String(lbl || "").trim()
    var low = s.toLowerCase()
    if (low === "session (5-hour)" || low === "5-hour") return "5h"
    if (low === "weekly (7-day)" || low === "7-day" || low === "weekly") return "7d"
    if (low === "daily" || low.indexOf("daily") === 0) return "1d"
    if (low === "monthly" || low.indexOf("monthly") === 0) return "30d"
    if (low === "all-time" || low === "all time") return "All"
    if (low.indexOf("gemini") === 0) {
      if (low.indexOf("argon") >= 0) return "Argon 7d"
      if (low.indexOf("5-hour") >= 0 || low.indexOf("5h") >= 0) return "Gem 5h"
      if (low.indexOf("week") >= 0 || low.indexOf("7-day") >= 0) return "Gem 7d"
    }
    if (low.indexOf("claude") === 0) {
      if (low.indexOf("5-hour") >= 0 || low.indexOf("5h") >= 0) return "C/G 5h"
      if (low.indexOf("week") >= 0 || low.indexOf("7-day") >= 0) return "C/G 7d"
    }
    return s
      .replace(/\s*\(5-hour\)/i, " 5h")
      .replace(/\s*\(7-day\)/i, " 7d")
      .replace(/5-hour/i, "5h")
      .replace(/weekly/i, "7d")
      .trim()
  }

  function parseJsonObject(text) {
    try {
      var obj = JSON.parse(String(text || ""))
      return (obj && typeof obj === "object") ? obj : null
    } catch (e) {
      return null
    }
  }

  function flushConfigSave() {
    if (configSaveProc.running) return
    var cmd = ["/usr/bin/python3", cli, "config"]
    var hasArgs = false
    if (pendingBarMode !== "") {
      cmd.push("--bar-mode", pendingBarMode)
      pendingBarMode = ""
      hasArgs = true
    }
    if (pendingCustomDays > 0) {
      cmd.push("--custom-days", String(pendingCustomDays))
      pendingCustomDays = 0
      hasArgs = true
    }
    if (pendingHighThreshold > 0) {
      cmd.push("--high-threshold", String(pendingHighThreshold))
      pendingHighThreshold = 0
      hasArgs = true
    }
    if (pendingCurrency !== "") {
      cmd.push("--currency", pendingCurrency)
      pendingCurrency = ""
      hasArgs = true
    }
    if (!hasArgs) return
    configSaveProc.command = cmd
    configSaveProc.running = true
  }

  function setBarMode(mode) {
    if (mode !== "today" && mode !== "month" && mode !== "all" && mode !== "quota") return
    barLabelMode = mode
    // "quota" is a local-only bar view (the CLI config only knows today/month/all).
    if (mode === "quota") return
    configWriteEpoch += 1
    pendingBarMode = mode
    flushConfigSave()
  }

  function setCustomDays(days) {
    var clamped = Util.clamp(Math.round(Number(days)), 1, 365)
    customDaysVal = clamped
    configWriteEpoch += 1
    pendingCustomDays = clamped
    flushConfigSave()
    if (granularity === "custom") {
      var copy = Object.assign({}, periodData)
      delete copy["custom"]
      periodData = copy
      refreshPanelData()
    }
  }

  function setHighThreshold(val) {
    var clamped = Util.clamp(Math.round(Number(val)), 100000, 500000000)
    highTokenThreshold = clamped
    configWriteEpoch += 1
    pendingHighThreshold = clamped
    flushConfigSave()
  }

  function toggleCurrency() {
    var next = (displayCurrency === "BRL") ? "USD" : "BRL"
    displayCurrency = next
    configWriteEpoch += 1
    pendingCurrency = next
    if (next === "BRL") refreshRateAfterConfig = true
    flushConfigSave()
  }

  function toggleIdleGroup(key) {
    var copy = Object.assign({}, expandedIdleGroups)
    copy[key] = !copy[key]
    expandedIdleGroups = copy
  }

  function cycleBarLabel() {
    var modes = ["today", "month", "all", "quota"]
    var idx = modes.indexOf(barLabelMode)
    setBarMode(modes[(idx + 1) % modes.length])
  }

  function cycleTab(dir) {
    var order = ["overview", "quotas", "models"]
    var idx = order.indexOf(activeTab)
    if (idx < 0) idx = 0
    var nextIdx = (idx + (dir > 0 ? 1 : -1) + order.length) % order.length
    activeTab = order[nextIdx]
  }

  function cycleGranularity(dx) {
    var order = ["day", "week", "month", "year", "custom"]
    var idx = order.indexOf(granularity)
    if (idx < 0) idx = 1
    var nextIdx = (idx + (dx > 0 ? 1 : -1) + order.length) % order.length
    selectGranularity(order[nextIdx])
  }

  function selectGranularity(g) {
    if (granularity === g && periodData[g]) return
    granularity = g
    showAllTimeline = false
    refreshPanelData()
  }

  function spanSecondsFor(g) {
    if (g === "day") return 24 * 3600
    if (g === "week") return 7 * 86400
    if (g === "month") return 31 * 86400
    if (g === "year") return 365 * 86400
    return customDaysVal * 86400
  }

  function pollNow() {
    if (nowProc.running) return
    nowStartEpoch = configWriteEpoch
    nowProc.running = true
    if (!overviewProc.running) overviewProc.running = true
  }

  function forceSyncNow() {
    if (forceSyncProc.running) return
    syncingForce = true
    forceSyncProc.running = true
  }

  function openAnalytics() {
    if (analyticsProc.running) return
    analyticsProc.running = true
  }

  function startPeriodFetch() {
    periodInflight = granularity
    var cmd = ["/usr/bin/python3", cli, granularity, "--json"]
    if (granularity === "custom") cmd = ["/usr/bin/python3", cli, "custom", "--days", String(customDaysVal), "--json"]
    periodProc.command = cmd
    periodProc.running = true
  }

  function startChartFetch() {
    chartInflight = granularity
    chartProc.command = ["/usr/bin/python3", cli, "chart", "--period", granularity, "--days", String(customDaysVal), "--json"]
    chartProc.running = true
  }

  function refreshPanelData() {
    if (periodProc.running) periodPending = true
    else startPeriodFetch()

    if (chartProc.running) chartPending = true
    else startChartFetch()
  }

  function applyNow(text) {
    var data = parseJsonObject(text)
    if (!data || data.status !== "ok") {
      healthy = false
      return
    }
    healthy = true
    nowMs = Date.now()
    var syncTs = Number(data.last_sync_ts)
    if (isFinite(syncTs) && syncTs > 0) lastCollectionTs = syncTs
    todayTokens = Number(data.today_tokens || 0)
    weekTokens = Number(data.week_tokens || 0)
    monthTokens = Number(data.month_tokens || 0)
    allTokens = Number(data.all_tokens || 0)
    rate15mTokens = Number(data.rate_15m_tokens || 0)
    providers = Array.isArray(data.providers) ? data.providers : []
    quotas = Array.isArray(data.quotas) ? data.quotas : []
    checkQuotaAlerts()
    if (data.usd_brl !== undefined && data.usd_brl !== null) {
      var rate = Number(data.usd_brl)
      if (isFinite(rate) && rate > 0) usdBrlRate = rate
    }
    if (nowStartEpoch === configWriteEpoch && !configSaveProc.running && pendingBarMode === "" && pendingCustomDays <= 0 && pendingHighThreshold <= 0 && pendingCurrency === "") {
      var m = String(data.bar_label_mode || "")
      if ((m === "today" || m === "month" || m === "all" || m === "quota") && barLabelMode !== m) barLabelMode = m
      if (data.currency === "USD" || data.currency === "BRL") displayCurrency = data.currency
      if (data.custom_days !== undefined && data.custom_days !== null) {
        var cd = Number(data.custom_days)
        if (isFinite(cd) && cd >= 1 && cd <= 365) {
          var newDays = Util.clamp(Math.round(cd), 1, 365)
          if (newDays !== customDaysVal) {
            customDaysVal = newDays
            var pcopy = Object.assign({}, periodData)
            delete pcopy["custom"]
            periodData = pcopy
            if (opened && granularity === "custom") refreshPanelData()
          }
        }
      }
      if (data.high_token_threshold !== undefined && data.high_token_threshold !== null) {
        var ht = Number(data.high_token_threshold)
        if (isFinite(ht) && ht > 0) {
          var clampedHt = Util.clamp(Math.round(ht), 100000, 500000000)
          if (clampedHt !== highTokenThreshold) highTokenThreshold = clampedHt
        }
      }
    }
  }

  function applyPeriod(text) {
    var data = parseJsonObject(text)
    if (!data || data.status !== "ok") return
    var g = String(data.period || periodInflight || granularity)
    var copy = Object.assign({}, periodData)
    copy[g] = data
    periodData = copy
    if (Array.isArray(data.quotas)) quotas = data.quotas
  }

  function applyChart(text) {
    var data = parseJsonObject(text)
    if (!data || data.status !== "ok" || !Array.isArray(data.points)) return
    var g = String(data.period || chartInflight || "")
    if (g !== "" && g !== granularity) return
    chartPoints = data.points
  }

  onOpenedChanged: {
    if (opened) {
      nowMs = Date.now()
      settingsOpen = false
      pollNow()
      refreshPanelData()
      if (accountSwitcherOpen) accountAction("list", "", "")
      Qt.callLater(function() { if (keyCatcher) keyCatcher.forceActiveFocus() })
    }
  }

  Timer {
    interval: root.refreshIntervalSec * 1000
    running: true
    repeat: true
    triggeredOnStart: true
    onTriggered: root.pollNow()
  }

  Timer {
    interval: Math.max(root.refreshIntervalSec, 15) * 1000
    running: root.opened
    repeat: true
    onTriggered: root.refreshPanelData()
  }

  Process {
    id: accountProc
    stdout: StdioCollector {
      waitForEnd: true
      onStreamFinished: {
        try {
          var result = JSON.parse(text)
          if (root.switchAction === "list" && result.ok) {
            root.switchAccounts = result.accounts || []
            root.switchActive = result.active || ({})
          } else root.switchMessage = result.message || "Erro ao trocar conta"
        } catch (e) { root.switchMessage = "Erro ao ler resultado da troca" }
      }
    }
    onExited: function(code) {
      if (root.switchAction !== "list" && code === 0) {
        Qt.callLater(function() {
          root.pollNow()
          root.refreshPanelData()
          root.accountAction("list", "", "")
        })
      }
    }
  }

  Process {
    id: nowProc
    command: ["/usr/bin/python3", root.cli, "now", "--json"]
    stdout: StdioCollector {
      waitForEnd: true
      onStreamFinished: root.applyNow(text)
    }
    onExited: function(code) { if (code !== 0) root.healthy = false }
  }

  Timer {
    interval: 30000
    running: true
    repeat: true
    onTriggered: root.nowMs = Date.now()
  }

  Timer {
    id: ecoFeedbackTimer
    interval: 2000
    repeat: false
    onTriggered: root.economyFeedback = ""
  }

  Process {
    id: overviewProc
    command: ["curl", "-sf", "--max-time", "4", "http://127.0.0.1:8765/api/overview"]
    stdout: StdioCollector {
      waitForEnd: true
      onStreamFinished: root.applyOverview(text)
    }
  }

  Process {
    id: notifyProc
    onExited: function() { Qt.callLater(root.runNotify) }
  }

  Process {
    id: ecoProc
    command: ["/bin/sh", "-c", "printf %s \"$1\" | wl-copy", "sh", "agy --model gemini-3.8-flash-high"]
    onExited: function(code) {
      root.economyFeedback = code === 0 ? "copied" : "copy failed"
      ecoFeedbackTimer.restart()
    }
  }

  Process {
    id: forceSyncProc
    command: ["/usr/bin/python3", root.cli, "sync", "--force"]
    onExited: function() {
      root.syncingForce = false
      root.pollNow()
      root.refreshPanelData()
    }
  }

  Process {
    id: periodProc
    stdout: StdioCollector {
      waitForEnd: true
      onStreamFinished: root.applyPeriod(text)
    }
    onExited: function(code) {
      if (code !== 0) console.warn("token-meter: periodProc exited with code", code)
      if (root.periodPending) {
        Qt.callLater(function() {
          if (!periodProc.running && root.periodPending) {
            root.periodPending = false
            root.startPeriodFetch()
          }
        })
      }
    }
  }

  Process {
    id: chartProc
    stdout: StdioCollector {
      waitForEnd: true
      onStreamFinished: root.applyChart(text)
    }
    onExited: function(code) {
      if (code !== 0) console.warn("token-meter: chartProc exited with code", code)
      if (root.chartPending) {
        Qt.callLater(function() {
          if (!chartProc.running && root.chartPending) {
            root.chartPending = false
            root.startChartFetch()
          }
        })
      }
    }
  }

  Process {
    id: configSaveProc
    onExited: function(code) {
      if (code !== 0) console.warn("token-meter: configSaveProc exited with code", code)
      Qt.callLater(function() {
        root.flushConfigSave()
        if (!configSaveProc.running && root.refreshRateAfterConfig) {
          root.refreshRateAfterConfig = false
          root.pollNow()
        }
      })
    }
  }

  Process {
    id: analyticsProc
    command: [
      "/bin/sh", "-c",
      "if ! curl -sf --max-time 1 http://127.0.0.1:8765/api/health >/dev/null 2>&1; then " +
      "nohup /usr/bin/python3 \"$1\" </dev/null >/dev/null 2>&1 & " +
      "i=0; while [ $i -lt 30 ]; do curl -sf --max-time 1 http://127.0.0.1:8765/api/health >/dev/null 2>&1 && break; sleep 0.1; i=$((i+1)); done; " +
      "fi; " +
      "xdg-open http://127.0.0.1:8765 </dev/null >/dev/null 2>&1 &",
      "sh", root.webCli
    ]
    onExited: function(code) {
      if (code !== 0) console.warn("token-meter: analyticsProc exited with code", code)
    }
  }

  WidgetButton {
    id: button
    anchors.fill: parent
    bar: root.bar
    text: root.verticalBar ? root.iconToken : root.plain(root.barText)
    labelVisible: true
    hasVisualContent: true
    dimmed: !root.healthy
    active: root.highUsage
    useActiveColor: root.highUsage
    foreground: (root.quotaWarn && root.healthy) ? root.barQuotaColor : (root.highUsage ? root.urgent : root.foreground)
    tooltipText: root.plain(root.tooltipText)
    horizontalMargin: 8.75
    verticalPadding: 8.75

    onPressed: function(b) {
      if (b === Qt.RightButton) root.cycleBarLabel()
      else root.toggle()
    }
  }

  KeyboardPanel {
    id: panel
    anchorItem: button
    owner: root
    bar: root.bar
    open: root.opened
    focusTarget: keyCatcher
    contentWidth: panel.fittedContentWidth(Style.space(480))
    contentHeight: panel.fittedContentHeight(column.implicitHeight, Style.space(760))

    PanelKeyCatcher {
      id: keyCatcher
      anchors.fill: parent
      onMoveRequested: function(dx, dy) {
        if (root.settingsOpen) return
        if (dy !== 0) root.cycleTab(dy)
        else if (dx !== 0 && root.activeTab !== "quotas") root.cycleGranularity(dx)
      }
      onActivateRequested: root.forceSyncNow()
      onCloseRequested: {
        if (root.settingsOpen) root.settingsOpen = false
        else root.close()
      }
      onTabRequested: function(direction) { root.switchPanel(direction) }

      Flickable {
        id: panelFlick
        anchors.fill: parent
        contentWidth: width
        contentHeight: column.implicitHeight
        clip: true
        boundsBehavior: Flickable.StopAtBounds
        flickableDirection: Flickable.VerticalFlick
        interactive: contentHeight > height
        ScrollBar.vertical: ScrollBar { policy: ScrollBar.AsNeeded }

        Column {
          id: column
          width: parent.width
          spacing: Style.space(10)

        readonly property bool hasPeriod: root.periodData[root.granularity] !== undefined
        readonly property var curPeriod: root.periodData[root.granularity] || ({})
        readonly property var curAccounts: Array.isArray(curPeriod.accounts) ? curPeriod.accounts : []
        readonly property var curBuckets: Array.isArray(curPeriod.buckets) ? curPeriod.buckets : []
        readonly property var curModels: Array.isArray(curPeriod.models) ? curPeriod.models : []
        readonly property real periodTotal: Number(curPeriod.total_tokens || 0)
        readonly property real periodUsd: Number(curPeriod.est_api_usd || 0)

        readonly property var visibleBuckets: {
          if (root.showAllTimeline || curBuckets.length <= 7) return curBuckets
          return curBuckets.slice(curBuckets.length - 7)
        }

        readonly property var sortedModels: {
          var arr = curModels.slice()
          if (root.modelSortMode === "value") {
            arr.sort(function(a, b) {
              var ra = (a.efficiency_rank !== undefined && a.efficiency_rank !== null) ? Number(a.efficiency_rank) : 999
              var rb = (b.efficiency_rank !== undefined && b.efficiency_rank !== null) ? Number(b.efficiency_rank) : 999
              if (ra !== rb) return ra - rb
              var sa = Number(a.efficiency_score || 0)
              var sb = Number(b.efficiency_score || 0)
              if (sa !== sb) return sb - sa
              return Number(a.cost_per_m || 999) - Number(b.cost_per_m || 999)
            })
          } else if (root.modelSortMode === "price") {
            arr.sort(function(a, b) {
              var ca = Number(a.cost_per_m !== undefined && a.cost_per_m !== null ? a.cost_per_m : 999)
              var cb = Number(b.cost_per_m !== undefined && b.cost_per_m !== null ? b.cost_per_m : 999)
              if (ca !== cb) return ca - cb
              return Number(b.total_tokens || 0) - Number(a.total_tokens || 0)
            })
          } else {
            arr.sort(function(a, b) {
              return Number(b.total_tokens || 0) - Number(a.total_tokens || 0)
            })
          }
          return arr
        }

        readonly property var visibleModels: {
          if (root.showAllModels || sortedModels.length <= 6) return sortedModels
          return sortedModels.slice(0, 6)
        }

        readonly property var bestModel: {
          if (curModels.length === 0) return null
          var best = curModels[0]
          for (var i = 1; i < curModels.length; i++) {
            var m = curModels[i]
            var rm = (m.efficiency_rank !== undefined && m.efficiency_rank !== null) ? Number(m.efficiency_rank) : 999
            var rb = (best.efficiency_rank !== undefined && best.efficiency_rank !== null) ? Number(best.efficiency_rank) : 999
            if (rm < rb) {
              best = m
            } else if (rm === rb) {
              if (Number(m.efficiency_score || 0) > Number(best.efficiency_score || 0)) best = m
            }
          }
          return best
        }

        readonly property real maxAccountTok: {
          var m = 1
          for (var i = 0; i < curAccounts.length; i++) {
            var t = Number(curAccounts[i].total_tokens || 0)
            if (t > m) m = t
          }
          return m
        }
        readonly property real maxBucketTok: {
          var m = 1
          for (var i = 0; i < curBuckets.length; i++) {
            var t = Number(curBuckets[i].tokens || 0)
            if (t > m) m = t
          }
          return m
        }
        readonly property var idleAccounts: {
          var out = []
          for (var i = 0; i < curAccounts.length; i++) {
            if (Number(curAccounts[i].total_tokens || 0) <= 0) out.push(curAccounts[i])
          }
          return out
        }
        readonly property var busyAccounts: {
          var out = []
          for (var i = 0; i < curAccounts.length; i++) {
            if (Number(curAccounts[i].total_tokens || 0) > 0) out.push(curAccounts[i])
          }
          return out
        }
        readonly property bool idleAccountsOpen: !!root.expandedIdleGroups["__accounts__"]
        readonly property var visibleAccounts: (idleAccountsOpen || busyAccounts.length === 0) ? curAccounts : busyAccounts
        readonly property var argonQuotas: {
          var list = Array.isArray(root.quotas) ? root.quotas : []
          var out = []
          for (var i = 0; i < list.length; i++) {
            if (list[i] && String(list[i].label || "").toLowerCase().indexOf("argon") >= 0) out.push(list[i])
          }
          out.sort(function(a, b) { return Number(b.percent || 0) - Number(a.percent || 0) })
          return out
        }
        readonly property var quotaGroups: {
          var list = Array.isArray(root.quotas) ? root.quotas : []
          var order = []
          var map = {}
          for (var i = 0; i < list.length; i++) {
            var q = list[i]
            if (!q) continue
            var prov = String(q.provider || "")
            var acct = String(q.account || "default")
            var key = prov + "::" + acct
            if (!map[key]) {
              map[key] = { key: key, provider: prov, account: acct, active: false, activeItems: [], idleItems: [] }
              order.push(map[key])
            }
            if (q.active === true) map[key].active = true
            if (Number(q.percent || 0) > 0.0001) map[key].activeItems.push(q)
            else map[key].idleItems.push(q)
          }
          for (var j = 0; j < order.length; j++) {
            var g = order[j]
            if (g.activeItems.length === 0) {
              g.visibleItems = g.idleItems
              g.hiddenIdleCount = 0
              g.expanded = false
            } else {
              var expanded = !!root.expandedIdleGroups[g.key]
              g.visibleItems = expanded ? g.activeItems.concat(g.idleItems) : g.activeItems
              g.hiddenIdleCount = g.idleItems.length
              g.expanded = expanded
            }
          }
          return order
        }

        // ---------- Hero ----------
        Item {
          width: parent.width
          implicitHeight: heroCol.implicitHeight

          Column {
            id: heroCol
            anchors.left: parent.left
            anchors.right: actionRow.left
            anchors.rightMargin: Style.space(8)
            spacing: Style.space(3)

            Row {
              id: heroTitleRow
              width: parent.width
              spacing: Style.space(6)

              Text {
                textFormat: Text.PlainText
                text: root.settingsOpen
                  ? "TOKEN METER · SETTINGS"
                  : ("TOKEN METER · " + (root.granularity === "custom" ? (root.customDaysVal + "D") : root.granularity.toUpperCase()))
                color: root.dim
                font.family: root.fontFamily
                font.pixelSize: Style.font.caption
                font.bold: true
                elide: Text.ElideRight
                width: Math.min(implicitWidth, Math.max(0, heroTitleRow.width - (heroRatePill.visible ? heroRatePill.width + heroTitleRow.spacing : 0)))
                anchors.verticalCenter: parent.verticalCenter
              }

              Rectangle {
                id: heroRatePill
                visible: !root.settingsOpen && root.rate15mTokens > 0
                radius: Style.space(4)
                color: Qt.rgba(root.accent.r, root.accent.g, root.accent.b, 0.16)
                width: rateTxt.implicitWidth + Style.space(8)
                height: rateTxt.implicitHeight + Style.space(2)
                anchors.verticalCenter: parent.verticalCenter

                Text {
                  id: rateTxt
                  anchors.centerIn: parent
                  textFormat: Text.PlainText
                  text: "+" + root.formatTokens(root.rate15mTokens) + "/15m"
                  color: root.accent
                  font.family: root.fontFamily
                  font.pixelSize: Math.max(9, Style.font.caption - 1)
                  font.bold: true
                }
              }
            }

            Text {
              textFormat: Text.PlainText
              text: {
                if (column.hasPeriod) return root.formatTokens(column.periodTotal) + " tokens"
                if (root.granularity === "day") return root.formatTokens(root.todayTokens) + " tokens"
                if (root.granularity === "week") return root.formatTokens(root.weekTokens) + " tokens"
                if (root.granularity === "month") return root.formatTokens(root.monthTokens) + " tokens"
                return "-- tokens"
              }
              color: root.foreground
              font.family: root.fontFamily
              font.pixelSize: Style.font.h1 || 22
              font.bold: true
              elide: Text.ElideRight
              width: parent.width
            }

            Item {
              id: heroCostBox
              visible: !root.settingsOpen && column.hasPeriod && column.periodUsd > 0
              width: parent.width
              implicitHeight: visible ? heroCostRow.implicitHeight : 0

              Row {
                id: heroCostRow
                spacing: Style.space(6)

                Text {
                  id: heroCostTxt
                  textFormat: Text.PlainText
                  text: "~" + root.formatCurrency(column.periodUsd, 2) + " API equiv"
                  color: heroValMouse.containsMouse ? root.accent : root.foreground
                  font.family: root.fontFamily
                  font.pixelSize: Style.font.body
                  font.bold: true
                  anchors.verticalCenter: parent.verticalCenter
                }

                Rectangle {
                  id: currBadge
                  radius: Style.space(4)
                  color: heroValMouse.containsMouse ? root.accent : root.track
                  width: currTxt.implicitWidth + Style.space(8)
                  height: currTxt.implicitHeight + Style.space(4)
                  anchors.verticalCenter: parent.verticalCenter

                  Text {
                    id: currTxt
                    anchors.centerIn: parent
                    textFormat: Text.PlainText
                    text: root.displayCurrency
                    color: heroValMouse.containsMouse ? Color.background : root.dim
                    font.family: root.fontFamily
                    font.pixelSize: Math.max(9, Style.font.caption - 1)
                    font.bold: true
                  }
                }
              }

              MouseArea {
                id: heroValMouse
                anchors.fill: parent
                hoverEnabled: true
                cursorShape: Qt.PointingHandCursor
                onClicked: root.toggleCurrency()
              }

              PanelToolTip {
                visible: heroValMouse.containsMouse
                text: root.plain(
                  "Click to switch USD / BRL\n1 USD = R$" + root.usdBrlRate.toFixed(2)
                )
                fontFamily: root.fontFamily
              }
            }

            Text {
              textFormat: Text.PlainText
              text: "Today " + root.formatTokens(root.todayTokens)
                + " · Month " + root.formatTokens(root.monthTokens)
                + " · All " + root.formatTokens(root.allTokens)
              color: root.dim
              font.family: root.fontFamily
              font.pixelSize: Style.font.caption
              elide: Text.ElideRight
              width: parent.width
            }
          }

          Row {
            id: actionRow
            anchors.right: parent.right
            anchors.top: parent.top
            spacing: Style.space(4)

            Rectangle {
              id: analyticsBtn
              width: analyticsRow.implicitWidth + Style.space(14)
              height: Style.space(28)
              radius: Style.space(6)
              color: analyticsMouse.containsMouse
                ? Qt.rgba(root.accent.r, root.accent.g, root.accent.b, 0.24)
                : Qt.rgba(root.accent.r, root.accent.g, root.accent.b, 0.14)
              border.width: 1
              border.color: analyticsMouse.containsMouse
                ? root.accent
                : Qt.rgba(root.accent.r, root.accent.g, root.accent.b, 0.35)

              Row {
                id: analyticsRow
                anchors.centerIn: parent
                spacing: Style.space(5)

                Text {
                  anchors.verticalCenter: parent.verticalCenter
                  textFormat: Text.PlainText
                  text: root.iconChart
                  color: root.accent
                  font.family: root.fontFamily
                  font.pixelSize: Style.font.caption
                }

                Text {
                  anchors.verticalCenter: parent.verticalCenter
                  textFormat: Text.PlainText
                  text: "Open Analytics"
                  color: root.foreground
                  font.family: root.fontFamily
                  font.pixelSize: Style.font.caption
                  font.bold: true
                }
              }

              MouseArea {
                id: analyticsMouse
                anchors.fill: parent
                hoverEnabled: true
                cursorShape: Qt.PointingHandCursor
                onClicked: root.openAnalytics()
              }

              PanelToolTip {
                visible: analyticsMouse.containsMouse
                text: root.plain("Open Analytics Dashboard (http://127.0.0.1:8765)")
                fontFamily: root.fontFamily
              }
            }

            Rectangle {
              width: Style.space(28)
              height: Style.space(28)
              radius: Style.space(6)
              color: root.privacyMode ? Qt.rgba(root.accent.r, root.accent.g, root.accent.b, 0.24)
                : (privacyMouse.containsMouse ? root.track : "transparent")

              Text {
                anchors.centerIn: parent
                textFormat: Text.PlainText
                text: root.privacyMode ? "\uF070" : "\uF06E"
                color: root.privacyMode ? root.accent : root.foreground
                font.family: root.fontFamily
                font.pixelSize: Style.font.body
              }

              MouseArea {
                id: privacyMouse
                anchors.fill: parent
                hoverEnabled: true
                cursorShape: Qt.PointingHandCursor
                onClicked: root.privacyMode = !root.privacyMode
              }

              PanelToolTip {
                visible: privacyMouse.containsMouse
                text: root.privacyMode ? "Privacy mode ON (click to show values)" : "Privacy mode: mask tokens, currency and accounts"
                fontFamily: root.fontFamily
              }
            }

            Rectangle {
              width: Style.space(28)
              height: Style.space(28)
              radius: Style.space(6)
              color: refreshMouse.containsMouse ? root.track : "transparent"

              Text {
                anchors.centerIn: parent
                textFormat: Text.PlainText
                text: root.syncingForce ? "…" : root.iconRefresh
                color: root.syncingForce ? root.accent : root.foreground
                font.family: root.fontFamily
                font.pixelSize: Style.font.body
              }

              MouseArea {
                id: refreshMouse
                anchors.fill: parent
                hoverEnabled: true
                onClicked: root.forceSyncNow()
              }
            }

            Rectangle {
              width: Style.space(28)
              height: Style.space(28)
              radius: Style.space(6)
              color: cogMouse.containsMouse ? root.track : "transparent"

              Text {
                anchors.centerIn: parent
                textFormat: Text.PlainText
                text: root.settingsOpen ? root.iconBack : root.iconCog
                color: root.foreground
                font.family: root.fontFamily
                font.pixelSize: Style.font.body
              }

              MouseArea {
                id: cogMouse
                anchors.fill: parent
                hoverEnabled: true
                onClicked: root.settingsOpen = !root.settingsOpen
              }
            }
          }
        }

        // ---------- Status strip: reset countdown, stale badge, Economy ----------
        Item {
          visible: !root.settingsOpen
          width: parent.width
          implicitHeight: Style.space(24)

          Row {
            anchors.left: parent.left
            anchors.right: ecoBtn.left
            anchors.rightMargin: Style.space(8)
            anchors.verticalCenter: parent.verticalCenter
            spacing: Style.space(6)

            Text {
              textFormat: Text.PlainText
              text: root.countdownText
              color: root.topQuota ? root.quotaColor(Number(root.topQuota.percent || 0)) : root.dim
              font.family: root.fontFamily
              font.pixelSize: Style.font.caption
              font.bold: true
              elide: Text.ElideRight
              anchors.verticalCenter: parent.verticalCenter
              width: Math.max(0, parent.width - (staleBadge.visible ? staleBadge.width + parent.spacing : 0))
            }

            Rectangle {
              id: staleBadge
              visible: root.isStale
              radius: Style.space(4)
              color: Qt.rgba(root.accent.r, root.accent.g, root.accent.b, 0.2)
              width: staleTxt.implicitWidth + Style.space(8)
              height: staleTxt.implicitHeight + Style.space(2)
              anchors.verticalCenter: parent.verticalCenter

              Text {
                id: staleTxt
                anchors.centerIn: parent
                textFormat: Text.PlainText
                text: "stale " + root.staleMin + "m"
                color: root.accent
                font.family: root.fontFamily
                font.pixelSize: Math.max(9, Style.font.caption - 1)
                font.bold: true
              }
            }
          }

          Rectangle {
            id: ecoBtn
            anchors.right: parent.right
            anchors.verticalCenter: parent.verticalCenter
            width: ecoTxt.implicitWidth + Style.space(14)
            height: Style.space(22)
            radius: Style.space(6)
            color: ecoMouse.containsMouse
              ? Qt.rgba(root.accent.r, root.accent.g, root.accent.b, 0.24)
              : Qt.rgba(root.accent.r, root.accent.g, root.accent.b, 0.14)
            border.width: 1
            border.color: Qt.rgba(root.accent.r, root.accent.g, root.accent.b, 0.35)

            Text {
              id: ecoTxt
              anchors.centerIn: parent
              textFormat: Text.PlainText
              text: root.economyFeedback !== "" ? root.economyFeedback : "Economy"
              color: root.economyFeedback !== "" ? root.accent : root.foreground
              font.family: root.fontFamily
              font.pixelSize: Style.font.caption
              font.bold: true
            }

            MouseArea {
              id: ecoMouse
              anchors.fill: parent
              hoverEnabled: true
              cursorShape: Qt.PointingHandCursor
              onClicked: root.copyEconomy()
            }

            PanelToolTip {
              visible: ecoMouse.containsMouse
              text: "Copy: agy --model gemini-3.8-flash-high"
              fontFamily: root.fontFamily
            }
          }
        }

        // ---------- Settings Pane ----------
        Column {
          visible: root.settingsOpen
          width: parent.width
          spacing: Style.space(10)

          Text {
            textFormat: Text.PlainText
            text: "BAR DISPLAY MODE"
            color: root.dim
            font.family: root.fontFamily
            font.pixelSize: Style.font.caption
            font.bold: true
          }

          Row {
            width: parent.width
            spacing: Style.space(6)
            Repeater {
              model: [
                { key: "today", label: "Today" },
                { key: "month", label: "Month" },
                { key: "all", label: "All-time" },
                { key: "quota", label: "Quota" }
              ]
              delegate: Rectangle {
                required property var modelData
                readonly property bool active: root.barLabelMode === modelData.key
                width: (column.width - Style.space(18)) / 4
                height: Style.space(28)
                radius: Style.space(6)
                color: active ? root.accent : root.track
                Text {
                  anchors.centerIn: parent
                  textFormat: Text.PlainText
                  text: modelData.label
                  color: active ? Color.background : root.foreground
                  font.family: root.fontFamily
                  font.pixelSize: Style.font.caption
                  font.bold: active
                }
                MouseArea {
                  anchors.fill: parent
                  onClicked: root.setBarMode(modelData.key)
                }
              }
            }
          }

          Text {
            textFormat: Text.PlainText
            text: "CUSTOM RANGE (DAYS)"
            color: root.dim
            font.family: root.fontFamily
            font.pixelSize: Style.font.caption
            font.bold: true
          }

          Row {
            width: parent.width
            spacing: Style.space(6)
            Repeater {
              model: [7, 14, 30, 90]
              delegate: Rectangle {
                required property int modelData
                readonly property bool active: root.customDaysVal === modelData
                width: (column.width - Style.space(18)) / 4
                height: Style.space(28)
                radius: Style.space(6)
                color: active ? root.accent : root.track
                Text {
                  anchors.centerIn: parent
                  textFormat: Text.PlainText
                  text: modelData + "d"
                  color: active ? Color.background : root.foreground
                  font.family: root.fontFamily
                  font.pixelSize: Style.font.caption
                  font.bold: active
                }
                MouseArea {
                  anchors.fill: parent
                  onClicked: root.setCustomDays(modelData)
                }
              }
            }
          }

          Text {
            textFormat: Text.PlainText
            text: "HIGH-USAGE ALERT (DAILY)"
            color: root.dim
            font.family: root.fontFamily
            font.pixelSize: Style.font.caption
            font.bold: true
          }

          Row {
            width: parent.width
            spacing: Style.space(6)
            Repeater {
              model: [
                { val: 10000000, label: "10M" },
                { val: 25000000, label: "25M" },
                { val: 50000000, label: "50M" },
                { val: 100000000, label: "100M" }
              ]
              delegate: Rectangle {
                required property var modelData
                readonly property bool active: root.highTokenThreshold === modelData.val
                width: (column.width - Style.space(18)) / 4
                height: Style.space(28)
                radius: Style.space(6)
                color: active ? root.accent : root.track
                Text {
                  anchors.centerIn: parent
                  textFormat: Text.PlainText
                  text: modelData.label
                  color: active ? Color.background : root.foreground
                  font.family: root.fontFamily
                  font.pixelSize: Style.font.caption
                  font.bold: active
                }
                MouseArea {
                  anchors.fill: parent
                  onClicked: root.setHighThreshold(modelData.val)
                }
              }
            }
          }
        }

        // ---------- Main Tabbed View ----------
        Column {
          visible: !root.settingsOpen
          width: parent.width
          spacing: Style.space(10)

          // ---------- Error Banner ----------
          Rectangle {
            visible: !root.healthy
            width: parent.width
            height: visible ? errRow.implicitHeight + Style.space(12) : 0
            radius: Style.space(6)
            color: Qt.rgba(root.urgent.r, root.urgent.g, root.urgent.b, 0.16)

            Item {
              id: errRow
              anchors.fill: parent
              anchors.margins: Style.space(6)
              implicitHeight: Math.max(errTxt.implicitHeight, retryBtn.implicitHeight)

              Text {
                id: errTxt
                anchors.left: parent.left
                anchors.right: retryBtn.left
                anchors.rightMargin: Style.space(8)
                anchors.verticalCenter: parent.verticalCenter
                textFormat: Text.PlainText
                text: "Failed to read token stats from omatokens"
                color: root.urgent
                font.family: root.fontFamily
                font.pixelSize: Style.font.caption
                font.bold: true
                elide: Text.ElideRight
              }

              Rectangle {
                id: retryBtn
                anchors.right: parent.right
                anchors.verticalCenter: parent.verticalCenter
                width: retryTxt.implicitWidth + Style.space(12)
                height: retryTxt.implicitHeight + Style.space(6)
                radius: Style.space(4)
                color: retryMouse.containsMouse ? root.urgent : Qt.rgba(root.urgent.r, root.urgent.g, root.urgent.b, 0.28)

                Text {
                  id: retryTxt
                  anchors.centerIn: parent
                  textFormat: Text.PlainText
                  text: "Retry"
                  color: retryMouse.containsMouse ? Color.background : root.foreground
                  font.family: root.fontFamily
                  font.pixelSize: Style.font.caption
                  font.bold: true
                }

                MouseArea {
                  id: retryMouse
                  anchors.fill: parent
                  hoverEnabled: true
                  onClicked: {
                    root.pollNow()
                    root.refreshPanelData()
                  }
                }
              }
            }
          }

          // ---------- Primary Section Tabs ----------
          Rectangle {
            width: parent.width
            height: Style.space(32)
            radius: Style.space(8)
            color: root.track

            Row {
              anchors.fill: parent
              anchors.margins: Style.space(3)
              spacing: Style.space(4)

              Repeater {
                model: [
                  { key: "overview", label: "Overview" },
                  { key: "quotas", label: "Quotas" },
                  { key: "models", label: "Models" }
                ]

                delegate: Rectangle {
                  required property var modelData
                  readonly property bool active: root.activeTab === modelData.key
                  width: (parent.width - Style.space(8)) / 3
                  height: parent.height
                  radius: Style.space(6)
                  color: active ? root.accent : (tabMouse.containsMouse ? Qt.rgba(root.foreground.r, root.foreground.g, root.foreground.b, 0.08) : "transparent")

                  Behavior on color {
                    ColorAnimation { duration: Style.duration(140) }
                  }

                  Text {
                    anchors.centerIn: parent
                    textFormat: Text.PlainText
                    text: modelData.label
                    color: active ? Color.background : root.foreground
                    font.family: root.fontFamily
                    font.pixelSize: Style.font.caption
                    font.bold: true
                  }

                  MouseArea {
                    id: tabMouse
                    anchors.fill: parent
                    hoverEnabled: true
                    cursorShape: Qt.PointingHandCursor
                    onClicked: root.activeTab = modelData.key
                  }
                }
              }
            }
          }

          // ---------- Period Granularity Bar (Overview & Models) ----------
          Row {
            visible: root.activeTab === "overview" || root.activeTab === "models"
            width: parent.width
            spacing: Style.space(4)

            Repeater {
              model: [
                { key: "day", label: "Day" },
                { key: "week", label: "Week" },
                { key: "month", label: "Month" },
                { key: "year", label: "Year" },
                { key: "custom", label: root.customDaysVal + "d" }
              ]

              delegate: Rectangle {
                required property var modelData
                readonly property bool active: root.granularity === modelData.key
                width: (column.width - Style.space(16)) / 5
                height: Style.space(24)
                radius: Style.space(6)
                color: active ? Qt.rgba(root.accent.r, root.accent.g, root.accent.b, 0.22) : root.track
                border.width: active ? 1 : 0
                border.color: active ? root.accent : "transparent"

                Text {
                  anchors.centerIn: parent
                  textFormat: Text.PlainText
                  text: modelData.label
                  color: active ? root.accent : root.foreground
                  font.family: root.fontFamily
                  font.pixelSize: Style.font.caption
                  font.bold: active
                }

                MouseArea {
                  anchors.fill: parent
                  cursorShape: Qt.PointingHandCursor
                  onClicked: root.selectGranularity(modelData.key)
                }
              }
            }
          }

          // ==========================================================
          // TAB 1: OVERVIEW
          // ==========================================================
          Column {
            visible: root.activeTab === "overview"
            width: parent.width
            spacing: Style.space(10)

            // ---------- Sparkline ----------
            Sparkline {
              width: parent.width
              points: root.chartPoints
              spanSeconds: root.spanSecondsFor(root.granularity)
              lineColor: root.foreground
              crosshairColor: root.accent
              dim: root.dim
              fontFamily: root.fontFamily
              tokenFormatter: root.formatTokens
            }

            // ---------- Provider Balances ----------
            Repeater {
              model: root.providers

              delegate: Rectangle {
                required property var modelData
                visible: modelData.balance_remaining !== null && modelData.balance_remaining !== undefined
                width: column.width
                height: visible ? balRow.implicitHeight + Style.space(10) : 0
                radius: Style.space(6)
                color: balMouse.containsMouse ? Qt.lighter(root.track, 1.15) : root.track

                Row {
                  id: balRow
                  anchors.fill: parent
                  anchors.margins: Style.space(5)
                  spacing: Style.space(8)

                  Text {
                    id: balName
                    textFormat: Text.PlainText
                    text: root.plain(modelData.name + (modelData.tier ? (" (" + modelData.tier + ")") : ""))
                    color: root.foreground
                    font.family: root.fontFamily
                    font.pixelSize: Style.font.caption
                    font.bold: true
                    elide: Text.ElideRight
                    width: Math.min(implicitWidth, Math.max(0, balRow.width * 0.48))
                  }

                  Text {
                    textFormat: Text.PlainText
                    text: root.formatCurrency(modelData.balance_remaining || 0, 2) + " remaining · "
                      + root.formatCurrency(modelData.balance_spent || 0, 2) + " spent"
                    color: root.dim
                    font.family: root.fontFamily
                    font.pixelSize: Style.font.caption
                    elide: Text.ElideRight
                    width: Math.max(0, balRow.width - balName.width - balRow.spacing)
                  }
                }

                MouseArea {
                  id: balMouse
                  anchors.fill: parent
                  hoverEnabled: true
                  cursorShape: Qt.PointingHandCursor
                  onClicked: root.toggleCurrency()
                }

                PanelToolTip {
                  visible: balMouse.containsMouse
                  text: root.plain(
                    "Click to switch USD / BRL\n1 USD = R$" + root.usdBrlRate.toFixed(2)
                  )
                  fontFamily: root.fontFamily
                }
              }
            }

            Rectangle {
              width: parent.width
              implicitHeight: switchColumn.implicitHeight + Style.space(16)
              radius: Style.space(6)
              color: root.track
              Column {
                id: switchColumn
                x: Style.space(8)
                y: Style.space(8)
                width: parent.width - Style.space(16)
                spacing: Style.space(6)
                Text {
                  width: parent.width
                  textFormat: Text.PlainText
                  text: (root.accountSwitcherOpen ? "▾ " : "▸ ") + "Trocar conta · Codex / Antigravity"
                  color: root.foreground
                  font.family: root.fontFamily
                  font.pixelSize: Style.font.caption
                  font.bold: true
                  MouseArea {
                    anchors.fill: parent
                    cursorShape: Qt.PointingHandCursor
                    onClicked: {
                      root.accountSwitcherOpen = !root.accountSwitcherOpen
                      if (root.accountSwitcherOpen) root.accountAction("list", "", "")
                    }
                  }
                }
                Column {
                  visible: root.accountSwitcherOpen
                  width: parent.width
                  spacing: Style.space(5)
                  Text {
                    width: parent.width
                    textFormat: Text.PlainText
                    text: "Salve a conta conectada. Para adicionar outra, entre nela pelo fluxo normal e salve novamente. Credenciais ficam no chaveiro e podem expirar. Reinicie sessões abertas após trocar."
                    wrapMode: Text.Wrap
                    color: root.dim
                    font.family: root.fontFamily
                    font.pixelSize: Style.font.caption
                  }
                  Repeater {
                    model: ["codex", "agy"]
                    delegate: Column {
                      id: accountProvider
                      required property string modelData
                      width: parent.width
                      spacing: Style.space(4)
                      Text {
                        width: parent.width
                        textFormat: Text.PlainText
                        text: (accountProvider.modelData === "codex" ? "Codex" : "Antigravity") + " · "
                          + (root.switchActive[accountProvider.modelData] ? root.maskAccount(root.switchActive[accountProvider.modelData]) : "sem login detectado")
                        color: root.foreground
                        font.family: root.fontFamily
                        font.pixelSize: Style.font.caption
                        elide: Text.ElideRight
                      }
                      Text {
                        textFormat: Text.PlainText
                        text: "+ Salvar conta atual"
                        color: saveMouse.containsMouse ? root.foreground : root.accent
                        font.family: root.fontFamily
                        font.pixelSize: Style.font.caption
                        MouseArea {
                          id: saveMouse
                          anchors.fill: parent
                          hoverEnabled: true
                          cursorShape: Qt.PointingHandCursor
                          onClicked: root.accountAction("save", accountProvider.modelData, "")
                        }
                      }
                      Repeater {
                        model: root.switchAccounts.filter(function(a) { return a.provider === accountProvider.modelData })
                        delegate: Row {
                          id: accountEntry
                          required property var modelData
                          width: parent.width
                          spacing: Style.space(8)
                          Text {
                            textFormat: Text.PlainText
                            text: (accountEntry.modelData.active ? "● " : "○ ") + root.maskAccount(accountEntry.modelData.email)
                            color: root.foreground
                            font.family: root.fontFamily
                            font.pixelSize: Style.font.caption
                            MouseArea {
                              anchors.fill: parent
                              cursorShape: Qt.PointingHandCursor
                              onClicked: root.toggleAccount(accountEntry.modelData.email)
                            }
                          }
                          Text {
                            textFormat: Text.PlainText
                            text: accountEntry.modelData.active ? "ativa" : "trocar"
                            color: accountMouse.containsMouse ? root.foreground : root.accent
                            font.family: root.fontFamily
                            font.pixelSize: Style.font.caption
                            MouseArea {
                              id: accountMouse
                              anchors.fill: parent
                              enabled: !accountEntry.modelData.active
                              hoverEnabled: true
                              cursorShape: Qt.PointingHandCursor
                              onClicked: root.accountAction("switch", accountEntry.modelData.provider, accountEntry.modelData.email)
                            }
                          }
                        }
                      }
                    }
                  }
                  Text {
                    visible: root.switchMessage.length > 0
                    width: parent.width
                    textFormat: Text.PlainText
                    text: root.switchMessage
                    wrapMode: Text.Wrap
                    color: root.foreground
                    font.family: root.fontFamily
                    font.pixelSize: Style.font.caption
                  }
                }
              }
            }

            // ---------- Accounts & Providers ----------
            Rectangle {
              width: parent.width
              height: 1
              color: root.track
              opacity: 0.7
            }

            Text {
              textFormat: Text.PlainText
              text: "ACCOUNTS & PROVIDERS (" + (root.granularity === "custom" ? (root.customDaysVal + "D") : root.granularity.toUpperCase()) + ")"
              color: root.dim
              font.family: root.fontFamily
              font.pixelSize: Style.font.caption
              font.bold: true
            }

            Column {
              width: parent.width
              spacing: Style.space(2)

              Repeater {
                model: column.visibleAccounts

                delegate: Bucket {
                  required property var modelData
                  width: parent.width
                  clickable: !root.isGenericAccount(modelData.account)
                  onClicked: root.toggleAccount(modelData.account)
                  label: root.plain(modelData.provider + " · " + root.maskAccount(modelData.account))
                  ratio: column.maxAccountTok > 0 ? Number(modelData.total_tokens || 0) / column.maxAccountTok : 0
                  valueText: root.formatTokens(modelData.total_tokens)
                  secondaryText: modelData.est_api_usd > 0
                    ? ("~" + root.formatCurrency(modelData.est_api_usd, 0))
                    : (column.periodTotal > 0 ? Math.round((Number(modelData.total_tokens || 0) / column.periodTotal) * 100) + "%" : "")
                  foreground: root.foreground
                  dim: root.dim
                  track: root.track
                  fontFamily: root.fontFamily
                  tooltipText: root.plain(
                    modelData.provider + " (" + root.tipAccount(modelData.account) + ")"
                    + (root.isGenericAccount(modelData.account) ? "" : (root.isRevealed(modelData.account) ? " — click to hide" : " — click to reveal")) + "\n"
                    + "Total: " + root.formatExact(modelData.total_tokens) + " (~" + root.formatCurrency(modelData.est_api_usd || 0, 2) + " API equiv)\n"
                    + "In: " + root.formatExact(modelData.input_tokens)
                    + " | Out: " + root.formatExact(modelData.output_tokens) + "\n"
                    + "Cache Read: " + root.formatExact(modelData.cache_read_tokens) + "\n"
                    + "7-day per-account trend: not available (only a global series exists)"
                  )
                }
              }

              Text {
                visible: column.busyAccounts.length > 0 && column.idleAccounts.length > 0
                textFormat: Text.PlainText
                text: column.idleAccountsOpen ? "Hide idle" : ("+" + column.idleAccounts.length + " idle")
                color: acctIdleMouse.containsMouse ? root.foreground : root.dim
                font.family: root.fontFamily
                font.pixelSize: Math.max(9, Style.font.caption - 1)

                MouseArea {
                  id: acctIdleMouse
                  anchors.fill: parent
                  hoverEnabled: true
                  cursorShape: Qt.PointingHandCursor
                  onClicked: root.toggleIdleGroup("__accounts__")
                }
              }

              Text {
                visible: column.curAccounts.length === 0
                textFormat: Text.PlainText
                text: "No tokens recorded in this period yet."
                color: root.dim
                font.family: root.fontFamily
                font.pixelSize: Style.font.caption
              }
            }

            // ---------- Timeline Buckets ----------
            Rectangle {
              visible: column.curBuckets.length > 0
              width: parent.width
              height: 1
              color: root.track
              opacity: 0.7
            }

            Item {
              visible: column.curBuckets.length > 0
              width: parent.width
              implicitHeight: timelineHeaderTxt.implicitHeight

              Text {
                id: timelineHeaderTxt
                anchors.left: parent.left
                anchors.verticalCenter: parent.verticalCenter
                textFormat: Text.PlainText
                text: "TIMELINE"
                color: root.dim
                font.family: root.fontFamily
                font.pixelSize: Style.font.caption
                font.bold: true
              }

              Text {
                visible: column.curBuckets.length > 7
                anchors.right: parent.right
                anchors.verticalCenter: parent.verticalCenter
                textFormat: Text.PlainText
                text: root.showAllTimeline ? "Recent 7" : ("Show all (" + column.curBuckets.length + ")")
                color: timelineToggleMouse.containsMouse ? root.foreground : root.dim
                font.family: root.fontFamily
                font.pixelSize: Math.max(9, Style.font.caption - 1)

                MouseArea {
                  id: timelineToggleMouse
                  anchors.fill: parent
                  hoverEnabled: true
                  cursorShape: Qt.PointingHandCursor
                  onClicked: root.showAllTimeline = !root.showAllTimeline
                }
              }
            }

            // Single-column when <= 7 items, compact 2-column grid when expanded
            Column {
              visible: column.curBuckets.length > 0 && !root.showAllTimeline
              width: parent.width
              spacing: Style.space(2)

              Repeater {
                model: column.visibleBuckets

                delegate: Bucket {
                  required property var modelData
                  width: parent.width
                  label: root.plain(modelData.label)
                  ratio: column.maxBucketTok > 0 ? Number(modelData.tokens || 0) / column.maxBucketTok : 0
                  valueText: root.formatTokens(modelData.tokens)
                  partial: modelData.partial === true
                  foreground: root.foreground
                  accent: root.accent
                  dim: root.dim
                  track: root.track
                  fontFamily: root.fontFamily
                  tooltipText: root.plain(modelData.label + ": " + root.formatExact(modelData.tokens) + " tokens")
                }
              }
            }

            Grid {
              visible: column.curBuckets.length > 7 && root.showAllTimeline
              width: parent.width
              columns: 2
              columnSpacing: Style.space(10)
              rowSpacing: Style.space(2)

              Repeater {
                model: column.curBuckets

                delegate: Bucket {
                  required property var modelData
                  width: (column.width - Style.space(10)) / 2
                  labelWidth: Style.space(52)
                  valueWidth: Style.space(50)
                  secondaryWidth: 0
                  label: root.plain(modelData.label)
                  ratio: column.maxBucketTok > 0 ? Number(modelData.tokens || 0) / column.maxBucketTok : 0
                  valueText: root.formatTokens(modelData.tokens)
                  partial: modelData.partial === true
                  foreground: root.foreground
                  accent: root.accent
                  dim: root.dim
                  track: root.track
                  fontFamily: root.fontFamily
                  tooltipText: root.plain(modelData.label + ": " + root.formatExact(modelData.tokens) + " tokens")
                }
              }
            }
          }

          // ==========================================================
          // TAB 2: QUOTAS
          // ==========================================================
          Column {
            visible: root.activeTab === "quotas"
            width: parent.width
            spacing: Style.space(10)

            Text {
              textFormat: Text.PlainText
              text: "QUOTAS & BURN RATE"
              color: root.dim
              font.family: root.fontFamily
              font.pixelSize: Style.font.caption
              font.bold: true
            }

            Column {
              visible: column.argonQuotas.length > 0
              width: parent.width
              spacing: Style.space(2)

              Repeater {
                model: column.argonQuotas

                delegate: Rectangle {
                  required property var modelData
                  width: parent.width
                  height: argonRow.implicitHeight + Style.space(8)
                  radius: Style.space(6)
                  color: Qt.rgba(root.quotaColor(Number(modelData.percent || 0)).r,
                                 root.quotaColor(Number(modelData.percent || 0)).g,
                                 root.quotaColor(Number(modelData.percent || 0)).b, 0.14)
                  border.width: 1
                  border.color: Qt.rgba(root.quotaColor(Number(modelData.percent || 0)).r,
                                        root.quotaColor(Number(modelData.percent || 0)).g,
                                        root.quotaColor(Number(modelData.percent || 0)).b, 0.45)

                  Row {
                    id: argonRow
                    anchors.left: parent.left
                    anchors.right: parent.right
                    anchors.verticalCenter: parent.verticalCenter
                    anchors.margins: Style.space(8)
                    spacing: Style.space(8)

                    Text {
                      id: argonName
                      textFormat: Text.PlainText
                      text: root.plain("Argon weekly · " + root.maskAccount(modelData.account))
                      color: root.foreground
                      font.family: root.fontFamily
                      font.pixelSize: Style.font.caption
                      font.bold: true
                      elide: Text.ElideRight
                      width: Math.min(implicitWidth, Math.max(0, parent.width * 0.5))
                    }

                    Text {
                      id: argonPct
                      textFormat: Text.PlainText
                      text: (Number(modelData.percent || 0) * 100).toFixed(1) + "%"
                      color: root.quotaColor(Number(modelData.percent || 0))
                      font.family: root.fontFamily
                      font.pixelSize: Style.font.caption
                      font.bold: true
                    }

                    Text {
                      textFormat: Text.PlainText
                      text: root.plain(modelData.resets_in ? ("resets " + modelData.resets_in) : "")
                      color: root.dim
                      font.family: root.fontFamily
                      font.pixelSize: Math.max(9, Style.font.caption - 1)
                      elide: Text.ElideRight
                      width: Math.max(0, parent.width - argonName.width - argonPct.width - parent.spacing * 2)
                    }
                  }
                }
              }
            }

            Column {
              visible: column.quotaGroups.length > 0
              width: parent.width
              spacing: Style.space(8)

              Repeater {
                model: column.quotaGroups

                delegate: Column {
                  required property var modelData
                  width: parent.width
                  spacing: Style.space(2)

                  Item {
                    width: parent.width
                    implicitHeight: Style.space(18)

                    Row {
                      id: qGrpRow
                      anchors.left: parent.left
                      anchors.right: idleToggle.visible ? idleToggle.left : parent.right
                      anchors.rightMargin: Style.space(6)
                      anchors.verticalCenter: parent.verticalCenter
                      spacing: Style.space(6)

                      Text {
                        id: qDot
                        textFormat: Text.PlainText
                        text: modelData.active ? "●" : "○"
                        color: modelData.active ? root.accent : root.dim
                        font.family: root.fontFamily
                        font.pixelSize: Math.max(9, Style.font.caption - 1)
                        anchors.verticalCenter: parent.verticalCenter
                      }

                      Text {
                        textFormat: Text.PlainText
                        text: {
                          var acct = String(modelData.account || "").trim()
                          if (acct.length > 0) {
                            return root.plain(modelData.provider + " · " + (root.isGenericAccount(acct) ? acct : root.maskAccount(acct)))
                          }
                          return root.plain(modelData.provider)
                        }
                        color: modelData.active ? root.foreground : root.dim
                        font.family: root.fontFamily
                        font.pixelSize: Style.font.caption
                        font.bold: modelData.active
                        elide: Text.ElideRight
                        width: Math.min(implicitWidth, Math.max(0, qGrpRow.width - qDot.width - (qActiveTag.visible ? qActiveTag.width + qGrpRow.spacing : 0) - qGrpRow.spacing))
                        anchors.verticalCenter: parent.verticalCenter

                        MouseArea {
                          anchors.fill: parent
                          enabled: !root.isGenericAccount(modelData.account)
                          cursorShape: enabled ? Qt.PointingHandCursor : Qt.ArrowCursor
                          onClicked: root.toggleAccount(modelData.account)
                        }
                      }

                      Rectangle {
                        id: qActiveTag
                        visible: modelData.active
                        radius: Style.space(3)
                        color: Qt.rgba(root.accent.r, root.accent.g, root.accent.b, 0.16)
                        width: activeTag.implicitWidth + Style.space(6)
                        height: activeTag.implicitHeight + Style.space(2)
                        anchors.verticalCenter: parent.verticalCenter

                        Text {
                          id: activeTag
                          anchors.centerIn: parent
                          textFormat: Text.PlainText
                          text: "ACTIVE"
                          color: root.accent
                          font.family: root.fontFamily
                          font.pixelSize: Math.max(8, Style.font.caption - 2)
                          font.bold: true
                        }
                      }
                    }

                    Text {
                      id: idleToggle
                      visible: modelData.hiddenIdleCount > 0
                      anchors.right: parent.right
                      anchors.verticalCenter: parent.verticalCenter
                      textFormat: Text.PlainText
                      text: modelData.expanded ? "Hide idle" : ("+" + modelData.hiddenIdleCount + " idle")
                      color: idleMouse.containsMouse ? root.foreground : root.dim
                      font.family: root.fontFamily
                      font.pixelSize: Math.max(9, Style.font.caption - 1)

                      MouseArea {
                        id: idleMouse
                        anchors.fill: parent
                        hoverEnabled: true
                        cursorShape: Qt.PointingHandCursor
                        onClicked: root.toggleIdleGroup(modelData.key)
                      }
                    }
                  }

                  Repeater {
                    model: modelData.visibleItems

                    delegate: Bucket {
                      required property var modelData
                      width: parent.width
                      labelWidth: Style.space(130)
                      secondaryWidth: Style.space(76)
                      label: root.plain(root.shortQuotaWindow(modelData.label))
                      ratio: Math.max(0, Math.min(1, Number(modelData.percent || 0)))
                      valueText: (Number(modelData.percent || 0) * 100).toFixed(1) + "%"
                      secondaryText: (Number(modelData.percent || 0) >= 0.5 && root.quotaEta(modelData) !== "")
                        ? root.plain("ETA " + root.quotaEta(modelData))
                        : (modelData.tokens_per_1pct
                          ? (root.formatTokens(modelData.tokens_per_1pct) + "/1%")
                          : root.plain(modelData.resets_in || ""))
                      foreground: {
                        var pct = Number(modelData.percent || 0)
                        if (pct >= 0.85) return root.urgent
                        if (pct >= 0.60) return root.accent
                        return root.foreground
                      }
                      accent: root.accent
                      dim: root.dim
                      track: root.track
                      fontFamily: root.fontFamily
                      tooltipText: {
                        var lines = [
                          modelData.provider + " (" + root.tipAccount(modelData.account) + ") — " + modelData.label,
                          "Used: " + (Number(modelData.percent || 0) * 100).toFixed(2) + "%"
                        ]
                        if (modelData.resets_in) lines.push("Resets in: " + modelData.resets_in)
                        if (root.quotaEta(modelData) !== "") lines.push("Exhaustion ETA: " + root.quotaEta(modelData))
                        if (modelData.tokens_per_1pct) lines.push("Burn rate: ~" + root.formatTokens(modelData.tokens_per_1pct) + " tokens per 1%")
                        if (modelData.est_remaining_tokens !== null && modelData.est_remaining_tokens !== undefined) {
                          lines.push("Est. remaining: ~" + root.formatTokens(modelData.est_remaining_tokens) + " tokens")
                        }
                        return root.plain(lines.join("\n"))
                      }
                    }
                  }
                }
              }
            }

            Text {
              visible: column.quotaGroups.length === 0
              textFormat: Text.PlainText
              text: "No quota limits reported by active providers."
              color: root.dim
              font.family: root.fontFamily
              font.pixelSize: Style.font.caption
            }

            // Provider prepaid balances inside Quotas as well
            Repeater {
              model: root.providers

              delegate: Rectangle {
                required property var modelData
                visible: modelData.balance_remaining !== null && modelData.balance_remaining !== undefined
                width: column.width
                height: visible ? qBalRow.implicitHeight + Style.space(10) : 0
                radius: Style.space(6)
                color: qBalMouse.containsMouse ? Qt.lighter(root.track, 1.15) : root.track

                Row {
                  id: qBalRow
                  anchors.fill: parent
                  anchors.margins: Style.space(5)
                  spacing: Style.space(8)

                  Text {
                    id: qBalName
                    textFormat: Text.PlainText
                    text: root.plain(modelData.name + (modelData.tier ? (" (" + modelData.tier + ")") : ""))
                    color: root.foreground
                    font.family: root.fontFamily
                    font.pixelSize: Style.font.caption
                    font.bold: true
                    elide: Text.ElideRight
                    width: Math.min(implicitWidth, Math.max(0, qBalRow.width * 0.48))
                  }

                  Text {
                    textFormat: Text.PlainText
                    text: root.formatCurrency(modelData.balance_remaining || 0, 2) + " remaining · "
                      + root.formatCurrency(modelData.balance_spent || 0, 2) + " spent"
                    color: root.dim
                    font.family: root.fontFamily
                    font.pixelSize: Style.font.caption
                    elide: Text.ElideRight
                    width: Math.max(0, qBalRow.width - qBalName.width - qBalRow.spacing)
                  }
                }

                MouseArea {
                  id: qBalMouse
                  anchors.fill: parent
                  hoverEnabled: true
                  cursorShape: Qt.PointingHandCursor
                  onClicked: root.toggleCurrency()
                }
              }
            }
          }

          // ==========================================================
          // TAB 3: MODELS · EFFICIENCY & VALUE
          // ==========================================================
          Column {
            visible: root.activeTab === "models"
            width: parent.width
            spacing: Style.space(8)

            // ---------- Best-for-Tasks Callout ----------
            Rectangle {
              visible: column.bestModel !== null
              width: parent.width
              height: visible ? bestCol.implicitHeight + Style.space(14) : 0
              radius: Style.space(8)
              color: Qt.rgba(root.accent.r, root.accent.g, root.accent.b, 0.12)
              border.width: 1
              border.color: Qt.rgba(root.accent.r, root.accent.g, root.accent.b, 0.35)

              Column {
                id: bestCol
                anchors.left: parent.left
                anchors.right: parent.right
                anchors.verticalCenter: parent.verticalCenter
                anchors.margins: Style.space(8)
                spacing: Style.space(3)

                Row {
                  width: parent.width
                  spacing: Style.space(6)

                  Text {
                    textFormat: Text.PlainText
                    text: "★ BEST VALUE FOR TASKS"
                    color: root.accent
                    font.family: root.fontFamily
                    font.pixelSize: Math.max(9, Style.font.caption - 1)
                    font.bold: true
                    anchors.verticalCenter: parent.verticalCenter
                  }

                  Rectangle {
                    visible: !!(column.bestModel && column.bestModel.recommended_for)
                    radius: Style.space(3)
                    color: Qt.rgba(root.accent.r, root.accent.g, root.accent.b, 0.22)
                    width: bestRecTxt.implicitWidth + Style.space(8)
                    height: bestRecTxt.implicitHeight + Style.space(2)
                    anchors.verticalCenter: parent.verticalCenter

                    Text {
                      id: bestRecTxt
                      anchors.centerIn: parent
                      textFormat: Text.PlainText
                      text: column.bestModel ? root.plain(column.bestModel.recommended_for) : ""
                      color: root.accent
                      font.family: root.fontFamily
                      font.pixelSize: Math.max(8, Style.font.caption - 2)
                      font.bold: true
                    }
                  }
                }

                Item {
                  width: parent.width
                  implicitHeight: bestNameTxt.implicitHeight

                  Text {
                    id: bestNameTxt
                    anchors.left: parent.left
                    anchors.right: bestScoreTxt.left
                    anchors.rightMargin: Style.space(8)
                    textFormat: Text.PlainText
                    text: column.bestModel ? root.plain(column.bestModel.model) : ""
                    color: root.foreground
                    font.family: root.fontFamily
                    font.pixelSize: Style.font.body
                    font.bold: true
                    elide: Text.ElideRight
                  }

                  Text {
                    id: bestScoreTxt
                    anchors.right: parent.right
                    anchors.verticalCenter: parent.verticalCenter
                    textFormat: Text.PlainText
                    text: (column.bestModel && column.bestModel.efficiency_score !== undefined && column.bestModel.efficiency_score !== null)
                      ? (Math.round(Number(column.bestModel.efficiency_score)) + "/100")
                      : ""
                    color: root.accent
                    font.family: root.fontFamily
                    font.pixelSize: Style.font.caption
                    font.bold: true
                  }
                }

                Text {
                  width: parent.width
                  textFormat: Text.PlainText
                  text: column.bestModel ? root.modelMetricsLine(column.bestModel) : ""
                  color: root.dim
                  font.family: root.fontFamily
                  font.pixelSize: Style.font.caption
                  elide: Text.ElideRight
                }
              }
            }

            // ---------- Sort Controls & Show-All Toggle ----------
            Item {
              visible: column.curModels.length > 0
              width: parent.width
              implicitHeight: Style.space(24)

              Row {
                anchors.left: parent.left
                anchors.verticalCenter: parent.verticalCenter
                spacing: Style.space(4)

                Repeater {
                  model: [
                    { key: "value", label: "Best Value" },
                    { key: "price", label: "Lowest $/1M" },
                    { key: "usage", label: "Most Used" }
                  ]

                  delegate: Rectangle {
                    required property var modelData
                    readonly property bool active: root.modelSortMode === modelData.key
                    width: sortLbl.implicitWidth + Style.space(12)
                    height: Style.space(22)
                    radius: Style.space(5)
                    color: active ? root.accent : root.track

                    Text {
                      id: sortLbl
                      anchors.centerIn: parent
                      textFormat: Text.PlainText
                      text: modelData.label
                      color: active ? Color.background : root.foreground
                      font.family: root.fontFamily
                      font.pixelSize: Math.max(9, Style.font.caption - 1)
                      font.bold: active
                    }

                    MouseArea {
                      anchors.fill: parent
                      cursorShape: Qt.PointingHandCursor
                      onClicked: root.modelSortMode = modelData.key
                    }
                  }
                }
              }

              Text {
                visible: column.sortedModels.length > 6
                anchors.right: parent.right
                anchors.verticalCenter: parent.verticalCenter
                textFormat: Text.PlainText
                text: root.showAllModels ? "Top 6" : ("All " + column.sortedModels.length)
                color: modelsToggleMouse.containsMouse ? root.foreground : root.dim
                font.family: root.fontFamily
                font.pixelSize: Math.max(9, Style.font.caption - 1)

                MouseArea {
                  id: modelsToggleMouse
                  anchors.fill: parent
                  hoverEnabled: true
                  cursorShape: Qt.PointingHandCursor
                  onClicked: root.showAllModels = !root.showAllModels
                }
              }
            }

            // ---------- Ranked Model Cards ----------
            Column {
              visible: column.visibleModels.length > 0
              width: parent.width
              spacing: Style.space(5)

              Repeater {
                model: column.visibleModels

                delegate: Rectangle {
                  id: modelCard
                  required property var modelData
                  readonly property color tierColor: root.efficiencyColor(modelData.efficiency_tier)
                  readonly property string badgeText: root.efficiencyTag(modelData)

                  width: parent.width
                  height: cardCol.implicitHeight + Style.space(10)
                  radius: Style.space(6)
                  color: cardHover.containsMouse
                    ? Qt.rgba(root.foreground.r, root.foreground.g, root.foreground.b, 0.08)
                    : Qt.rgba(root.track.r, root.track.g, root.track.b, 0.28)
                  border.width: 1
                  border.color: cardHover.containsMouse
                    ? Qt.rgba(root.foreground.r, root.foreground.g, root.foreground.b, 0.18)
                    : Qt.rgba(root.track.r, root.track.g, root.track.b, 0.55)

                  Column {
                    id: cardCol
                    anchors.left: parent.left
                    anchors.right: parent.right
                    anchors.verticalCenter: parent.verticalCenter
                    anchors.margins: Style.space(6)
                    spacing: Style.space(4)

                    // Line 1: Rank + Model Name + Efficiency Badge + Tokens/Spend
                    Item {
                      width: parent.width
                      implicitHeight: Math.max(nameRow.implicitHeight, spendTxt.implicitHeight)

                      Row {
                        id: nameRow
                        anchors.left: parent.left
                        anchors.right: spendTxt.left
                        anchors.rightMargin: Style.space(6)
                        anchors.verticalCenter: parent.verticalCenter
                        spacing: Style.space(5)

                        Text {
                          id: rankTxt
                          visible: modelCard.modelData.efficiency_rank !== undefined && modelCard.modelData.efficiency_rank !== null
                          textFormat: Text.PlainText
                          text: "#" + modelCard.modelData.efficiency_rank
                          color: Number(modelCard.modelData.efficiency_rank) === 1 ? root.accent : root.dim
                          font.family: root.fontFamily
                          font.pixelSize: Style.font.caption
                          font.bold: true
                          anchors.verticalCenter: parent.verticalCenter
                        }

                        Text {
                          textFormat: Text.PlainText
                          text: root.plain(modelCard.modelData.model)
                          color: root.foreground
                          font.family: root.fontFamily
                          font.pixelSize: Style.font.caption
                          font.bold: true
                          elide: Text.ElideRight
                          width: Math.min(
                            implicitWidth,
                            Math.max(
                              0,
                              nameRow.width
                                - (rankTxt.visible ? rankTxt.implicitWidth + nameRow.spacing : 0)
                                - (tierBadge.visible ? tierBadge.width + nameRow.spacing : 0)
                            )
                          )
                          anchors.verticalCenter: parent.verticalCenter
                        }

                        Rectangle {
                          id: tierBadge
                          visible: modelCard.badgeText !== ""
                          radius: Style.space(3)
                          color: root.efficiencyBadgeBg(modelCard.modelData.efficiency_tier)
                          width: tierBadgeTxt.implicitWidth + Style.space(6)
                          height: tierBadgeTxt.implicitHeight + Style.space(2)
                          anchors.verticalCenter: parent.verticalCenter

                          Text {
                            id: tierBadgeTxt
                            anchors.centerIn: parent
                            textFormat: Text.PlainText
                            text: root.plain(modelCard.badgeText)
                            color: modelCard.tierColor
                            font.family: root.fontFamily
                            font.pixelSize: Math.max(8, Style.font.caption - 2)
                            font.bold: true
                          }
                        }
                      }

                      Text {
                        id: spendTxt
                        anchors.right: parent.right
                        anchors.verticalCenter: parent.verticalCenter
                        textFormat: Text.PlainText
                        text: root.modelSpendText(modelCard.modelData)
                        color: root.foreground
                        font.family: root.fontFamily
                        font.pixelSize: Style.font.caption
                        font.bold: true
                      }
                    }

                    // Line 2: Price / Task / Quota Burn / Cache + Use-case tag
                    Item {
                      width: parent.width
                      implicitHeight: Math.max(metricsTxt.implicitHeight, useCaseTxt.implicitHeight)

                      Text {
                        id: metricsTxt
                        anchors.left: parent.left
                        anchors.right: useCaseTxt.visible ? useCaseTxt.left : parent.right
                        anchors.rightMargin: useCaseTxt.visible ? Style.space(6) : 0
                        anchors.verticalCenter: parent.verticalCenter
                        textFormat: Text.PlainText
                        text: root.modelMetricsLine(modelCard.modelData)
                        color: Qt.rgba(root.foreground.r, root.foreground.g, root.foreground.b, 0.72)
                        font.family: root.fontFamily
                        font.pixelSize: Math.max(9, Style.font.caption - 1)
                        elide: Text.ElideRight
                      }

                      Text {
                        id: useCaseTxt
                        visible: String(modelCard.modelData.recommended_for || "") !== ""
                        anchors.right: parent.right
                        anchors.verticalCenter: parent.verticalCenter
                        textFormat: Text.PlainText
                        text: root.plain(modelCard.modelData.recommended_for)
                        color: modelCard.tierColor
                        font.family: root.fontFamily
                        font.pixelSize: Math.max(9, Style.font.caption - 1)
                      }
                    }

                    // Line 3: Efficiency Score Bar
                    Rectangle {
                      width: parent.width
                      height: Style.space(3)
                      radius: height / 2
                      color: root.track

                      Rectangle {
                        anchors.left: parent.left
                        anchors.verticalCenter: parent.verticalCenter
                        height: parent.height
                        radius: parent.radius
                        width: parent.width * root.modelScoreRatio(modelCard.modelData)
                        color: modelCard.tierColor

                        Behavior on width {
                          NumberAnimation { duration: Style.duration(160); easing.type: Easing.OutCubic }
                        }
                      }
                    }
                  }

                  MouseArea {
                    id: cardHover
                    anchors.fill: parent
                    hoverEnabled: true
                    acceptedButtons: Qt.NoButton
                  }

                  PanelToolTip {
                    visible: cardHover.containsMouse
                    text: root.modelTooltipText(modelCard.modelData)
                    fontFamily: root.fontFamily
                  }
                }
              }
            }

            Text {
              visible: column.curModels.length === 0
              textFormat: Text.PlainText
              text: "No model usage recorded in this period yet."
              color: root.dim
              font.family: root.fontFamily
              font.pixelSize: Style.font.caption
            }
          }
        }
      }
    }
  }
}
}
