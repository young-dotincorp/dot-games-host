// dot-tunes-link.js — Dot Tunes(Windows 앱)가 켜져 있으면 그쪽으로 닷패드를 쓴다.
// 없으면 null 을 돌려주고, 게임은 지금처럼 DotPadSDK 로 직접 연결한다.
//
// 명세: 작업 요청 — 닷 게임즈의 게임을 Dot Tunes 로 연결하기 (2026-12-07)
//   GET  /connect  닷패드 목록 (app === 'dot-tunes' 이면 Dot Tunes)
//   POST /send     화면 내기 (GRAPHIC_HEX / TEXT_HEX — SDK 에 주던 hex 그대로)
//   GET  /events   SSE: devices(기기 변화) · key(키 입력, SDK 키 콜백과 같은 값) · tap(모나크 두드림)
//
// 모나크(HumanWare Monarch, Dot Tunes 0.3.0+): 기기 목록에 model === 'monarch' 로 온다. 핀 96×40(48×10셀), 점자 글자 줄 없음.
//   - 모나크는 GRAPHIC_HEX 960자(꽉 차게) 또는 600자(가운데)만 받는다 → 전체 보내기(send)는 늘 600자로 내고,
//     모나크에 맞춘 화면은 sendTo(모나크 주소, 960자)로 따로 보낸다. 닷패드에 960자가 가지 않는다.
//   - 키는 닷패드 키로 바뀌어 온다. 닷패드에 없는 키는 keyCode 'MonarchKey'(detail: PLUS·SPACE·…), 원래 이름은 monarchKey.
//
// 이 파일은 저장소 루트 shared/ 가 원본이고, 각 게임의 dotpad-sdk/ 에 같은 내용으로 복사해 둔다
// (게임 폴더마다 SDK 를 따로 두는 기존 방식과 맞춤). 고칠 때는 shared/ 를 고치고
// `node tools/sync-dot-tunes-link.mjs` 로 복사한다.

export const DOT_TUNES_BASE = 'http://127.0.0.1:8291';
const GRAPHIC_DEFAULT = 300; // 320 기준 30×10셀
const TEXT_DEFAULT = 20;

export const isMonarch = (d) => !!d && d.model === 'monarch';
export const MONARCH_W = 96, MONARCH_H = 40;

// ---- 핀 그림 도우미 (닷패드 60×40 · 모나크 96×40 공용) ----
/** 빈 핀 판. g[y][x] = 1 이면 핀이 올라온다. */
export function newGrid(w, h) { return Array.from({ length: h }, () => new Uint8Array(w)); }
/** 핀 판 → hex (셀 2×4핀 = 1바이트, 줄 우선). 60×40 → 600자, 96×40 → 960자. */
export function encodeGrid(g) {
  const h = g.length, w = g[0].length; let out = '';
  for (let cy = 0; cy < h; cy += 4) for (let cx = 0; cx < w; cx += 2) {
    let b = 0;
    for (let u = 0; u < 2; u++) for (let p = 0; p < 4; p++) if (g[cy + p] && g[cy + p][cx + u]) b |= 1 << (u * 4 + p);
    out += (b < 16 ? '0' : '') + b.toString(16);
  }
  return out;
}
/**
 * 그림 영역에 점자를 그린다 (모나크에는 글자 줄이 없다). bytes: 칸마다 1바이트(비트 n-1 = 점 n, 점 1~6).
 * 모나크는 핀 간격이 다 같아서 칸 사이를 직접 띄운다 — 가로 3핀마다 한 칸, 한 줄은 세로 3핀(줄 간격까지 4핀).
 * @returns 다음 칸의 x
 */
export function putBraille(g, x, y, bytes) {
  for (const b of bytes) {
    for (let n = 0; n < 6; n++) if (b & (1 << n)) {
      const px = x + (n > 2 ? 1 : 0), py = y + (n % 3);
      if (g[py] && px >= 0 && px < g[py].length) g[py][px] = 1;
    }
    x += 3;
  }
  return x;
}
// ---- 점자 바이트 만들기 (비트 n-1 = 점 n) ----
/** 점 번호로: dots('14','1235',' ') → [0x09,0x17,0] */
export const dots = (...cells) => cells.map((c) => (c === ' ' ? 0 : [...c].reduce((b, d) => b | (1 << (d - 1)), 0)));
const AZ = { a: '1', b: '12', c: '14', d: '145', e: '15', f: '124', g: '1245', h: '125', i: '24', j: '245', k: '13', l: '123', m: '134', n: '1345', o: '135', p: '1234', q: '12345', r: '1235', s: '234', t: '2345', u: '136', v: '1236', w: '2456', x: '1346', y: '13456', z: '1356' };
/** 영어 소문자·빈칸(무축약) */
export const letters = (text) => dots(...[...String(text)].map((ch) => AZ[ch] || ' '));
/** 수: 수표 + 숫자 */
export const number = (n) => dots('3456', ...[...String(n)].map((d) => AZ['jabcdefghi'[+d]]));

/**
 * 닷패드 화면(60×40 핀 판)을 모나크 왼쪽에 그대로 두고, 오른쪽 정보 칸(x 63~95, 점자 11칸)에 점자 줄들을 그린 960자.
 * 닷패드의 글자 줄에 내던 내용을 여기에 낸다. lines: 줄마다 점자 바이트 배열(빈 줄은 [] 또는 null), 줄 간격 5핀(최대 8줄).
 */
export function monarchPanel(grid60, lines) {
  const g = newGrid(MONARCH_W, MONARCH_H);
  for (let y = 0; y < MONARCH_H && y < grid60.length; y++) for (let x = 0; x < 60; x++) if (grid60[y][x]) g[y][x] = 1;
  (lines || []).slice(0, 8).forEach((b, i) => { if (b && b.length) putBraille(g, 63, 1 + i * 5, b.slice(0, 11)); });
  return encodeGrid(g);
}
/**
 * 모나크 키를 게임이 쓰기 쉽게 푼다. k: 키 이벤트(원래 이름 monarchKey 가 들어 있다).
 * - pad: 어느 쪽 십자 키인지('LEFT'|'RIGHT'), 십자 키가 아니면 null.
 * - dir: 십자 키의 방향 [행 변화, 열 변화] (Dot Tunes 는 이전/다음으로 바꿔 보내지만 원래 이름으로 네 방향을 안다). 십자 키가 아니면 null.
 * - keyCode: 긴 막대 + → LPF1(닷패드의 F1 길게 누르기 — 모나크는 길게 누르기가 안 된다), 점자 키 4점 → PanningAll(패닝 동시 누르기),
 *   스페이스 → 'MonarchSpace'(게임이 주 동작에 맞춘다), 그 밖의 모나크 전용 키 → null(무시). 닷패드 키는 그대로.
 */
export function monarchKey(k, keyCode, detail, KeyCodes) {
  const m = /^(LEFT|RIGHT)_PAD_(UP|DOWN|LEFT|RIGHT)$/.exec((k && k.monarchKey) || '');
  const dir = m ? ({ UP: [-1, 0], DOWN: [1, 0], LEFT: [0, -1], RIGHT: [0, 1] })[m[2]] : null;
  const pad = m ? m[1] : null; // 어느 쪽 십자 키인지: 'LEFT' | 'RIGHT'
  if (keyCode === 'MonarchKey') {
    keyCode = detail === 'PLUS' ? KeyCodes.LPF1 : detail === 'DOT4' ? KeyCodes.PanningAll : detail === 'SPACE' ? 'MonarchSpace' : null;
  }
  return { keyCode, dir, pad };
}

async function ask(path, init) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 3000);
  try {
    const res = await fetch(DOT_TUNES_BASE + path, { credentials: 'omit', signal: ctl.signal, ...init });
    return res.ok ? await res.json() : null;
  } catch (e) {
    return null; // Dot Tunes 가 없으면 여기로 온다 — 조용히 넘어간다
  } finally {
    clearTimeout(timer);
  }
}

/** Dot Tunes 상태: 'ok'(닷패드 있음) · 'waiting'(Dot Tunes 는 있는데 닷패드 0대) · 'gone'(Dot Tunes 없음) */
export async function dotTunesStatus() {
  const r = await ask('/connect');
  if (!r || r.app !== 'dot-tunes') return 'gone';
  return (r.devices || []).length ? 'ok' : 'waiting';
}

// raw 키(KeyRawFunction · KeyRawPerkins)는 버린다. SDK 3.0.0 은 이 키를 내지 않아서
// 그대로 넘기면 키 한 번에 동작이 2~3번 일어난다.
const isRawKey = (code) => typeof code !== 'string' || code.startsWith('KeyRaw');

// /send 는 전체 화면만 받는다 — 길이를 기기에 맞춰 채우거나 자른다.
const fit = (hex, cells) => {
  const want = cells * 2;
  hex = String(hex || '');
  return hex.length >= want ? hex.slice(0, want) : hex + '0'.repeat(want - hex.length);
};

/**
 * Dot Tunes 에 붙는다. Dot Tunes 가 응답하면(app === 'dot-tunes') 닷패드가 0대여도 연결 객체를 돌려준다
 * — 0대면 «Dot Tunes 에서 닷패드를 기다리는 중»으로 두고, 직접 연결은 하지 않는다
 *   (Dot Tunes 가 3분 동안 닷패드를 다시 찾는 중이라 둘이 서로 잡으려 다툰다).
 * Dot Tunes 가 없으면 null.
 * @returns {Promise<null | { devices, send(graphicHex, textHex), allUp(), allDown(), status(), close() }>}
 */
export async function openDotTunes({ onKey, onDevices, onTap } = {}) {
  const first = await ask('/connect');
  if (!first || first.app !== 'dot-tunes') return null;

  let devices = first.devices || [];
  let closed = false;
  const setDevices = (d) => {
    const before = new Set(devices.map((x) => x.address));
    devices = d || [];
    // 다시 붙은 닷패드에는 그 닷패드의 마지막 화면을 다시 보낸다 (주소가 같으면 같은 닷패드)
    for (const x of devices) if (!before.has(x.address)) resend(x.address);
    if (!closed && onDevices) onDevices(devices);
  };

  const es = new EventSource(DOT_TUNES_BASE + '/events');
  es.addEventListener('devices', (e) => { try { setDevices(JSON.parse(e.data).devices); } catch (_) {} });
  es.addEventListener('tap', (e) => {
    try { const t = JSON.parse(e.data); if (!closed && onTap) onTap(t); } catch (_) {}
  });
  es.addEventListener('key', (e) => {
    try {
      const k = JSON.parse(e.data);
      if (closed || !onKey || isRawKey(k.keyCode)) return;
      onKey(k.keyCode, k.detail || '', k);
    } catch (_) {}
  });
  // 다시 붙으면(Dot Tunes 재시작 등) 목록을 새로 받는다. 끊기면 브라우저가 알아서 다시 붙는다(retry 2000).
  es.onopen = async () => { const r = await ask('/connect'); if (r && r.app === 'dot-tunes') setDevices(r.devices); };
  es.onerror = () => { if (devices.length) setDevices([]); };

  // 화면은 통째로 보낸다: 그래픽·점자 중 한쪽만 바뀌어도 마지막 전체 화면에 덮어서 둘 다 보낸다.
  // 받는 곳마다(''=연결된 전부, 그 밖에는 닷패드 주소 → TARGETS) 마지막 전체 화면을 따로 들고 있다.
  // 요청은 하나씩 순서대로(밀리면 받는 곳마다 최신 화면만).
  const screens = new Map(); // key → { g, t, dirty }
  let inFlight = false;
  async function pump() {
    if (inFlight || closed) return;
    let key = null, scr = null;
    for (const [k, v] of screens) if (v.dirty) { key = k; scr = v; break; }
    if (!scr) return;
    scr.dirty = false; inFlight = true;
    const s = sizes(key);
    const body = { SENDER: 'CANVAS', TYPE: 'PRINT_DOTPAD', GRAPHIC_HEX: fit(scr.g, s.g), TEXT_HEX: fit(scr.t, s.t) };
    if (key) body.TARGETS = [key];
    try {
      await ask('/send', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    } finally {
      inFlight = false;
      pump();
    }
  }
  function update(key, graphicHex, textHex) {
    if (closed) return;
    let scr = screens.get(key);
    if (!scr) { scr = { g: '', t: '', dirty: false }; screens.set(key, scr); } // 처음엔 빈 화면(전부 0) 위에 덮는다
    if (graphicHex != null) scr.g = graphicHex;
    if (textHex != null) scr.t = textHex;
    scr.dirty = true;
    if (!inFlight) queueMicrotask(pump);
  }
  const send = (graphicHex, textHex) => update('', graphicHex, textHex);
  /** 한 닷패드에만 낸다(TARGETS). 그 닷패드의 마지막 전체 화면에 덮는다. */
  const sendTo = (address, graphicHex, textHex) => update(String(address || ''), graphicHex, textHex);
  function resend(address) {
    const scr = screens.get(address);
    if (scr && !closed) { scr.dirty = true; if (!inFlight) queueMicrotask(pump); }
  }
  // 전체 보내기('')는 닷패드 크기(600자)로 낸다 — 모나크는 600자를 가운데에 놓고, 닷패드에는 960자가 가지 않는다.
  const sizes = (address) => {
    const d = address ? (devices.find((x) => x.address === address) || {}) : (devices.find((x) => !isMonarch(x)) || {});
    if (isMonarch(d)) {
      const len = String((screens.get(address) || {}).g || '').length;
      return { g: len > 600 ? 480 : 300, t: TEXT_DEFAULT }; // 960자(꽉 차게) 아니면 600자(가운데)
    }
    return {
      g: (d.graphicCols && d.graphicLines) ? d.graphicCols * d.graphicLines : GRAPHIC_DEFAULT,
      t: d.brailleCells || TEXT_DEFAULT,
    };
  };
  const hasMonarch = () => devices.some(isMonarch);

  return {
    get devices() { return devices; },
    get label() { const d = devices[0]; return d ? (d.alias || d.name) : ''; },
    send,
    sendTo,
    resend,
    // 모나크가 있으면 전체 올림·내림(깜박임)은 하지 않는다 — 빠른 화면 바뀜을 따라오지 못하고, 다음 화면이 곧 덮는다.
    allUp() { if (hasMonarch()) return; const s = sizes(); send('ff'.repeat(s.g), 'ff'.repeat(s.t)); },
    allDown() { if (hasMonarch()) return; const s = sizes(); send('00'.repeat(s.g), '00'.repeat(s.t)); }, // '00' 으로 채운 전체 화면
    status: dotTunesStatus,
    close() { closed = true; screens.clear(); try { es.close(); } catch (e) {} },
  };
}

/**
 * DotPadSDK 와 같은 모양(setCallBack · displayGraphicData · displayTextData · displayAllUp/Down)으로
 * Dot Tunes 를 감싼다. 게임은 `sdk` 자리에 이것을 넣으면 화면·키 코드를 거의 그대로 쓸 수 있다.
 * - 닷패드가 붙으면 메시지 콜백에 DataCodes.Connected, 빠지면 DataCodes.Disconnected 를 준다
 *   (빠져도 연결은 유지 — Dot Tunes 가 3분 동안 다시 붙인다. 게임은 «기다리는 중»만 알리면 된다).
 * - 키 콜백은 SDK 와 같은 (device, keyCode, detail) 로 부른다. device.address 로 어느 닷패드의 키인지 안다.
 * @returns {Promise<null | object>}
 */
export async function openDotTunesSdk({ DataCodes }) {
  let msgCb = null, keyCb = null, wasOn = false;
  const listeners = new Set(); // 닷패드 목록이 바뀔 때마다 (여러 대를 쓰는 게임용)
  const emit = (devs) => {
    for (const fn of listeners) { try { fn(devs || []); } catch (_) {} }
    const on = !!(devs && devs.length);
    if (!msgCb || on === wasOn) return; // 콜백이 붙기 전 변화는 setCallBack 때 한 번에 알린다
    wasOn = on;
    msgCb(devs[0] || null, on ? DataCodes.Connected : DataCodes.Disconnected, '');
  };
  const tapListeners = new Set();
  const link = await openDotTunes({
    onKey: (keyCode, detail, k) => { if (keyCb) keyCb(k, keyCode, detail); },
    onDevices: emit,
    onTap: (t) => { for (const fn of tapListeners) { try { fn(t); } catch (_) {} } },
  });
  if (!link) return null;

  return {
    isDotTunes: true,
    get connected() { return link.devices.length > 0; },
    get label() { return link.label; },
    setCallBack(onMessage, onKeyEvent) {
      msgCb = onMessage; keyCb = onKeyEvent;
      // 지금 붙어 있는 닷패드를 «연결됨»으로 알린다 (호출한 쪽이 sdk 를 바꿔 끼운 다음에).
      // 0대면 아무것도 알리지 않는다 — 게임이 connected 를 보고 «기다리는 중»을 띄운다.
      setTimeout(() => emit(link.devices), 0);
    },
    getConnectedDevices() { return link.devices.slice(); },
    /** 지금 연결된 닷패드 목록 (/connect 의 devices — address · name · alias …) */
    get devices() { return link.devices.slice(); },
    /** 닷패드 목록이 바뀔 때마다 부른다. 돌려준 함수를 부르면 그만 듣는다. */
    onDevices(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    /** 모나크가 붙어 있는가 / 붙어 있는 모나크들 */
    get hasMonarch() { return link.devices.some(isMonarch); },
    isMonarch,
    /**
     * 화면 내기 — 모나크가 없으면 지금처럼 전체에(600자 + 글자 줄), 있으면 기기마다 따로(닷패드 600자+글자 줄 / 모나크 960자).
     * monarchHex: 960자 문자열 또는 그것을 돌려주는 함수(모나크가 있을 때만 부른다).
     */
    show(graphicHex, textHex, monarchHex) {
      if (!link.devices.some(isMonarch)) { link.send(graphicHex, textHex); return; }
      let mh = null;
      for (const d of link.devices) {
        if (isMonarch(d)) link.sendTo(d.address, mh || (mh = typeof monarchHex === 'function' ? monarchHex() : monarchHex), null);
        else link.sendTo(d.address, graphicHex, textHex);
      }
    },
    /** 모나크 두드림: fn({ address, x, y, double }) — 좌표는 모나크 핀(x 0~95, y 0~39). 돌려준 함수를 부르면 그만 듣는다. */
    onTap(fn) { tapListeners.add(fn); return () => tapListeners.delete(fn); },
    /** 한 닷패드에만 낸다(TARGETS). 닷패드마다 마지막 전체 화면을 따로 들고 있다가 통째로 보낸다. */
    sendTo(address, graphicHex, textHex) { link.sendTo(address, graphicHex, textHex); },
    displayGraphicData(hex) { link.send(hex, null); },
    displayTextData(hex) { link.send(null, hex); },
    displayAllUp() { link.allUp(); },
    displayAllDown() { link.allDown(); },
    status: link.status,
    close() { link.close(); },
    disconnect() { link.close(); },
  };
}
