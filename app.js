// HL Wallet Tracker — client-side only. No backend, no keys, no secrets.
// Data source: Hyperliquid public info API (CORS-open POST endpoint).

const API_URL = "https://api.hyperliquid.xyz/info";
const LS_WALLETS = "hl_wallets";      // JSON array of tracked addresses
const LS_ACTIVE = "hl_active_addr";   // currently selected address
const LS_THEME = "hl_theme";          // "dark" | "light" | "system"
const LS_ADDR_LEGACY = "hl_tracked_addr"; // migrate from single-wallet MVP

const $ = (id) => document.getElementById(id);

const el = {
  addrInput: $("addrInput"),
  trackBtn: $("trackBtn"),
  inputError: $("inputError"),
  notifyBtn: $("notifyBtn"),
  notifyLabel: $("notifyLabel"),
  pollSelect: $("pollSelect"),
  themeToggle: $("themeToggle"),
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
function fmtUsd(n, { sign = false } = {}) {
  const num = Number(n);
  if (!isFinite(num)) return "—";
  const s = num.toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 2 });
  return sign && num > 0 ? "+" + s : s;
}

function fmtNum(n, dp = 4) {
  const num = Number(n);
  if (!isFinite(num)) return "—";
  return num.toLocaleString("en-US", { maximumFractionDigits: dp });
}

function shortAddr(a) {
  return a.slice(0, 6) + "…" + a.slice(-4);
}

function isValidAddress(a) {
  return /^0x[0-9a-fA-F]{40}$/.test(a.trim());
}

function timeAgo(ms) {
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
    close.setAttribute("aria-label", "Remove " + shortAddr(addr));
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
  el.posFilters.appendChild(makeChip("All", allActive, () => {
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
  el.posCount.textContent = `${shown.length} of ${total}`;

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

  const item = document.createElement("div");
  item.className = "pos-item";
  item.innerHTML = `
    <div class="pos-top">
      <div class="pos-left">
        <span class="coin"><span class="coin-name">${escapeHtml(p.coin)}</span><span class="side-tag ${isLong ? "side-long" : "side-short"}">${isLong ? "LONG" : "SHORT"}</span></span>
        <span class="sub">Size ${fmtNum(Math.abs(size))} · Entry ${fmtUsd(p.entryPx)}</span>
      </div>
      <div class="pos-right">
        <div class="val">${fmtUsd(p.positionValue)}</div>
        <div class="sub ${upnl >= 0 ? "up" : "down"}">${fmtUsd(upnl, { sign: true })}</div>
      </div>
    </div>
    <div class="pos-meta">
      <div class="meta-cell">
        <span class="meta-label">Liq. price</span>
        <span class="meta-value ${liq == null ? "muted" : "warn"}">${liq == null ? "None" : fmtUsd(liq)}</span>
      </div>
      <div class="meta-cell">
        <span class="meta-label">Funding</span>
        <span class="meta-value ${fundingPnl == null ? "muted" : fundingPnl >= 0 ? "up" : "down"}">${fundingPnl == null ? "—" : fmtUsd(fundingPnl, { sign: true })}</span>
      </div>
      <div class="meta-cell">
        <span class="meta-label">Leverage</span>
        <span class="meta-value">${p.leverage ? escapeHtml(String(p.leverage.value)) + "×" : "—"}</span>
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
    item.innerHTML = `
      <div class="fill-left">
        <span class="coin">${escapeHtml(f.coin)}</span>
        <span class="sub">${escapeHtml(f.dir || (f.side === "B" ? "Buy" : "Sell"))} · ${timeAgo(f.time)}</span>
      </div>
      <div class="fill-right">
        <div class="val">${fmtNum(f.sz)} @ ${fmtUsd(f.px)}</div>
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
    el.notifyLabel.textContent = "Notifications on";
  } else if (perm === "denied") {
    el.notifyBtn.classList.add("denied");
    el.notifyLabel.textContent = "Notifications blocked";
  } else if (perm === "unsupported") {
    el.notifyLabel.textContent = "Notifications unsupported";
    el.notifyBtn.disabled = true;
  } else {
    el.notifyLabel.textContent = "Enable notifications";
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
  setStatus("Refreshing…", "live");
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
    setStatus("Updated " + new Date().toLocaleTimeString(), "live");

    // background wallets: notify on their activity without switching view
    checkAllWalletsForActivity(active);
  } catch (e) {
    setStatus("Error: " + e.message + " — will retry", "stale");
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
    el.inputError.textContent = "Enter a valid 0x address (40 hex chars).";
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

// ---------- init ----------
function init() {
  const savedTheme = localStorage.getItem(LS_THEME) || "dark";
  applyTheme(savedTheme);
  window.matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => {
    if ((localStorage.getItem(LS_THEME) || "dark") === "system") applyTheme("system");
  });

  updateNotifyUI();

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