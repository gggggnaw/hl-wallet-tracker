// HL Wallet Tracker — client-side only. No backend, no keys, no secrets.
// Data source: Hyperliquid public info API (CORS-open POST endpoint).

const API_URL = "https://api.hyperliquid.xyz/info";
const LS_WALLETS = "hl_wallets";      // JSON array of tracked addresses
const LS_ACTIVE = "hl_active_addr";   // currently selected address
const LS_THEME = "hl_theme";          // "dark" | "light" | "system"
const LS_ADDR_LEGACY = "hl_tracked_addr"; // migrate from single-wallet MVP
const LS_LANG = "hl_lang";            // "en" | "zh-CN"
const LS_FILLS_OPEN = "hl_fills_open"; // "1" | "0"

// ---------- i18n ----------
const I18N = {
  en: {
    add: "Add", addWallet: "Add a wallet", addrPlaceholder: "0x… Hyperliquid address",
    refresh: "Refresh", enableNotif: "Enable notifications", notifOn: "Notifications on",
    notifBlocked: "Notifications blocked", notifUnsupported: "Notifications unsupported",
    accountValue: "Account value", notional: "Open position notional",
    unrealizedPnl: "Unrealized PnL", withdrawable: "Withdrawable",
    openPositions: "Open positions", recentFills: "Recent fills",
    noPositions: "No open positions.", noFilteredPositions: "No positions match the selected coins.",
    noFills: "No recent fills.", all: "All",
    size: "Size", entry: "Entry price", value: "Value", pnl: "PnL",
    liqPrice: "Liq. price", funding: "Funding", leverage: "Leverage", none: "None",
    long: "LONG", short: "SHORT", buy: "Buy", sell: "Sell",
    refreshing: "Refreshing…", updated: "Updated", errorRetry: "— will retry",
    invalidAddr: "Enter a valid 0x address (40 hex chars).",
    ofCount: (a, b) => `${a} of ${b}`, ago: (t) => t,
    disclaimer: "Data from Hyperliquid's public info API. Read-only. No keys, no custody. Not financial advice.",
    removeWallet: (a) => "Remove " + a,
  },
  "zh-CN": {
    add: "添加", addWallet: "添加钱包", addrPlaceholder: "0x… Hyperliquid 地址",
    refresh: "刷新", enableNotif: "开启通知", notifOn: "通知已开启",
    notifBlocked: "通知被拦截", notifUnsupported: "不支持通知",
    accountValue: "账户价值", notional: "持仓名义价值",
    unrealizedPnl: "未实现盈亏", withdrawable: "可提现",
    openPositions: "当前持仓", recentFills: "最近成交",
    noPositions: "暂无持仓。", noFilteredPositions: "没有符合所选币种的持仓。",
    noFills: "暂无成交记录。", all: "全部",
    size: "数量", entry: "开仓价", value: "价值", pnl: "盈亏",
    liqPrice: "强平价", funding: "资金费", leverage: "杠杆", none: "无",
    long: "多", short: "空", buy: "买入", sell: "卖出",
    refreshing: "刷新中…", updated: "更新于", errorRetry: "— 将重试",
    invalidAddr: "请输入有效的 0x 地址（40 位十六进制）。",
    ofCount: (a, b) => `${b} 中的 ${a}`, ago: agoZh,
    disclaimer: "数据来自 Hyperliquid 公共信息 API。只读，无密钥，无托管。非投资建议。",
    removeWallet: (a) => "移除 " + a,
  },
};

let LANG = "en";
function t(key, ...args) {
  const dict = I18N[LANG] || I18N.en;
  const v = dict[key] != null ? dict[key] : I18N.en[key];
  return typeof v === "function" ? v(...args) : v;
}

const $ = (id) => document.getElementById(id);

const el = {
  addrInput: $("addrInput"),
  trackBtn: $("trackBtn"),
  inputError: $("inputError"),
  notifyBtn: $("notifyBtn"),
  notifyLabel: $("notifyLabel"),
  pollSelect: $("pollSelect"),
  themeToggle: $("themeToggle"),
  langSelect: $("langSelect"),
  fillsToggle: $("fillsToggle"),
  fillsBody: $("fillsBody"),
  walletBar: $("walletBar"),
  statusBar: $("statusBar"),
  statusText: $("statusText"),
  liveDot: $("liveDot"),
  refreshBtn: $("refreshBtn"),
  summarySection: $("summarySection"),
  trackedAddr: $("trackedAddr"),
  explorerLink: $("explorerLink"),
  mAccountValue: $("mAccountValue"),
  mNotional: $("mNotional"),
  mUpnl: $("mUpnl"),
  mWithdrawable: $("mWithdrawable"),
  positionsSection: $("positionsSection"),
  positionsList: $("positionsList"),
  posCount: $("posCount"),
  posFilters: $("posFilters"),
  noPositions: $("noPositions"),
  noFilteredPositions: $("noFilteredPositions"),
  fillsSection: $("fillsSection"),
  fillsList: $("fillsList"),
  noFills: $("noFills"),
};

const DEFAULT_COINS = ["BTC", "ETH"];

const state = {
  wallets: [],          // [addr, ...] all tracked
  address: null,        // active address
  pollTimer: null,
  pollMs: 30000,
  positions: [],        // active wallet's cached positions
  coinFilter: new Set(DEFAULT_COINS),
  filterTouched: false,
  // per-wallet baseline of highest fill tid, so notifications work across wallets
  lastFillTid: {},      // { addr: tid }
  seededTid: {},        // { addr: true } once baseline established
};

// ---------- formatting helpers ----------
function localeTag() {
  return LANG === "zh-CN" ? "zh-CN" : "en-US";
}

// USD, rounded to whole dollars by default (2dp figures were too condensed on mobile).
function fmtUsd(n, { sign = false, dp = 0 } = {}) {
  const num = Number(n);
  if (!isFinite(num)) return "—";
  const s = num.toLocaleString(localeTag(), {
    style: "currency", currency: "USD",
    minimumFractionDigits: dp, maximumFractionDigits: dp,
  });
  return sign && num > 0 ? "+" + s : s;
}

// Plain number; rounds to a sensible number of decimals for token sizes.
function fmtNum(n, dp = 2) {
  const num = Number(n);
  if (!isFinite(num)) return "—";
  return num.toLocaleString(localeTag(), { maximumFractionDigits: dp });
}

// Percentage with sign, one decimal.
function fmtPct(n) {
  const num = Number(n);
  if (!isFinite(num)) return "";
  const s = Math.abs(num).toLocaleString(localeTag(), { minimumFractionDigits: 1, maximumFractionDigits: 1 });
  return (num > 0 ? "+" : num < 0 ? "-" : "") + s + "%";
}

function shortAddr(a) {
  return a.slice(0, 6) + "…" + a.slice(-4);
}

function isValidAddress(a) {
  return /^0x[0-9a-fA-F]{40}$/.test(a.trim());
}

function agoZh(ms) {
  const s = Math.floor((Date.now() - ms) / 1000);
  if (s < 60) return s + "秒前";
  const m = Math.floor(s / 60);
  if (m < 60) return m + "分钟前";
  const h = Math.floor(m / 60);
  if (h < 24) return h + "小时前";
  return Math.floor(h / 24) + "天前";
}

function timeAgo(ms) {
  if (LANG === "zh-CN") return agoZh(ms);
  const s = Math.floor((Date.now() - ms) / 1000);
  if (s < 60) return s + "s ago";
  const m = Math.floor(s / 60);
  if (m < 60) return m + "m ago";
  const h = Math.floor(m / 60);
  if (h < 24) return h + "h ago";
  return Math.floor(h / 24) + "d ago";
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c])
  );
}

// ---------- persistence ----------
function loadWallets() {
  let list = [];
  try {
    list = JSON.parse(localStorage.getItem(LS_WALLETS) || "[]");
    if (!Array.isArray(list)) list = [];
  } catch {
    list = [];
  }
  // one-time migration from the single-wallet MVP
  const legacy = localStorage.getItem(LS_ADDR_LEGACY);
  if (legacy && isValidAddress(legacy) && !list.includes(legacy)) {
    list.unshift(legacy);
    localStorage.removeItem(LS_ADDR_LEGACY);
  }
  return list.filter(isValidAddress);
}

function saveWallets() {
  localStorage.setItem(LS_WALLETS, JSON.stringify(state.wallets));
  if (state.address) localStorage.setItem(LS_ACTIVE, state.address);
}

// ---------- API ----------
async function apiPost(body) {
  const res = await fetch(API_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error("HTTP " + res.status);
  return res.json();
}

async function fetchWallet(addr) {
  const [clearing, fills] = await Promise.all([
    apiPost({ type: "clearinghouseState", user: addr }),
    apiPost({ type: "userFills", user: addr }),
  ]);
  return { clearing, fills: Array.isArray(fills) ? fills : [] };
}

// ---------- wallet switcher (multi-wallet) ----------
function renderWalletBar() {
  el.walletBar.innerHTML = "";
  el.walletBar.hidden = state.wallets.length === 0;

  for (const addr of state.wallets) {
    const chip = document.createElement("div");
    chip.className = "wallet-chip" + (addr === state.address ? " active" : "");

    const label = document.createElement("button");
    label.type = "button";
    label.className = "wallet-chip-label";
    label.textContent = shortAddr(addr);
    label.title = addr;
    label.setAttribute("aria-pressed", String(addr === state.address));
    label.addEventListener("click", () => selectWallet(addr));

    const close = document.createElement("button");
    close.type = "button";
    close.className = "wallet-chip-x";
    close.setAttribute("aria-label", t("removeWallet", shortAddr(addr)));
    close.textContent = "×";
    close.addEventListener("click", (e) => {
      e.stopPropagation();
      removeWallet(addr);
    });

    chip.appendChild(label);
    chip.appendChild(close);
    el.walletBar.appendChild(chip);
  }
}

// ---------- rendering ----------
function renderSummary(clearing) {
  const m = clearing?.marginSummary || {};
  const upnl = (clearing?.assetPositions || []).reduce(
    (sum, p) => sum + Number(p?.position?.unrealizedPnl || 0),
    0
  );
  el.mAccountValue.textContent = fmtUsd(m.accountValue);
  el.mNotional.textContent = fmtUsd(m.totalNtlPos);
  el.mWithdrawable.textContent = fmtUsd(clearing?.withdrawable);

  el.mUpnl.textContent = fmtUsd(upnl, { sign: true });
  el.mUpnl.classList.toggle("up", upnl > 0);
  el.mUpnl.classList.toggle("down", upnl < 0);

  el.summarySection.hidden = false;
  fitMetrics();
}

// Shrink each metric value's font (via --fit) until it fits its card on one line.
function fitMetrics() {
  requestAnimationFrame(() => {
    for (const node of [el.mAccountValue, el.mNotional, el.mUpnl, el.mWithdrawable]) {
      node.style.setProperty("--fit", "1");
      const parentW = node.clientWidth;
      if (!parentW) continue;
      let fit = 1;
      // scrollWidth > clientWidth means it's overflowing; scale down to fit (min 0.6)
      while (node.scrollWidth > parentW && fit > 0.6) {
        fit -= 0.05;
        node.style.setProperty("--fit", fit.toFixed(2));
      }
    }
  });
}

function renderPositions(clearing) {
  state.positions = (clearing?.assetPositions || [])
    .map((ap) => ap.position)
    .filter(Boolean);
  el.positionsSection.hidden = false;
  renderFilterBar();
  applyPositionFilter();
}

// Build one toggle chip per coin the wallet holds. BTC/ETH default on.
function renderFilterBar() {
  const coins = [...new Set(state.positions.map((p) => p.coin))];
  for (const c of [...state.coinFilter]) {
    if (!coins.includes(c) && !DEFAULT_COINS.includes(c)) state.coinFilter.delete(c);
  }
  el.posFilters.innerHTML = "";
  if (coins.length === 0) return;

  const allActive = coins.every((c) => state.coinFilter.has(c));
  el.posFilters.appendChild(makeChip(t("all"), allActive, () => {
    state.filterTouched = true;
    state.coinFilter = allActive
      ? new Set(DEFAULT_COINS.filter((c) => coins.includes(c)))
      : new Set(coins);
    renderFilterBar();
    applyPositionFilter();
  }));

  for (const coin of coins) {
    const active = state.coinFilter.has(coin);
    el.posFilters.appendChild(makeChip(coin, active, () => {
      state.filterTouched = true;
      if (state.coinFilter.has(coin)) state.coinFilter.delete(coin);
      else state.coinFilter.add(coin);
      renderFilterBar();
      applyPositionFilter();
    }));
  }
}

function makeChip(label, active, onClick) {
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "chip" + (active ? " active" : "");
  btn.textContent = label;
  btn.setAttribute("aria-pressed", String(active));
  btn.addEventListener("click", onClick);
  return btn;
}

function applyPositionFilter() {
  el.positionsList.innerHTML = "";
  const total = state.positions.length;

  if (total === 0) {
    el.noPositions.hidden = false;
    el.noFilteredPositions.hidden = true;
    el.posCount.textContent = "";
    return;
  }
  el.noPositions.hidden = true;

  const shown = state.positions.filter((p) => state.coinFilter.has(p.coin));
  el.posCount.textContent = t("ofCount", shown.length, total);

  if (shown.length === 0) {
    el.noFilteredPositions.hidden = false;
    return;
  }
  el.noFilteredPositions.hidden = true;

  for (const p of shown) {
    el.positionsList.appendChild(buildPositionCard(p));
  }
}

function buildPositionCard(p) {
  const size = Number(p.szi);
  const isLong = size >= 0;
  const upnl = Number(p.unrealizedPnl || 0);
  const liq = p.liquidationPx != null ? Number(p.liquidationPx) : null;
  // cumFunding.sinceOpen: positive = paid, negative = received. Flip sign for P/L view.
  const fundingRaw = p.cumFunding ? Number(p.cumFunding.sinceOpen) : null;
  const fundingPnl = fundingRaw != null ? -fundingRaw : null;
  // PnL % relative to margin used on this position (return on equity).
  const roe = p.returnOnEquity != null ? Number(p.returnOnEquity) * 100 : null;
  const pctStr = roe != null ? fmtPct(roe) : "";
  const upnlCls = upnl >= 0 ? "up" : "down";

  const item = document.createElement("div");
  item.className = "pos-item";
  item.innerHTML = `
    <div class="pos-top">
      <span class="coin"><span class="coin-name">${escapeHtml(p.coin)}</span><span class="side-tag ${isLong ? "side-long" : "side-short"}">${isLong ? t("long") : t("short")}</span></span>
      <div class="pos-pnl ${upnlCls}">
        <span class="pos-pnl-amt">${fmtUsd(upnl, { sign: true })}</span>
        ${pctStr ? `<span class="pos-pnl-pct">${pctStr}</span>` : ""}
      </div>
    </div>
    <div class="pos-grid">
      <div class="pcell">
        <span class="pcell-label">${t("size")}</span>
        <span class="pcell-value">${fmtNum(Math.abs(size))}</span>
      </div>
      <div class="pcell">
        <span class="pcell-label">${t("entry")}</span>
        <span class="pcell-value">${fmtUsd(p.entryPx, { dp: 2 })}</span>
      </div>
      <div class="pcell">
        <span class="pcell-label">${t("value")}</span>
        <span class="pcell-value">${fmtUsd(p.positionValue)}</span>
      </div>
      <div class="pcell">
        <span class="pcell-label">${t("liqPrice")}</span>
        <span class="pcell-value ${liq == null ? "muted" : "warn"}">${liq == null ? t("none") : fmtUsd(liq, { dp: 2 })}</span>
      </div>
      <div class="pcell">
        <span class="pcell-label">${t("funding")}</span>
        <span class="pcell-value ${fundingPnl == null ? "muted" : fundingPnl >= 0 ? "up" : "down"}">${fundingPnl == null ? "—" : fmtUsd(fundingPnl, { sign: true })}</span>
      </div>
      <div class="pcell">
        <span class="pcell-label">${t("leverage")}</span>
        <span class="pcell-value">${p.leverage ? escapeHtml(String(p.leverage.value)) + "×" : "—"}</span>
      </div>
    </div>`;
  return item;
}

function renderFills(fills, newTids) {
  const recent = fills.slice(0, 20);
  el.fillsList.innerHTML = "";
  el.fillsSection.hidden = false;

  if (recent.length === 0) {
    el.noFills.hidden = false;
    return;
  }
  el.noFills.hidden = true;

  for (const f of recent) {
    const closed = Number(f.closedPnl || 0);
    const item = document.createElement("div");
    item.className = "fill-item" + (newTids.has(f.tid) ? " flash" : "");
    const pnlHtml =
      closed !== 0
        ? `<div class="sub ${closed >= 0 ? "up" : "down"}">${fmtUsd(closed, { sign: true })}</div>`
        : "";
    const dir = f.dir || (f.side === "B" ? t("buy") : t("sell"));
    item.innerHTML = `
      <div class="fill-left">
        <span class="coin">${escapeHtml(f.coin)}</span>
        <span class="sub">${escapeHtml(dir)} · ${timeAgo(f.time)}</span>
      </div>
      <div class="fill-right">
        <div class="val">${fmtNum(f.sz)} @ ${fmtUsd(f.px, { dp: 2 })}</div>
        ${pnlHtml}
      </div>`;
    el.fillsList.appendChild(item);
  }
}

// ---------- notifications ----------
function updateNotifyUI() {
  const perm = "Notification" in window ? Notification.permission : "unsupported";
  el.notifyBtn.classList.remove("on", "denied");
  if (perm === "granted") {
    el.notifyBtn.classList.add("on");
    el.notifyLabel.textContent = t("notifOn");
  } else if (perm === "denied") {
    el.notifyBtn.classList.add("denied");
    el.notifyLabel.textContent = t("notifBlocked");
  } else if (perm === "unsupported") {
    el.notifyLabel.textContent = t("notifUnsupported");
    el.notifyBtn.disabled = true;
  } else {
    el.notifyLabel.textContent = t("enableNotif");
  }
}

async function requestNotify() {
  if (!("Notification" in window)) return;
  if (Notification.permission === "default") await Notification.requestPermission();
  updateNotifyUI();
}

function notifyNewFills(addr, newFills) {
  if (!("Notification" in window) || Notification.permission !== "granted") return;
  const count = newFills.length;
  const first = newFills[0];
  const who = shortAddr(addr);
  const title = count === 1 ? `${who}: new ${first.coin} fill` : `${who}: ${count} new fills`;
  const body =
    count === 1
      ? `${first.dir || first.side} ${fmtNum(first.sz)} @ ${fmtUsd(first.px)}`
      : `${who} just traded`;
  try {
    new Notification(title, {
      body,
      icon: "data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 100 100'><text y='.9em' font-size='90'>%F0%9F%91%81%EF%B8%8F</text></svg>",
      tag: "hl-fill-" + addr + "-" + first.tid,
    });
  } catch (e) {
    /* notification construction can throw on some mobile browsers */
  }
}

// Poll every tracked wallet for new fills so background wallets still notify.
async function checkAllWalletsForActivity(exclude) {
  for (const addr of state.wallets) {
    if (addr === exclude) continue;
    try {
      const fills = await apiPost({ type: "userFills", user: addr });
      handleFillDelta(addr, Array.isArray(fills) ? fills : []);
    } catch {
      /* ignore a single wallet's transient error */
    }
  }
}

// Update the per-wallet tid baseline and fire notifications for genuinely new fills.
function handleFillDelta(addr, fills) {
  const prev = state.lastFillTid[addr];
  if (state.seededTid[addr] && prev != null) {
    const newFills = fills.filter((f) => f.tid > prev);
    if (newFills.length > 0) notifyNewFills(addr, newFills);
  }
  if (fills.length > 0) {
    state.lastFillTid[addr] = Math.max(...fills.map((f) => f.tid));
  }
  state.seededTid[addr] = true;
  return fills;
}

// ---------- core refresh loop ----------
async function refresh() {
  if (!state.address) return;
  const active = state.address;
  setStatus(t("refreshing"), "live");
  try {
    const { clearing, fills } = await fetchWallet(active);

    // new-fill detection for the active wallet (drives the flash highlight)
    const prev = state.lastFillTid[active];
    const seeded = state.seededTid[active];
    const newTids = new Set();
    if (seeded && prev != null) {
      fills.filter((f) => f.tid > prev).forEach((f) => newTids.add(f.tid));
    }
    handleFillDelta(active, fills);

    renderSummary(clearing);
    renderPositions(clearing);
    renderFills(fills, newTids);
    setStatus(t("updated") + " " + new Date().toLocaleTimeString(localeTag()), "live");

    // background wallets: notify on their activity without switching view
    checkAllWalletsForActivity(active);
  } catch (e) {
    setStatus(e.message + " " + t("errorRetry"), "stale");
  }
}

function setStatus(text, mode) {
  el.statusBar.hidden = false;
  el.statusText.textContent = text;
  el.liveDot.classList.toggle("stale", mode === "stale");
}

function startPolling() {
  stopPolling();
  if (state.pollMs > 0) state.pollTimer = setInterval(refresh, state.pollMs);
}
function stopPolling() {
  if (state.pollTimer) clearInterval(state.pollTimer);
  state.pollTimer = null;
}

// ---------- wallet actions ----------
function addWallet(raw) {
  const clean = raw.trim().toLowerCase();
  if (!isValidAddress(clean)) {
    el.inputError.textContent = t("invalidAddr");
    el.inputError.hidden = false;
    return;
  }
  el.inputError.hidden = true;
  if (!state.wallets.includes(clean)) {
    state.wallets.push(clean);
  }
  el.addrInput.value = "";
  saveWallets();
  renderWalletBar();
  selectWallet(clean);
}

function selectWallet(addr) {
  if (!state.wallets.includes(addr)) return;
  state.address = addr;
  state.positions = [];
  state.coinFilter = new Set(DEFAULT_COINS);
  state.filterTouched = false;
  saveWallets();
  renderWalletBar();

  el.trackedAddr.textContent = shortAddr(addr);
  el.explorerLink.href = "https://hyperdash.com/address/" + addr;

  refresh();
  startPolling();
}

function removeWallet(addr) {
  const idx = state.wallets.indexOf(addr);
  if (idx === -1) return;
  state.wallets.splice(idx, 1);
  delete state.lastFillTid[addr];
  delete state.seededTid[addr];
  saveWallets();

  if (state.address === addr) {
    if (state.wallets.length > 0) {
      selectWallet(state.wallets[Math.max(0, idx - 1)]);
    } else {
      // no wallets left — reset the view
      state.address = null;
      stopPolling();
      localStorage.removeItem(LS_ACTIVE);
      el.summarySection.hidden = true;
      el.positionsSection.hidden = true;
      el.fillsSection.hidden = true;
      el.statusBar.hidden = true;
      renderWalletBar();
    }
  } else {
    renderWalletBar();
  }
}

// ---------- theme ----------
function applyTheme(mode) {
  const root = document.documentElement;
  if (mode === "system") {
    const dark = window.matchMedia("(prefers-color-scheme: dark)").matches;
    root.setAttribute("data-theme", dark ? "dark" : "light");
  } else {
    root.setAttribute("data-theme", mode);
  }
  el.themeToggle.querySelector(".theme-glyph").textContent =
    mode === "light" ? "☀" : mode === "dark" ? "☾" : "◐";
}

function cycleTheme() {
  const order = ["system", "light", "dark"];
  const current = localStorage.getItem(LS_THEME) || "dark";
  const next = order[(order.indexOf(current) + 1) % order.length];
  localStorage.setItem(LS_THEME, next);
  applyTheme(next);
}

// ---------- i18n application ----------
function applyLang(lang) {
  LANG = I18N[lang] ? lang : "en";
  localStorage.setItem(LS_LANG, LANG);
  document.documentElement.setAttribute("lang", LANG);
  if (el.langSelect) el.langSelect.value = LANG;

  // swap static text nodes tagged with data-i18n
  document.querySelectorAll("[data-i18n]").forEach((node) => {
    const key = node.getAttribute("data-i18n");
    const val = t(key);
    if (typeof val === "string") node.textContent = val;
  });
  // swap tagged attributes, e.g. placeholder
  document.querySelectorAll("[data-i18n-attr]").forEach((node) => {
    node.getAttribute("data-i18n-attr").split(",").forEach((pair) => {
      const [attr, key] = pair.split(":");
      const val = t(key.trim());
      if (typeof val === "string") node.setAttribute(attr.trim(), val);
    });
  });

  updateNotifyUI();
  renderWalletBar();
  // re-render dynamic content in the new language
  if (state.address) {
    renderFilterBar();
    applyPositionFilter();
  }
}

// ---------- collapsible recent fills ----------
function setFillsOpen(open) {
  el.fillsBody.classList.toggle("collapsed", !open);
  el.fillsToggle.setAttribute("aria-expanded", String(open));
  localStorage.setItem(LS_FILLS_OPEN, open ? "1" : "0");
}
function toggleFills() {
  setFillsOpen(el.fillsToggle.getAttribute("aria-expanded") !== "true");
}

// ---------- init ----------
function init() {
  const savedTheme = localStorage.getItem(LS_THEME) || "dark";
  applyTheme(savedTheme);
  window.matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => {
    if ((localStorage.getItem(LS_THEME) || "dark") === "system") applyTheme("system");
  });

  // language: saved choice, else browser preference, else English
  const savedLang = localStorage.getItem(LS_LANG);
  const browserZh = (navigator.language || "").toLowerCase().startsWith("zh");
  applyLang(savedLang || (browserZh ? "zh-CN" : "en"));
  el.langSelect.addEventListener("change", () => applyLang(el.langSelect.value));

  // collapsible fills: restore last state (default open)
  setFillsOpen(localStorage.getItem(LS_FILLS_OPEN) !== "0");
  el.fillsToggle.addEventListener("click", toggleFills);

  // re-fit metric text when the viewport width changes
  let resizeRaf = null;
  window.addEventListener("resize", () => {
    if (resizeRaf) cancelAnimationFrame(resizeRaf);
    resizeRaf = requestAnimationFrame(fitMetrics);
  });

  el.trackBtn.addEventListener("click", () => addWallet(el.addrInput.value));
  el.addrInput.addEventListener("keydown", (e) => {
    if (e.key === "Enter") addWallet(el.addrInput.value);
  });
  el.refreshBtn.addEventListener("click", refresh);
  el.notifyBtn.addEventListener("click", requestNotify);
  el.themeToggle.addEventListener("click", cycleTheme);
  el.pollSelect.addEventListener("change", () => {
    state.pollMs = Number(el.pollSelect.value);
    startPolling();
  });

  document.addEventListener("visibilitychange", () => {
    if (document.hidden) {
      stopPolling();
    } else if (state.address) {
      refresh();
      startPolling();
    }
  });

  // load tracked wallets and select the last-active one
  state.wallets = loadWallets();
  renderWalletBar();
  if (state.wallets.length > 0) {
    const active = localStorage.getItem(LS_ACTIVE);
    selectWallet(state.wallets.includes(active) ? active : state.wallets[0]);
  }
}

init();