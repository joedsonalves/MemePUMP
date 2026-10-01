// MemePUMP dashboard. Everything that comes from the feed — coin names,
// symbols, wallet names — is text anyone can choose, so every value goes
// through esc() before it touches innerHTML, and links are only built from
// addresses that pass a strict pattern.
'use strict';

const $ = (sel, root = document) => root.querySelector(sel);
const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ESC[c]);
const SOL = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const EVM = /^0x[0-9a-fA-F]{40}$/;

const fmt = {
  usd(n, digits = 2) {
    if (n === null || n === undefined || !Number.isFinite(n)) return '—';
    const s = Math.abs(n).toLocaleString('pt-BR', { minimumFractionDigits: digits, maximumFractionDigits: digits });
    return (n < 0 ? '−' : '') + 'US$ ' + s;
  },
  signed(n) {
    if (n === null || n === undefined || !Number.isFinite(n)) return '—';
    return (n > 0 ? '+' : n < 0 ? '−' : '') + 'US$ ' + Math.abs(n).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  },
  pct(n) {
    if (n === null || n === undefined || !Number.isFinite(n)) return '—';
    return (n > 0 ? '+' : n < 0 ? '−' : '') + Math.abs(n).toFixed(2).replace('.', ',') + '%';
  },
  price(p) {
    if (!p || !Number.isFinite(p)) return '—';
    return p >= 1 ? p.toFixed(4) : p.toPrecision(4);
  },
  compact(n) {
    if (n === null || n === undefined || !Number.isFinite(n)) return '—';
    const a = Math.abs(n);
    if (a >= 1e6) return (n / 1e6).toFixed(2).replace('.', ',') + ' mi';
    if (a >= 1e3) return (n / 1e3).toFixed(1).replace('.', ',') + ' mil';
    return n.toFixed(0);
  },
  time(ts) {
    return ts ? new Date(ts).toLocaleTimeString('pt-BR', { hour12: false }) : '—';
  },
  ago(ts, now = Date.now()) {
    if (!ts) return '—';
    const s = Math.max(0, Math.round((now - ts) / 1000));
    if (s < 60) return s + ' s';
    if (s < 3600) return Math.floor(s / 60) + ' min';
    if (s < 86400) return Math.floor(s / 3600) + ' h ' + Math.floor((s % 3600) / 60) + ' min';
    return Math.floor(s / 86400) + ' d';
  },
  dur(ms) {
    if (!Number.isFinite(ms)) return '—';
    if (ms < 1000) return ms + ' ms';
    if (ms < 60_000) return (ms / 1000).toFixed(1).replace('.', ',') + ' s';
    return fmt.ago(Date.now() - ms);
  },
  short(a) {
    return a ? String(a).slice(0, 4) + '…' + String(a).slice(-4) : '—';
  },
};

const CHAINS = { solana: 'Solana', 'eip155:1': 'Ethereum', 'eip155:8453': 'Base', 'eip155:56': 'BSC', evm: 'EVM' };
const chainName = (c) => CHAINS[c] || c || '—';
// pump.fun's green seal, drawn small for the header pill.
const SEAL_ICON = `<svg class="seal" viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M12 1.5l2.6 1.9 3.2-.2 1 3 2.7 1.8-1 3 1 3-2.7 1.8-1 3-3.2-.2L12 22.5l-2.6-1.9-3.2.2-1-3-2.7-1.8 1-3-1-3 2.7-1.8 1-3 3.2.2z"/><path d="M8 12.2l2.7 2.7L16.2 9.4" fill="none" stroke="#fff" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
const EXIT = { tp: 'take profit', trail: 'trailing stop', sl: 'stop loss', time: 'tempo máximo', manual: 'venda manual', target_sold: 'alvo vendeu' };
const STATUS = { opening: 'comprando', open: 'aberta', closing: 'vendendo', closed: 'fechada', failed: 'falhou' };

// I only replace a piece of the page when its markup actually changed, so a
// button under my mouse is not swapped for an identical copy mid-click.
function setHTML(el, html) {
  if (el && el.__html !== html) {
    el.innerHTML = html;
    el.__html = html;
  }
}

// Each card gets its stable skeleton once: buttons and inputs live in parts
// that do not change with every price.
function skeleton(card, html) {
  const body = $(`${card} .body`);
  if (!body.dataset.built) {
    body.innerHTML = html;
    body.dataset.built = '1';
  }
}

function coinLink(mint, label) {
  const text = esc(label || fmt.short(mint));
  return SOL.test(mint) || EVM.test(mint) ? `<a href="https://pump.fun/coin/${esc(mint)}" target="_blank" rel="noopener noreferrer">${text}</a>` : text;
}
function profileLink(addr, label) {
  const text = esc(label || fmt.short(addr));
  return SOL.test(addr) ? `<a href="https://pump.fun/profile/${esc(addr)}" target="_blank" rel="noopener noreferrer">${text}</a>` : text;
}

// ── state, transport ──────────────────────────────────────────────────

let S = null;
let settingsBuilt = false;
let logBuilt = false;

async function post(url, body = {}) {
  const res = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const j = await res.json().catch(() => ({ ok: false, error: 'resposta inválida do servidor' }));
  if (!j.ok) throw new Error(j.error || 'falhou');
  return j;
}

let toastTimer = null;
function toast(msg, isError = false) {
  const t = $('#toast');
  t.textContent = msg;
  t.className = 'toast' + (isError ? ' error' : '');
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (t.hidden = true), isError ? 6000 : 3500);
}

async function act(fn, okMsg) {
  try {
    const r = await fn();
    if (okMsg) toast(typeof okMsg === 'function' ? okMsg(r) : okMsg);
    return r;
  } catch (e) {
    toast(e.message, true);
    return null;
  }
}

function confirmDialog(title, html, okLabel = 'Confirmar', danger = false) {
  return new Promise((resolve) => {
    $('#modal-title').textContent = title;
    $('#modal-text').innerHTML = html;
    const ok = $('#modal-ok');
    ok.textContent = okLabel;
    ok.className = 'btn ' + (danger ? 'danger' : 'primary');
    $('#modal').hidden = false;
    const done = (v) => {
      $('#modal').hidden = true;
      ok.onclick = null;
      $('#modal-cancel').onclick = null;
      resolve(v);
    };
    ok.onclick = () => done(true);
    $('#modal-cancel').onclick = () => done(false);
  });
}

function connect() {
  const es = new EventSource('/api/events');
  es.addEventListener('state', (e) => {
    S = JSON.parse(e.data);
    render();
  });
  es.addEventListener('price', (e) => {
    if (!S) return;
    S.position = JSON.parse(e.data);
    renderPosition();
  });
  es.addEventListener('feed', (e) => {
    if (!S) return;
    S.feed = JSON.parse(e.data);
    renderPills();
    renderHealth();
  });
  es.addEventListener('log', (e) => appendLog(JSON.parse(e.data)));
  es.onopen = () => document.body.classList.remove('offline');
  es.onerror = () => {
    document.body.classList.add('offline');
    renderPills();
  };
}

// ── header ────────────────────────────────────────────────────────────

function feedPill(name, f, enabled = true) {
  if (!enabled) return `<span class="pill"><span class="dot"></span>${name} desligado</span>`;
  if (!f) return `<span class="pill wait"><span class="dot"></span>${name}…</span>`;
  const fresh = f.lastMsgAt && Date.now() - f.lastMsgAt < 10_000;
  const cls = f.connected && fresh ? 'ok' : f.connected ? 'wait' : 'bad';
  const rate = f.connected ? `${Math.round(f.msgsPerSec)}/s · ${Math.round(f.kibPerSec)} KiB/s` : 'desconectado';
  return `<span class="pill ${cls}" title="${esc(f.lastError || '')}"><span class="dot"></span>${name} ${rate}</span>`;
}

function renderPills() {
  if (!S) return;
  const offline = document.body.classList.contains('offline');
  const b = S.browser;
  const browser =
    b.status === 'connected' && b.loggedIn
      ? `<span class="pill ok"><span class="dot"></span>Chrome logado ${esc(fmt.short(b.address))}</span>`
      : b.status === 'connected'
        ? `<span class="pill wait"><span class="dot"></span>Chrome sem login</span>`
        : b.status === 'starting'
          ? `<span class="pill wait"><span class="dot"></span>Chrome abrindo…</span>`
          : `<span class="pill bad" title="${esc(b.lastError)}"><span class="dot"></span>Chrome fechado</span>`;
  setHTML($('#mode-slot'), S.mode === 'live' ? `<span class="pill mode-live" id="mode-pill" title="Clique para voltar ao papel">REAL</span>` : `<span class="pill mode-paper" id="mode-pill" title="Clique para ligar o modo real">PAPEL</span>`);
  setHTML(
    $('#strategy-slot'),
    S.strategy === 'verified'
      ? `<span class="pill strat-seal" id="strategy-pill" title="Entrada: selo verde. Clique para voltar ao copytrade">${SEAL_ICON} SELO VERDE</span>`
      : `<span class="pill strat-copy" id="strategy-pill" title="Entrada: copytrade. Clique para trocar para o selo verde">COPYTRADE</span>`,
  );
  setHTML($('#pills'), [
    S.paused ? `<span class="pill wait"><span class="dot"></span>PAUSADO</span>` : '',
    offline ? `<span class="pill bad"><span class="dot"></span>painel sem conexão</span>` : '',
    feedPill('Solana', S.feed.solana),
    feedPill('EVM', S.feed.evm, S.settings.values.EVM_FEED_ENABLED),
    browser,
  ].join(''));
  $('#btn-pause').textContent = S.paused ? 'Retomar' : 'Pausar';
  $('#btn-pause').className = 'btn' + (S.paused ? ' primary' : '');
}

function renderBanner() {
  const parts = [];
  const p = S.bank.pending;
  if (p) {
    parts.push(`<span>Resgate pendente de <b>${fmt.usd(p.amount_usd)}</b> (${esc(p.reason)}). Retire no pump.fun para a Phantom e confirme — até lá não entro em moedas novas.</span>
      <button class="btn small primary" data-action="sweep-confirm">Já retirei</button>
      <button class="btn small" data-action="sweep-ignore">Ignorar</button>`);
  }
  if (S.strategy === 'copy' && !S.targets.list.length) parts.push(`<span>Nenhum alvo fixado. Rastreie o ranking para começar.</span><button class="btn small primary" data-action="track">Rastrear top ${esc(S.settings.values.TRACK_SIZE)}</button>`);
  const needsBrowser = S.mode === 'live' || S.settings.values.PAPER_USES_BROWSER;
  if (needsBrowser && !(S.browser.status === 'connected' && S.browser.loggedIn)) {
    parts.push(`<span>O Chrome do bot ${S.browser.status === 'connected' ? 'está aberto mas <b>sem login</b>: entre no pump.fun nele uma vez (Google)' : 'não está aberto'}.</span><button class="btn small" data-action="browser-open">Abrir Chrome do bot</button>`);
  }
  const el = $('#banner');
  el.hidden = !parts.length;
  setHTML(el, parts.join('<span class="muted">·</span>'));
}

// ── bank ──────────────────────────────────────────────────────────────

function renderBank() {
  skeleton('#card-bank', `<div id="bank-main"></div><div class="row" id="bank-actions"></div><div id="bank-sweeps"></div>`);
  const b = S.bank;
  const t = b.today;
  const ceilingPct = b.ceiling > 0 ? Math.min(100, (b.balance_usd / b.ceiling) * 100) : 0;
  setHTML(
    $('#bank-main'),
    `<div class="muted">Saldo ${S.mode === 'live' ? 'no pump.fun' : 'de papel'}</div>
    <div class="big">${fmt.usd(b.balance_usd)}</div>
    ${b.ceiling > 0 && b.sweepsEnabled ? `<div class="bar"><i style="width:${ceilingPct.toFixed(1)}%"></i></div><div class="bar-legend"><span>base ${fmt.usd(b.base, 0)}</span><span>teto ${fmt.usd(b.ceiling, 0)}</span></div>` : `<div class="muted" style="margin-top:8px">${b.sweepsEnabled ? 'sem teto' : 'resgates desligados'}</div>`}
    <div class="kv">
      <div><span>Hoje</span><b class="${t.pnlUsd > 0 ? 'gain' : t.pnlUsd < 0 ? 'loss' : ''}">${fmt.signed(t.pnlUsd)}</b></div>
      <div><span>Vitórias / derrotas</span><b>${t.wins} / ${t.losses}</b></div>
      <div><span>Phantom (simulado)</span><b>${fmt.usd(b.phantom_usd)}</b></div>
    </div>`,
  );
  setHTML(
    $('#bank-actions'),
    `<button class="btn" data-action="sweep" ${S.position ? 'disabled' : ''} title="Manda tudo acima da base para a Phantom">Resgatar agora (simulado)</button>
    ${S.mode === 'paper' ? `<button class="btn ghost small" data-action="bank-reset" ${S.position ? 'disabled' : ''}>Zerar banca de papel</button>` : ''}`,
  );
  const sweeps = b.sweeps
    .slice(0, 5)
    .map((s) => `<tr><td>${fmt.time(s.at)}</td><td class="num">${fmt.usd(s.amount_usd)}</td><td>${esc(s.reason)}</td><td><span class="chip ${s.status === 'pending' ? 'warn' : s.status === 'done' ? 'gain' : ''}">${esc(s.status === 'simulated' ? 'simulado' : s.status === 'pending' ? 'pendente' : s.status === 'done' ? 'retirado' : s.status)}</span></td></tr>`)
    .join('');
  setHTML($('#bank-sweeps'), sweeps ? `<div class="table-wrap" style="margin-top:12px"><table><thead><tr><th>Hora</th><th class="num">Valor</th><th>Motivo</th><th>Status</th></tr></thead><tbody>${sweeps}</tbody></table></div>` : '');
}

// ── position ──────────────────────────────────────────────────────────

function latencyChips(json) {
  if (!json) return '';
  let l;
  try {
    l = JSON.parse(json);
  } catch {
    return '';
  }
  const names = { block_to_signal: 'bloco→sinal', seal_wait: 'selo→preço', profile_check: 'perfil', browser: 'Chrome', page: 'página', max: 'MAX', click: 'clique', confirm: 'confirmação', price: 'preço', signal_to_fill: 'sinal→compra', total: 'execução' };
  return Object.entries(l)
    .filter(([k]) => names[k])
    .map(([k, v]) => `<span class="chip" title="${esc(k)}">${names[k]} ${fmt.dur(v)}</span>`)
    .join(' ');
}

// Where each exit rule sells, said twice so it cannot be misread: the value
// the position will be worth, and what that means in dollars and percent
// against the cost. "Stop loss em US$ 59,15" read like a loss of $59; it is
// the value at which I sell, which is a loss of $19.72.
function exitChips(p, tp) {
  const cost = p.cost_usd || 0;
  const vs = (value) => (cost > 0 ? ` (${fmt.signed(value - cost)} · ${fmt.pct(((value - cost) / cost) * 100)})` : '');
  const chips = [];
  if (p.exit_mode === 'trailing') {
    const t = p.trail;
    if (!t) chips.push('<span class="chip">trailing</span>');
    else if (t.armed) chips.push(`<span class="chip gain">trailing armado · pico ${fmt.usd(t.peak_value)} · vende com valor de ${fmt.usd(t.stop_value)}${vs(t.stop_value)}</span>`);
    else chips.push(`<span class="chip info">trailing arma com valor de ${fmt.usd(t.arm_value)}${vs(t.arm_value)}</span>`);
  } else if (tp > 0 && cost > 0) {
    const at = cost * (1 + tp / 100);
    chips.push(`<span class="chip gain">stop win: vende com valor de ${fmt.usd(at)}${vs(at)}</span>`);
  }
  chips.push(p.stop_value ? `<span class="chip loss">stop loss: vende com valor de ${fmt.usd(p.stop_value)}${vs(p.stop_value)}</span>` : '<span class="chip warn">sem stop loss</span>');
  return chips.join(' ');
}

// The sell button sits in its own slot that only changes with the
// position's status, so four price updates a second never replace it.
function renderPosition() {
  skeleton('#card-position', `<div id="pos-main"></div><div class="row" id="pos-actions"></div>`);
  const p = S.position;
  if (!p) {
    const v = S.settings.values;
    const exit = v.EXIT_MODE === 'trailing' ? `o trailing arma em +${esc(v.TAKE_PROFIT_PCT)}%` : `saio a +${esc(v.TAKE_PROFIT_PCT)}%`;
    if (S.strategy === 'verified') {
      setHTML(
        $('#pos-main'),
        `<div class="empty">Sem posição — esperando uma moeda ganhar o selo verde.<br><span class="muted">Lista com ${S.seal.size || '—'} moedas, lida a cada ${esc(S.seal.pollSec)} s → entro com tudo quando o feed mostrar a moeda negociando; ${exit}.</span></div>`,
      );
    } else {
      const n = S.targets.list.filter((t) => !t.paused).length;
      setHTML($('#pos-main'), `<div class="empty">Sem posição — vigiando <b>${n}</b> ${n === 1 ? 'alvo' : 'alvos'} em tempo real.<br><span class="muted">Compra de alvo ≥ ${fmt.usd(v.MIN_TARGET_BUY_USD, 0)} → entro com tudo; ${exit}.</span></div>`);
    }
    setHTML($('#pos-actions'), '');
    return;
  }
  const target = S.targets.list.find((t) => t.sol_address === p.target_sol);
  const head = `<div class="coin"><span class="sym">${coinLink(p.mint, p.symbol || p.name || fmt.short(p.mint))}</span>
    <span class="chip ${p.mode === 'live' ? 'loss' : 'info'}">${p.mode === 'live' ? 'real' : 'papel'}</span>
    <span class="chip">${esc(chainName(p.chain))}</span>
    <span class="chip">${esc(STATUS[p.status] || p.status)}</span>
    ${p.strategy === 'verified' ? '<span class="chip gain">selo verde</span>' : `<span class="muted">copiando ${profileLink(p.target_sol, target?.username || '')}</span>`}</div>`;
  if (p.status === 'opening') {
    setHTML($('#pos-main'), `${head}<div class="row"><span class="spinner"></span> Comprando… ${fmt.ago(p.opened_at)}</div>`);
    setHTML($('#pos-actions'), `<button class="btn danger" data-action="sell">Vender assim que entrar</button>`);
    return;
  }
  const pnl = p.pnl_pct_now;
  const tp = S.settings.values.TAKE_PROFIT_PCT;
  const progress = tp > 0 && Number.isFinite(pnl) ? Math.max(0, Math.min(100, (pnl / tp) * 100)) : 0;
  setHTML(
    $('#pos-main'),
    `${head}
    <div class="big ${pnl > 0 ? 'gain' : pnl < 0 ? 'loss' : ''}" style="margin-top:10px">${fmt.pct(pnl)}</div>
    ${tp > 0 ? `<div class="bar ${pnl < 0 ? 'loss' : ''}"><i style="width:${progress.toFixed(1)}%"></i></div><div class="bar-legend"><span>entrada</span><span>${p.exit_mode === 'trailing' ? `arma o trailing em +${esc(tp)}%` : `take profit +${esc(tp)}%`}</span></div>` : ''}
    <div class="kv">
      <div><span>Custo</span><b>${fmt.usd(p.cost_usd)}</b></div>
      <div><span>Valor agora</span><b>${fmt.usd(p.value_now)}</b></div>
      <div><span>Preço de entrada</span><b>${fmt.price(p.entry_price_usd)}</b></div>
      <div><span>Preço agora</span><b>${fmt.price(p.price_now)}</b></div>
      <div><span>Preço do TP</span><b>${fmt.price(p.tp_price)}</b></div>
      <div><span>Tempo</span><b>${fmt.ago(p.opened_at)}</b></div>
    </div>
    ${p.error ? `<div class="row warn">${esc(p.error)}</div>` : ''}
    <div class="row">${exitChips(p, tp)}</div>
    <div class="row">${latencyChips(p.latency)}</div>`,
  );
  setHTML($('#pos-actions'), `<button class="btn danger" data-action="sell" ${p.status === 'closing' ? 'disabled' : ''}>${p.status === 'closing' ? 'Vendendo…' : 'Vender agora (100%)'}</button>`);
}

// ── targets ───────────────────────────────────────────────────────────

// The toolbar is built once: what I type there must survive every update.
function renderTargets() {
  const v = S.settings.values;
  skeleton(
    '#card-targets',
    `<div class="toolbar">
      <label>Top N<input type="number" id="trk-size" min="1" max="100" step="1" value="${esc(v.TRACK_SIZE)}"></label>
      <label>Período<select id="trk-period">${[['daily', '1D'], ['weekly', '1W'], ['monthly', '1M']].map(([k, l]) => `<option value="${k}" ${v.TRACK_PERIOD === k ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
      <label>Ordenação<select id="trk-sort">${[['combined', 'Combinado (Lucro)'], ['realized', 'Realizado'], ['unrealized', 'Não realizado']].map(([k, l]) => `<option value="${k}" ${v.TRACK_SORT === k ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
      <button class="btn primary" data-action="track">Rastrear e fixar</button>
      <span style="flex:1"></span>
      <label>Adicionar carteira<input type="text" id="add-addr" class="wide" placeholder="endereço Solana" spellcheck="false"></label>
      <button class="btn" data-action="target-add">Adicionar</button>
    </div>
    <div class="muted" style="margin-bottom:8px"><span id="targets-info"></span> <button class="btn small ghost" data-action="triage" id="btn-triage">Rodar triagem agora</button></div>
    <div id="targets-table"></div>`,
  );
  const list = S.targets.list;
  const active = S.targets.active;
  const withEvm = list.filter((t) => t.evm_address).length;
  const tr = S.triage;
  setHTML(
    $('#targets-info'),
    `${active ? `Lista #${esc(active.id)} · ${esc(active.source === 'triage' ? 'triagem' : active.source === 'manual' ? 'manual' : 'ranking')} · ${esc(active.note || '')} · fixada às ${fmt.time(active.created_at)} · ${list.length} alvos · EVM ${withEvm}/${list.length}` : 'Nenhuma lista fixada ainda.'}
      · Triagem: ${tr.running ? `<span class="spinner"></span> ${esc(tr.step)}` : tr.error ? `<span class="loss">${esc(tr.error)}</span>` : tr.last ? `última às ${fmt.time(tr.last.at)} (${esc(tr.last.model)}/${esc(tr.last.effort)})` : v.TRIAGE_ENABLED ? 'ligada' : 'desligada'}`,
  );
  $('#btn-triage').disabled = tr.running || !list.length;
  const rows = list
    .map(
      (t) => `<tr class="${t.paused ? 'paused' : ''}">
      <td class="num">${esc(t.rank ?? '')}</td>
      <td>${profileLink(t.sol_address, t.username || fmt.short(t.sol_address))}</td>
      <td class="mono">${esc(fmt.short(t.sol_address))}</td>
      <td class="mono">${t.evm_address ? esc(fmt.short(t.evm_address)) : t.evm_checked_at ? '<span class="muted">—</span>' : '<span class="muted">…</span>'}</td>
      <td class="num ${t.pnl_usd > 0 ? 'gain' : ''}">${fmt.usd(t.pnl_usd, 0)}</td>
      <td class="num">${esc(t.buys_seen)}</td>
      <td>${t.last_buy_at ? fmt.time(t.last_buy_at) : '—'}</td>
      <td class="wrap muted">${esc(t.note || '')}</td>
      <td><button class="btn small" data-action="target-pause" data-id="${esc(t.id)}" data-paused="${t.paused ? 0 : 1}">${t.paused ? 'Retomar' : 'Pausar'}</button>
          <button class="btn small ghost" data-action="target-remove" data-id="${esc(t.id)}">Remover</button></td>
    </tr>`,
    )
    .join('');
  setHTML(
    $('#targets-table'),
    list.length
      ? `<div class="table-wrap"><table><thead><tr><th class="num">#</th><th>Nome</th><th>Carteira</th><th>EVM</th><th class="num">Lucro (ranking)</th><th class="num">Compras vistas</th><th>Última compra</th><th>Nota</th><th></th></tr></thead><tbody>${rows}</tbody></table></div>`
      : '<div class="empty">Sem alvos.</div>',
  );
}

// ── P&L calendar ──────────────────────────────────────────────────────

// The month on screen and what the server said about it. The mode follows
// the bot's until I pick one in the card. I read the month again when a
// trade closes (the signature changes) or when I move to another month.
const cal = { year: 0, month: 0, mode: '', data: null, sig: '' };
const pad2 = (n) => String(n).padStart(2, '0');
const calMode = () => cal.mode || S.mode;
const WEEKDAYS = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];

// Today in my trading time zone, the one the server groups the days by.
function tzToday() {
  const p = {};
  try {
    for (const x of new Intl.DateTimeFormat('en-US', { timeZone: S.settings.values.TIMEZONE, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date())) p[x.type] = x.value;
  } catch {
    const n = new Date();
    Object.assign(p, { year: String(n.getFullYear()), month: pad2(n.getMonth() + 1), day: pad2(n.getDate()) });
  }
  return { year: Number(p.year), month: Number(p.month), key: `${p.year}-${p.month}-${p.day}` };
}

function calToday() {
  const t = tzToday();
  cal.year = t.year;
  cal.month = t.month;
}

async function loadCalendar() {
  if (!cal.year) calToday();
  const want = `${cal.year}-${cal.month}-${calMode()}`;
  try {
    const j = await (await fetch(`/api/calendar?year=${cal.year}&month=${cal.month}&mode=${calMode()}`)).json();
    // A reply for a month I already left is dropped.
    if (j.ok && want === `${cal.year}-${cal.month}-${calMode()}`) {
      cal.data = j;
      renderCalendar();
    }
  } catch {
    cal.sig = ''; // the next state update tries again
  }
}

// A phone has room for about four characters per day, so each cell also
// carries a short form (whole dollars, wins/losses as 7/15) that the
// stylesheet swaps in on narrow screens.
function calShort(n) {
  const a = Math.abs(n);
  const s = a >= 1000 ? (a / 1000).toFixed(1).replace('.', ',') + 'k' : String(Math.round(a));
  return (s === '0' ? '' : n > 0 ? '+' : n < 0 ? '−' : '') + s;
}

function calDay(n, d, isToday) {
  const cls = !d ? 'idle' : d.pnlUsd > 0 ? 'gain' : d.pnlUsd < 0 ? 'loss' : '';
  const tip = d ? `Melhor operação ${fmt.signed(d.bestUsd)} · pior ${fmt.signed(d.worstUsd)} · investido no dia ${fmt.usd(d.costUsd)}` : '';
  const body = d
    ? `<div class="cal-pnl"><span class="long">${fmt.signed(d.pnlUsd)}</span><span class="short">${calShort(d.pnlUsd)}</span></div>
       <div class="cal-wl"><span class="long"><span class="gain">${d.wins} ${d.wins === 1 ? 'win' : 'wins'}</span> · <span class="loss">${d.losses} loss</span></span><span class="short"><span class="gain">${d.wins}</span>/<span class="loss">${d.losses}</span></span></div>
       <div class="cal-sub">${d.trades} ${d.trades === 1 ? 'operação' : 'operações'} · ${Math.round((d.wins / d.trades) * 100)}%</div>`
    : '';
  return `<div class="cal-day ${cls}${isToday ? ' today' : ''}"${tip ? ` title="${esc(tip)}"` : ''}><div class="cal-n">${n}</div>${body}</div>`;
}

function calSummary(t) {
  if (!t) return '<span class="muted">Carregando…</span>';
  if (!t.trades) return '<span class="muted">Nenhuma operação fechada neste mês.</span>';
  const day = (k) => Number(k.slice(8));
  const parts = [
    `Mês <b class="${t.pnlUsd > 0 ? 'gain' : t.pnlUsd < 0 ? 'loss' : ''}">${fmt.signed(t.pnlUsd)}</b>`,
    `${t.trades} ${t.trades === 1 ? 'operação' : 'operações'}`,
    `<span class="gain">${t.wins} ${t.wins === 1 ? 'win' : 'wins'}</span> / <span class="loss">${t.losses} loss</span> (${Math.round(t.winRatePct)}% de acerto)`,
    `${t.greenDays} ${t.greenDays === 1 ? 'dia verde' : 'dias verdes'} · ${t.redDays} ${t.redDays === 1 ? 'dia vermelho' : 'dias vermelhos'}`,
  ];
  if (t.bestDay && t.bestDay.pnlUsd > 0) parts.push(`melhor dia ${day(t.bestDay.day)} (${fmt.signed(t.bestDay.pnlUsd)})`);
  if (t.worstDay && t.worstDay.pnlUsd < 0) parts.push(`pior dia ${day(t.worstDay.day)} (${fmt.signed(t.worstDay.pnlUsd)})`);
  return parts.join(' · ');
}

// The controls are built once; the title, the years, the grid and the
// summary change with the month.
function renderCalendar() {
  if (!cal.year) calToday();
  skeleton(
    '#card-calendar',
    `<div class="cal-bar">
      <button class="icon-btn" type="button" data-action="cal-prev" aria-label="Mês anterior" title="Mês anterior">‹</button>
      <b id="cal-title"></b>
      <select id="cal-year" aria-label="Ano"></select>
      <button class="icon-btn" type="button" data-action="cal-next" aria-label="Próximo mês" title="Próximo mês">›</button>
      <button class="btn small" type="button" data-action="cal-today">Hoje</button>
      <span style="flex:1"></span>
      <select id="cal-mode" aria-label="Modo"><option value="paper">Papel</option><option value="live">Real</option><option value="all">Papel + real</option></select>
    </div>
    <div id="cal-summary" class="cal-summary"></div>
    <div class="cal-grid" id="cal-grid"></div>`,
  );
  const name = new Date(Date.UTC(cal.year, cal.month - 1, 15)).toLocaleDateString('pt-BR', { month: 'long', timeZone: 'UTC' });
  $('#cal-title').textContent = name.charAt(0).toUpperCase() + name.slice(1);
  const years = [...new Set([...(cal.data?.years ?? []), cal.year])].sort((a, b) => a - b);
  setHTML($('#cal-year'), years.map((y) => `<option value="${y}">${y}</option>`).join(''));
  $('#cal-year').value = String(cal.year);
  $('#cal-mode').value = calMode();

  const fresh = cal.data && cal.data.year === cal.year && cal.data.month === cal.month && cal.data.mode === calMode() ? cal.data : null;
  const byDay = new Map((fresh?.days ?? []).map((d) => [d.day, d]));
  const today = tzToday().key;
  let cells = WEEKDAYS.map((d) => `<div class="cal-head">${d}</div>`).join('');
  const offset = new Date(Date.UTC(cal.year, cal.month - 1, 1)).getUTCDay();
  for (let i = 0; i < offset; i++) cells += '<div class="cal-day blank"></div>';
  const days = new Date(Date.UTC(cal.year, cal.month, 0)).getUTCDate();
  for (let n = 1; n <= days; n++) {
    const key = `${cal.year}-${pad2(cal.month)}-${pad2(n)}`;
    cells += calDay(n, byDay.get(key), key === today);
  }
  setHTML($('#cal-grid'), cells);
  setHTML($('#cal-summary'), calSummary(fresh?.totals));
}

function calGo(year, month) {
  cal.year = year;
  cal.month = month;
  renderCalendar();
  void loadCalendar();
}

function calMove(delta) {
  const i = cal.year * 12 + (cal.month - 1) + delta;
  calGo(Math.floor(i / 12), (i % 12) + 1);
}

// A closed trade moves today's numbers and the top of the history; either
// one changing means the month on screen may be stale.
function calSignature() {
  const h = S.history[0];
  const t = S.bank.today;
  return [calMode(), h?.id, h?.status, h?.pnl_usd, t.trades, t.pnlUsd].join('|');
}

// ── triage ────────────────────────────────────────────────────────────

const VERDICT = {
  kept: '<span class="chip gain">mantida</span>',
  not_selected: '<span class="chip">não escolhida</span>',
  rule: '<span class="chip loss">descartada por regra</span>',
};

// Every wallet the last run looked at, kept ones first, with the numbers the
// verdict rested on. The button and the settings line are built once.
function renderTriage() {
  const v = S.settings.values;
  skeleton(
    '#card-triage',
    `<div class="row" style="margin-top:0">
      <button class="btn primary" data-action="triage" id="btn-triage-run">Rodar triagem agora</button>
      <span class="muted" id="triage-config"></span>
    </div>
    <div id="triage-status" style="margin-top:10px"></div>
    <div id="triage-table" style="margin-top:10px"></div>`,
  );
  const tr = S.triage;
  setHTML(
    $('#triage-config'),
    `Avalia a lista fixada (${S.targets.list.length} alvos) · regra: descarta quem criou ≥ ${esc(v.TRIAGE_MAX_CREATED_COINS)} moedas ou comprou no lançamento · depois o <b>${esc(v.TRIAGE_MODEL)}</b> (effort ${esc(v.TRIAGE_EFFORT)}) mantém até <b>${esc(v.TRIAGE_KEEP)}</b> · ajuste em Configurações → Triagem`,
  );
  $('#btn-triage-run').disabled = tr.running || !S.targets.list.length;
  const run = tr.run?.run;
  const status = tr.running
    ? `<span class="spinner"></span> ${esc(tr.step)}`
    : tr.error
      ? `<span class="loss">Última tentativa falhou: ${esc(tr.error)}</span>`
      : run
        ? `Rodada das ${fmt.time(run.at)} · ${esc(run.model)} / ${esc(run.effort)} · avaliadas <b>${run.evaluated}</b> · descartadas por regra <b>${run.dropped}</b> · mantidas <b>${run.kept}</b>${run.cost_usd != null ? ` · custo ${fmt.usd(run.cost_usd)}` : ''}${run.result_list_id ? ` · virou a lista #${run.result_list_id}` : ''}${run.summary ? `<div class="muted" style="margin-top:6px">${esc(run.summary)}</div>` : ''}`
        : '<span class="muted">Nenhuma triagem ainda. Rastreie o top N em Alvos e clique em Rodar triagem agora.</span>';
  setHTML($('#triage-status'), status);
  const items = tr.run?.items ?? [];
  const order = { kept: 0, not_selected: 1, rule: 2 };
  const sorted = [...items].sort((a, b) => order[a.verdict] - order[b.verdict] || (b.score ?? -1) - (a.score ?? -1) || (a.rank ?? 999) - (b.rank ?? 999));
  const rows = sorted
    .map((i) => {
      const d = i.e.last24h;
      const f = i.e.feed;
      return `<tr>
        <td>${VERDICT[i.verdict] ?? esc(i.verdict)}</td>
        <td class="num">${i.score != null ? esc(i.score) : ''}</td>
        <td class="num">${esc(i.rank ?? '')}</td>
        <td>${profileLink(i.wallet, i.username || fmt.short(i.wallet))}</td>
        <td class="num">${d.closed}</td>
        <td class="num">${d.wins}/${d.losses}</td>
        <td class="num">${d.winRatePct == null ? '—' : Math.round(d.winRatePct) + '%'}</td>
        <td class="num ${d.realizedUsd > 0 ? 'gain' : d.realizedUsd < 0 ? 'loss' : ''}">${fmt.usd(d.realizedUsd, 0)}</td>
        <td class="num">${d.bestStreak}/${d.currentStreak}</td>
        <td class="num">${i.e.created.coins == null ? '?' : esc(i.e.created.coins)}</td>
        <td class="num">${f.buys}${f.launchBuys ? ` <span class="loss">(${f.launchBuys} lanç.)</span>` : ''}</td>
        <td class="wrap muted">${esc(i.reason || '')}</td>
      </tr>`;
    })
    .join('');
  setHTML(
    $('#triage-table'),
    rows
      ? `<div class="table-wrap"><table><thead><tr><th>Veredito</th><th class="num">Nota</th><th class="num">#</th><th>Carteira</th><th class="num">Fechadas 24h</th><th class="num">V/D</th><th class="num">Acerto</th><th class="num">Realizado 24h</th><th class="num">Streak</th><th class="num">Criou moedas</th><th class="num">Compras no feed</th><th>Motivo</th></tr></thead><tbody>${rows}</tbody></table></div>`
      : '',
  );
}

// ── signals and history ───────────────────────────────────────────────

function renderSignals() {
  const names = new Map(S.targets.list.map((t) => [t.sol_address, t.username]));
  const rows = S.signals
    .map(
      (s) => `<tr>
      <td>${fmt.time(s.received_at)}</td>
      <td>${profileLink(s.target_sol, names.get(s.target_sol) || '')}</td>
      <td>${coinLink(s.mint, s.symbol || s.name || fmt.short(s.mint))}</td>
      <td class="num">${fmt.usd(s.amount_usd)}</td>
      <td class="num">${fmt.compact(s.market_cap_usd)}</td>
      <td>${esc(chainName(s.chain))}</td>
      <td>${s.decision === 'copy' ? '<span class="chip gain">copiado</span>' : '<span class="chip">ignorado</span>'}</td>
      <td class="wrap muted">${esc(s.reason || '')}</td>
    </tr>`,
    )
    .join('');
  setHTML(
    $('#card-signals .body'),
    rows
      ? `<div class="table-wrap"><table><thead><tr><th>Hora</th><th>Alvo</th><th>Moeda</th><th class="num">Compra do alvo</th><th class="num">MC</th><th>Rede</th><th>Decisão</th><th>Motivo</th></tr></thead><tbody>${rows}</tbody></table></div>`
      : `<div class="empty">Nenhuma compra dos alvos ainda. Cada compra aparece aqui, copiada ou com o motivo de não ter sido.</div>`,
  );
}

function renderHistory() {
  const rows = S.history
    .map((p) => {
      const pnlPct = p.cost_usd && p.pnl_usd !== null ? (p.pnl_usd / p.cost_usd) * 100 : null;
      let total = '';
      try {
        const l = JSON.parse(p.latency || '{}');
        total = l.signal_to_fill ? fmt.dur(l.signal_to_fill) : '';
      } catch {}
      return `<tr>
        <td>${fmt.time(p.opened_at)}</td>
        <td>${coinLink(p.mint, p.symbol || fmt.short(p.mint))}</td>
        <td>${p.strategy === 'verified' ? '<span class="chip gain">selo verde</span>' : profileLink(p.target_sol, p.target_name || '')}</td>
        <td><span class="chip ${p.mode === 'live' ? 'loss' : 'info'}">${p.mode === 'live' ? 'real' : 'papel'}</span></td>
        <td class="num">${fmt.usd(p.cost_usd)}</td>
        <td class="num">${fmt.usd(p.proceeds_usd)}</td>
        <td class="num ${p.pnl_usd > 0 ? 'gain' : p.pnl_usd < 0 ? 'loss' : ''}">${fmt.signed(p.pnl_usd)}</td>
        <td class="num ${pnlPct > 0 ? 'gain' : pnlPct < 0 ? 'loss' : ''}">${fmt.pct(pnlPct)}</td>
        <td>${esc(EXIT[p.exit_reason] || '')}</td>
        <td>${p.closed_at ? fmt.dur(p.closed_at - p.opened_at) : ''}</td>
        <td>${esc(STATUS[p.status] || p.status)}</td>
        <td class="num">${total}</td>
        <td class="wrap muted">${esc(p.error || '')}</td>
      </tr>`;
    })
    .join('');
  setHTML(
    $('#card-history .body'),
    rows
      ? `<div class="table-wrap"><table><thead><tr><th>Aberta</th><th>Moeda</th><th>Alvo</th><th>Modo</th><th class="num">Custo</th><th class="num">Saída</th><th class="num">Resultado</th><th class="num">%</th><th>Motivo</th><th>Duração</th><th>Status</th><th class="num">Sinal→compra</th><th>Obs.</th></tr></thead><tbody>${rows}</tbody></table></div>`
      : `<div class="empty">Nenhuma operação ainda.</div>`,
  );
}

// ── the lab ───────────────────────────────────────────────────────────

const signedPct = (n) => (Number.isFinite(n) ? `${n > 0 ? '+' : n < 0 ? '−' : ''}${Math.abs(n).toFixed(1).replace('.', ',')}%` : '—');
const pctClass = (n) => (n > 0 ? 'gain' : n < 0 ? 'loss' : '');

// The last replay of every source, and the verdict the gate reads: what is
// allowed to trade, and why everything else is not.
function renderLab() {
  skeleton(
    '#card-lab',
    `<div class="row" style="margin-top:0">
      <button class="btn primary" data-action="lab" id="btn-lab">Rodar laboratório agora</button>
      <span id="lab-gate"></span>
    </div>
    <div id="lab-status" style="margin-top:10px"></div>
    <div id="lab-table" style="margin-top:10px"></div>`,
  );
  const L = S.lab;
  const v = S.settings.values;
  const r = L.last;
  $('#btn-lab').disabled = L.running;
  setHTML(
    $('#lab-gate'),
    v.LAB_GATE
      ? `<span class="chip gain">trava ligada</span> <span class="muted">só opero fonte aprovada · roda ${v.LAB_EVERY_H ? `a cada ${esc(v.LAB_EVERY_H)} h` : 'só pelo botão'}</span>`
      : '<span class="chip warn">trava desligada</span> <span class="muted">opero tudo que passa pelos filtros</span>',
  );
  const cleared = r ? r.sources.filter((x) => x.cleared) : [];
  setHTML(
    $('#lab-status'),
    L.running
      ? `<span class="spinner"></span> ${esc(L.step)}`
      : L.error
        ? `<span class="loss">Falhou: ${esc(L.error)}</span>`
        : r
          ? `Rodou às ${when(r.at)} · últimos ${r.days} dias · <b>${r.replayed}</b> sinais refeitos${r.unreplayable ? ` (${r.unreplayable} sem candles)` : ''} · regra ${esc(r.rule)} · ${r.stakePct}% da banca por operação<br>
             Tudo junto: média <b class="${pctClass(r.overall.evPct)}">${signedPct(r.overall.evPct)}</b> por operação, banca <b class="${pctClass(r.overall.logGrowthPct)}">${signedPct(r.overall.logGrowthPct)}</b> por operação · ${cleared.length ? `<b class="gain">aprovadas: ${cleared.map((x) => esc(x.label)).join(', ')}</b>` : '<b>nenhuma fonte aprovada</b>'}`
          : '<span class="muted">Ainda não rodou. Ele refaz os sinais dos últimos dias nos candles de 1 s do pump.fun, com os atrasos, as taxas e o impacto de verdade, e diz quais fontes fariam a banca crescer.</span>',
  );
  const rows = (r?.sources ?? [])
    .map(
      (x) => `<tr>
      <td>${x.key === 'seal' ? '<span class="chip gain">selo verde</span>' : profileLink(x.key, x.label)}</td>
      <td class="num">${x.summary.n}</td>
      <td class="num ${pctClass(x.summary.evPct)}">${signedPct(x.summary.evPct)}</td>
      <td class="num ${pctClass(x.summary.medianPct)}">${signedPct(x.summary.medianPct)}</td>
      <td class="num">${Math.round(x.summary.winPct)}%</td>
      <td class="num ${pctClass(x.summary.logGrowthPct)}">${signedPct(x.summary.logGrowthPct)}</td>
      <td class="muted">${x.byDay.map((d) => `${d.day.slice(8)}: <span class="${pctClass(d.evPct)}">${signedPct(d.evPct)}</span>`).join(' · ')}</td>
      <td>${x.cleared ? '<span class="chip gain">aprovada</span>' : '<span class="chip loss">reprovada</span>'}</td>
      <td class="wrap muted">${esc(x.why)}</td>
    </tr>`,
    )
    .join('');
  setHTML(
    $('#lab-table'),
    rows
      ? `<div class="table-wrap"><table><thead><tr><th>Fonte</th><th class="num">Sinais</th><th class="num">Média</th><th class="num">Mediana</th><th class="num">Acerto</th><th class="num">Banca/op.</th><th>Por dia</th><th>Veredito</th><th>Motivo</th></tr></thead><tbody>${rows}</tbody></table></div>`
      : '',
  );
}

// ── the green seal ────────────────────────────────────────────────────

const ARRIVAL = {
  fresh: '<span class="chip info">nova</span>',
  late: '<span class="chip warn" title="Entrou enquanto eu não lia a lista">após pausa</span>',
  flood: '<span class="chip warn" title="Muitas de uma vez: a lista foi reorganizada">reorganização</span>',
};

// Today's times plain, older ones with the date.
function when(ts) {
  if (!ts) return '—';
  const d = new Date(ts);
  return d.toDateString() === new Date().toDateString() ? fmt.time(ts) : d.toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
}

// Every coin that got the seal after my first read of the list, what it was
// worth then, and what I did about it — on both entries.
function renderSeal() {
  skeleton('#card-seal', `<div id="seal-status"></div><div id="seal-table" style="margin-top:10px"></div>`);
  const z = S.seal;
  const status = [
    z.strategy === 'verified'
      ? '<b class="gain">Entrada ativa: compro cada moeda que ganhar o selo.</b>'
      : '<b>Entrada em copytrade:</b> <span class="muted">só registro as moedas que ganham o selo.</span>',
    z.pollSec > 0
      ? `<span class="muted">Lista com <b>${z.size || '—'}</b> moedas · lida a cada ${esc(z.pollSec)} s · última leitura há ${z.lastOkAt ? fmt.ago(z.lastOkAt) : '—'}</span>`
      : '<span class="warn">Leitura da lista desligada (0 s)</span>',
    z.since ? `<span class="muted">${z.newcomers} ${z.newcomers === 1 ? 'ganhou' : 'ganharam'} o selo desde ${when(z.since)} · ${z.bought} ${z.bought === 1 ? 'comprada' : 'compradas'}</span>` : '',
    z.entering ? '<span class="spinner"></span> entrando numa moeda do selo…' : '',
    z.lastError ? `<span class="loss">${esc(z.lastError)}</span>` : '',
  ]
    .filter(Boolean)
    .join(' · ');
  setHTML($('#seal-status'), status);
  const rows = z.recent
    .map(
      (r) => `<tr>
      <td>${when(r.first_seen_at)}</td>
      <td>${coinLink(r.mint, r.symbol || fmt.short(r.mint))}</td>
      <td>${esc(chainName(r.chain))}</td>
      <td class="num">${r.market_cap_usd ? fmt.compact(r.market_cap_usd) : '—'}</td>
      <td class="num">${r.liquidity_usd ? fmt.compact(r.liquidity_usd) : '—'}</td>
      <td>${r.coin_created_at ? fmt.ago(r.coin_created_at, r.first_seen_at) : '—'}</td>
      <td>${ARRIVAL[r.origin] ?? esc(r.origin)}</td>
      <td>${r.decision === 'buy' ? '<span class="chip gain">comprada</span>' : r.decision === 'skip' ? '<span class="chip">ignorada</span>' : '<span class="chip info">avaliando</span>'}</td>
      <td class="wrap muted">${esc(r.reason || '')}</td>
    </tr>`,
    )
    .join('');
  setHTML(
    $('#seal-table'),
    rows
      ? `<div class="table-wrap"><table><thead><tr><th>Selo às</th><th>Moeda</th><th>Rede</th><th class="num">MC</th><th class="num">Liquidez</th><th>Idade no selo</th><th>Chegada</th><th>Decisão</th><th>Motivo</th></tr></thead><tbody>${rows}</tbody></table></div>`
      : `<div class="empty">${z.since ? 'Nenhuma moeda ganhou o selo desde a primeira leitura da lista.' : 'A lista ainda não foi lida.'}</div>`,
  );
}

// ── health and log ────────────────────────────────────────────────────

function renderHealth() {
  skeleton('#card-health', `<div id="health-main"></div><div class="row"><button class="btn" data-action="health">Testar painel de negociação</button><button class="btn ghost" data-action="browser-open">Abrir Chrome do bot</button></div><div id="health-checks"></div>`);
  const f = S.feed;
  const line = (name, x) =>
    x
      ? `<div><span>${name}</span><b>${Math.round(x.msgsPerSec)}/s · ${Math.round(x.kibPerSec)} KiB/s</b><div class="muted">${x.reconnects} reconexões${x.handlerErrors ? ` · ${x.handlerErrors} erros` : ''}</div></div>`
      : `<div><span>${name}</span><b class="muted">—</b></div>`;
  const gbDay = (((f.solana?.kibPerSec || 0) + (f.evm?.kibPerSec || 0)) * 86400) / 1024 / 1024;
  const b = S.browser;
  const session = b.sessionExpiresAt ? `sessão salva até ${new Date(b.sessionExpiresAt).toLocaleDateString('pt-BR')}` : '';
  setHTML(
    $('#health-main'),
    `<div class="kv">
      ${line('Feed Solana', f.solana)}
      ${line('Feed EVM', f.evm)}
      <div><span>Banda estimada</span><b>${gbDay.toFixed(0)} GB/dia</b></div>
      <div><span>Mensagens lidas</span><b>${fmt.compact(f.counters.solMsgs + f.counters.evmMsgs)}</b><div class="muted">${fmt.compact(f.counters.parsed)} abertas · ${f.counters.unparsed} ilegíveis · ${f.counters.targetTrades} dos alvos</div></div>
      <div><span>Consultas REST</span><b>${f.api.calls}</b><div class="muted">${f.api.throttled} limitadas${f.api.pausedFor ? ` · pausa ${Math.round(f.api.pausedFor / 1000)} s` : ''}</div></div>
      <div><span>Chrome do bot</span><b>${esc(b.status)}${b.loggedIn ? ' · logado' : b.loggedIn === false ? ' · sem login' : ''}</b><div class="muted mono">${esc(b.address || '')}</div><div class="muted">${esc(session)}</div></div>
    </div>`,
  );
  const h = S.health;
  setHTML(
    $('#health-checks'),
    h
      ? `<ul class="checks">${h.checks.map((c) => `<li><span class="mark ${c.ok ? 'gain' : c.detail === 'requer login' ? 'warn' : 'loss'}">${c.ok ? '✓' : c.detail === 'requer login' ? '!' : '✗'}</span><span>${esc(c.name)}</span><span class="muted">${esc(c.detail)}</span></li>`).join('')}</ul><div class="muted" style="margin-top:6px">testado às ${fmt.time(h.at)}</div>`
      : '<div class="muted" style="margin-top:8px">Ainda não testei o painel de negociação.</div>',
  );
}

function appendLog(line) {
  const pre = $('#log');
  const atBottom = pre.scrollHeight - pre.scrollTop - pre.clientHeight < 30;
  const div = document.createElement('div');
  div.className = line.level;
  div.textContent = `${fmt.time(line.at)}  ${line.message}`;
  pre.appendChild(div);
  while (pre.childNodes.length > 300) pre.removeChild(pre.firstChild);
  if (atBottom) pre.scrollTop = pre.scrollHeight;
}

// ── settings ──────────────────────────────────────────────────────────

function fieldInput(f, value) {
  const id = `set-${f.key}`;
  if (f.key === 'MODE') {
    return `<span><b>${value === 'live' ? 'Real' : 'Papel'}</b> <button class="btn small ${value === 'live' ? '' : 'danger'}" data-action="mode">${value === 'live' ? 'Voltar para papel' : 'Ligar modo real'}</button></span>`;
  }
  if (f.type === 'boolean') return `<label class="switch"><input type="checkbox" id="${id}" data-key="${f.key}" ${value ? 'checked' : ''}><span></span></label>`;
  if (f.type === 'enum') return `<select id="${id}" data-key="${f.key}">${f.options.map((o) => `<option value="${esc(o.value)}" ${o.value === value ? 'selected' : ''}>${esc(o.label)}</option>`).join('')}</select>`;
  if (f.type === 'number') return `<input type="number" id="${id}" data-key="${f.key}" value="${esc(value)}" ${f.min !== undefined ? `min="${f.min}"` : ''} ${f.max !== undefined ? `max="${f.max}"` : ''} step="${f.step ?? 'any'}">`;
  const list = f.suggestions ? `<datalist id="${id}-list">${f.suggestions.map((s) => `<option value="${esc(s.value)}">${esc(s.label)}</option>`).join('')}</datalist>` : '';
  return `<input type="text" id="${id}" data-key="${f.key}" value="${esc(value)}" ${f.suggestions ? `list="${id}-list"` : ''} class="wide" spellcheck="false">${list}`;
}

function buildSettings() {
  const { fields, groups, values } = S.settings;
  const html = Object.entries(groups)
    .map(([g, label]) => {
      const fs = fields.filter((f) => f.group === g);
      if (!fs.length) return '';
      return `<div class="group"><h3>${esc(label)}</h3>${fs
        .map((f) => `<div class="field" data-field="${f.key}"><label for="set-${f.key}">${esc(f.label)}${f.zeroOff ? '<span class="zero">0 = desligado</span>' : ''}</label>${fieldInput(f, values[f.key])}<div class="help">${esc(f.help)}</div></div>`)
        .join('')}</div>`;
    })
    .join('');
  $('#card-settings .body').innerHTML = `<div class="settings">${html}</div>`;
  settingsBuilt = true;
}

// Values change under the form (another tab, the engine itself); I update
// every field except the one I am typing in.
function renderSettingsValues() {
  if (!settingsBuilt) return buildSettings();
  const v = S.settings.values;
  for (const el of document.querySelectorAll('#card-settings [data-key]')) {
    if (el === document.activeElement) continue;
    const val = v[el.dataset.key];
    if (el.type === 'checkbox') el.checked = !!val;
    else if (String(el.value) !== String(val)) el.value = val;
  }
  const modeField = $('#card-settings [data-field="MODE"]');
  if (modeField) {
    const f = S.settings.fields.find((x) => x.key === 'MODE');
    modeField.innerHTML = `<label>${esc(f.label)}</label>${fieldInput(f, v.MODE)}<div class="help">${esc(f.help)}</div>`;
  }
}

async function saveSetting(el) {
  const key = el.dataset.key;
  const value = el.type === 'checkbox' ? el.checked : el.type === 'number' ? (el.value === '' ? '' : Number(el.value)) : el.value;
  const field = el.closest('.field');
  try {
    await post('/api/settings', { [key]: value });
    field?.classList.remove('error');
    toast('Salvo');
  } catch (e) {
    field?.classList.add('error');
    toast(e.message, true);
  }
}

// ── actions ───────────────────────────────────────────────────────────

async function modeDialog() {
  if (S.mode === 'live') {
    await act(() => post('/api/mode', { mode: 'paper' }), 'Modo papel');
    return;
  }
  const ok = await confirmDialog(
    'Ligar o modo REAL?',
    `<p>A partir de agora o bot <b>clica em Comprar e em Vender</b> no pump.fun, no Chrome do bot, com o saldo real da carteira (MAX = tudo).</p>
     <p class="muted">Confira antes: Chrome do bot logado, painel testado em Saúde, saldo no pump.fun. O botão "Vender agora" sempre vence. Resgates para a Phantom continuam manuais: quando um for devido, paro de entrar até você retirar.</p>`,
    'Ligar modo real',
    true,
  );
  if (ok) await act(() => post('/api/mode', { mode: 'live', confirm: true }), 'Modo REAL ligado');
}

// Switching the entry changes what makes the bot buy, so I say it in full
// before it happens; in live mode the button is red.
async function strategyDialog() {
  const toSeal = S.strategy !== 'verified';
  const ok = await confirmDialog(
    toSeal ? 'Trocar a entrada para o selo verde?' : 'Voltar para o copytrade?',
    toSeal
      ? `<p>Paro de copiar os alvos e passo a comprar, com tudo, cada moeda que ganhar o selo verde do pump.fun, assim que o feed mostrar a moeda negociando.</p>
         <p class="muted">Trailing, stops, banca e resgates continuam iguais; uma posição aberta segue até a saída. ${S.mode === 'live' ? '<b class="loss">O modo é REAL.</b>' : 'O modo é papel.'}</p>`
      : '<p>Volto a copiar as compras dos alvos. As moedas que ganharem o selo continuam registradas no card Selo verde.</p>',
    toSeal ? 'Usar o selo verde' : 'Voltar ao copytrade',
    toSeal && S.mode === 'live',
  );
  if (ok) await act(() => post('/api/settings', { STRATEGY: toSeal ? 'verified' : 'copy' }), toSeal ? 'Entrada: selo verde' : 'Entrada: copytrade');
}

const ACTIONS = {
  track: () =>
    act(
      () => post('/api/track', { size: Number($('#trk-size')?.value || S.settings.values.TRACK_SIZE), period: $('#trk-period')?.value, sort: $('#trk-sort')?.value }),
      (r) => (r.capped ? `O ranking do pump.fun vai até 100: fixei o top ${r.count}` : `Top ${r.count} fixado`) + (S.settings.values.TRIAGE_ENABLED ? ' — triagem iniciada' : ''),
    ),
  sell: () => act(() => post('/api/sell'), (r) => r.message),
  sweep: async () => {
    const excess = S.bank.balance_usd - S.bank.base;
    if (excess <= 0) return toast('Nada acima da base para resgatar');
    if (await confirmDialog('Resgatar agora?', `<p>Mandar <b>${fmt.usd(excess)}</b> (tudo acima da base de ${fmt.usd(S.bank.base)}) para a Phantom${S.mode === 'paper' ? ' — simulado' : ''}.</p>`, 'Resgatar')) {
      await act(() => post('/api/sweep'), 'Resgate registrado');
    }
  },
  'sweep-confirm': () => act(() => post('/api/sweep/confirm'), 'Resgate confirmado'),
  'sweep-ignore': () => act(() => post('/api/sweep/ignore'), 'Resgate ignorado'),
  'bank-reset': async () => {
    if (await confirmDialog('Zerar a banca de papel?', `<p>O saldo de papel volta para a base (${fmt.usd(S.bank.base)}) e o saldo Phantom simulado zera. O histórico fica.</p>`, 'Zerar')) {
      await act(() => post('/api/bank/reset'), 'Banca de papel reiniciada');
    }
  },
  'browser-open': () => act(() => post('/api/browser/open'), 'Chrome do bot aberto'),
  health: () => act(() => post('/api/health'), 'Painel testado'),
  triage: async () => {
    const v = S.settings.values;
    const n = S.targets.list.length;
    const ok = await confirmDialog(
      'Rodar a triagem?',
      `<p>Leio as últimas 24 h de posições fechadas e as moedas criadas de <b>${n}</b> carteiras (cerca de ${Math.max(1, Math.round((n * 2.3) / 60))} min), descarto por regra quem lança moedas, e o <b>${esc(v.TRIAGE_MODEL)}</b> (effort ${esc(v.TRIAGE_EFFORT)}) escolhe até <b>${esc(v.TRIAGE_KEEP)}</b>.</p>
       <p class="muted">As escolhidas viram a nova lista de alvos; a lista atual fica no histórico. Se algo falhar, a lista não muda.</p>`,
      'Rodar triagem',
    );
    if (ok) await act(() => post('/api/triage'), 'Triagem iniciada — acompanhe no card Triagem');
  },
  mode: modeDialog,
  lab: () => act(() => post('/api/lab'), 'Laboratório rodando — acompanhe no card'),
  'cal-prev': () => calMove(-1),
  'cal-next': () => calMove(1),
  'cal-today': () => {
    const t = tzToday();
    calGo(t.year, t.month);
  },
  'target-add': () => act(() => post('/api/targets/add', { address: $('#add-addr')?.value || '' }), 'Carteira adicionada'),
  'target-pause': (el) => act(() => post('/api/targets/pause', { id: Number(el.dataset.id), paused: el.dataset.paused === '1' })),
  'target-remove': async (el) => {
    if (await confirmDialog('Remover alvo?', '<p>Ele sai da lista atual. Rastrear de novo pode trazê-lo de volta.</p>', 'Remover')) {
      await act(() => post('/api/targets/remove', { id: Number(el.dataset.id) }));
    }
  },
};

document.addEventListener('click', (e) => {
  const el = e.target.closest('[data-action]');
  if (el && ACTIONS[el.dataset.action] && !el.disabled) {
    e.preventDefault();
    ACTIONS[el.dataset.action](el);
  }
  if (e.target.closest('#mode-pill')) modeDialog();
  if (e.target.closest('#strategy-pill')) strategyDialog();
});

document.addEventListener('change', (e) => {
  const el = e.target;
  if (el.matches?.('#card-settings [data-key]')) saveSetting(el);
  else if (el.id === 'cal-year') calGo(Number(el.value), cal.month);
  else if (el.id === 'cal-mode') {
    cal.mode = el.value;
    renderCalendar();
    void loadCalendar();
  }
});

$('#btn-pause').addEventListener('click', () => S && act(() => post('/api/pause', { paused: !S.paused })));

$('#btn-theme').addEventListener('click', () => {
  const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
  document.documentElement.dataset.theme = next;
  try {
    localStorage.setItem('memepump-theme', next);
  } catch {}
});

function render() {
  renderPills();
  renderBanner();
  renderBank();
  renderPosition();
  renderLab();
  renderTargets();
  renderTriage();
  renderSignals();
  renderHistory();
  renderSeal();
  renderCalendar();
  const sig = calSignature();
  if (sig !== cal.sig) {
    cal.sig = sig;
    void loadCalendar();
  }
  renderHealth();
  renderSettingsValues();
  if (!logBuilt) {
    logBuilt = true;
    $('#log').textContent = '';
    for (const l of S.logs) appendLog(l);
  }
}

// Ages and "last message" times move on their own.
setInterval(() => {
  if (!S) return;
  renderPills();
  if (S.position) renderPosition();
}, 1000);

connect();
