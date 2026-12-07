// dot-tunes-link.js — Dot Tunes(Windows 앱)가 켜져 있으면 그쪽으로 닷패드를 쓴다.
// 없으면 null 을 돌려주고, 게임은 지금처럼 DotPadSDK 로 직접 연결한다.
//
// 명세: 작업 요청 — 닷 게임즈의 게임을 Dot Tunes 로 연결하기 (2026-12-07)
//   GET  /connect  닷패드 목록 (app === 'dot-tunes' 이면 Dot Tunes)
//   POST /send     화면 내기 (GRAPHIC_HEX / TEXT_HEX — SDK 에 주던 hex 그대로)
//   GET  /events   SSE: devices(기기 변화) · key(키 입력, SDK 키 콜백과 같은 값)
//
// 이 파일은 저장소 루트 shared/ 가 원본이고, 각 게임의 dotpad-sdk/ 에 같은 내용으로 복사해 둔다
// (게임 폴더마다 SDK 를 따로 두는 기존 방식과 맞춤). 고칠 때는 shared/ 를 고치고
// `node tools/sync-dot-tunes-link.mjs` 로 복사한다.

export const DOT_TUNES_BASE = 'http://127.0.0.1:8291';
const FLAG_KEY = 'dot_games_dottunes'; // Dot Tunes 로 연결한 적 있는 브라우저 표시
const GRAPHIC_DEFAULT = 300; // 320 기준 30×10셀
const TEXT_DEFAULT = 20;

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

/**
 * 페이지를 열자마자 Dot Tunes 에 물어봐도 되는지.
 * 최근 Chrome 은 공개 사이트가 127.0.0.1 에 요청하면 «로컬 네트워크 접근» 창을 띄울 수 있어서,
 * Dot Tunes 로 연결한 적이 있는 브라우저(또는 개발용 localhost)에서만 자동으로 묻는다.
 * 처음 쓰는 사람은 «닷패드 연결» 단추를 누를 때 Dot Tunes 를 먼저 찾는다.
 */
export function shouldAutoProbe() {
  if (/^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname)) return true;
  try { return localStorage.getItem(FLAG_KEY) === '1'; } catch (e) { return false; }
}
function markUsed() { try { localStorage.setItem(FLAG_KEY, '1'); } catch (e) {} }

/**
 * Dot Tunes 에 붙는다. 닷패드가 한 대 이상일 때만 연결 객체를, 아니면 null.
 * @returns {Promise<null | { devices, send(graphicHex, textHex), allUp(), allDown(), status(), close() }>}
 */
export async function openDotTunes({ onKey, onDevices } = {}) {
  const first = await ask('/connect');
  if (!first || first.app !== 'dot-tunes' || !(first.devices || []).length) return null;
  markUsed();

  let devices = first.devices;
  let closed = false;
  const setDevices = (d) => { devices = d || []; if (!closed && onDevices) onDevices(devices); };

  const es = new EventSource(DOT_TUNES_BASE + '/events');
  es.addEventListener('devices', (e) => { try { setDevices(JSON.parse(e.data).devices); } catch (_) {} });
  es.addEventListener('key', (e) => {
    try { const k = JSON.parse(e.data); if (!closed && onKey) onKey(k.keyCode, k.detail || '', k); } catch (_) {}
  });
  // 다시 붙으면(Dot Tunes 재시작 등) 목록을 새로 받는다. 끊기면 브라우저가 알아서 다시 붙는다(retry 2000).
  es.onopen = async () => { const r = await ask('/connect'); if (r && r.app === 'dot-tunes') setDevices(r.devices); };
  es.onerror = () => { if (devices.length) setDevices([]); };

  // 그래픽·점자를 한 요청으로 묶고, 요청은 하나씩 순서대로 보낸다(밀리면 최신 화면만).
  let next = null, inFlight = false;
  async function pump() {
    if (inFlight || !next || closed) return;
    const p = next; next = null; inFlight = true;
    const body = { SENDER: 'CANVAS', TYPE: 'PRINT_DOTPAD' };
    if (p.g != null) body.GRAPHIC_HEX = p.g;
    if (p.t != null) body.TEXT_HEX = p.t;
    try {
      await ask('/send', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    } finally {
      inFlight = false;
      if (next) pump();
    }
  }
  function send(graphicHex, textHex) {
    if (closed) return;
    if (!next) next = {};
    if (graphicHex != null) next.g = graphicHex;
    if (textHex != null) next.t = textHex;
    if (!inFlight) queueMicrotask(pump);
  }
  const sizes = () => {
    const d = devices[0] || {};
    return {
      g: (d.graphicCols && d.graphicLines) ? d.graphicCols * d.graphicLines : GRAPHIC_DEFAULT,
      t: d.brailleCells || TEXT_DEFAULT,
    };
  };

  return {
    get devices() { return devices; },
    get label() { const d = devices[0]; return d ? (d.alias || d.name) : ''; },
    send,
    allUp() { const s = sizes(); send('ff'.repeat(s.g), 'ff'.repeat(s.t)); },
    allDown() { const s = sizes(); send('00'.repeat(s.g), '00'.repeat(s.t)); },
    status: dotTunesStatus,
    close() { closed = true; next = null; try { es.close(); } catch (e) {} },
  };
}

/**
 * DotPadSDK 와 같은 모양(setCallBack · displayGraphicData · displayTextData · displayAllUp/Down)으로
 * Dot Tunes 를 감싼다. 게임은 `sdk` 자리에 이것을 넣으면 화면·키 코드를 거의 그대로 쓸 수 있다.
 * - 닷패드가 붙으면 메시지 콜백에 DataCodes.Connected, 빠지면 DataCodes.Disconnected 를 준다
 *   (빠져도 연결은 유지 — Dot Tunes 가 3분 동안 다시 붙인다. 게임은 «기다리는 중»만 알리면 된다).
 * - 키 콜백은 SDK 와 같은 (device, keyCode, detail) 로 부른다.
 * @returns {Promise<null | object>}
 */
export async function openDotTunesSdk({ DataCodes }) {
  let msgCb = null, keyCb = null, wasOn = false;
  const emit = (devs) => {
    const on = !!(devs && devs.length);
    if (!msgCb || on === wasOn) return; // 콜백이 붙기 전 변화는 setCallBack 때 한 번에 알린다
    wasOn = on;
    msgCb(devs[0] || null, on ? DataCodes.Connected : DataCodes.Disconnected, '');
  };
  const link = await openDotTunes({
    onKey: (keyCode, detail, k) => { if (keyCb) keyCb(k, keyCode, detail); },
    onDevices: emit,
  });
  if (!link) return null;

  return {
    isDotTunes: true,
    get connected() { return link.devices.length > 0; },
    get label() { return link.label; },
    setCallBack(onMessage, onKeyEvent) {
      msgCb = onMessage; keyCb = onKeyEvent;
      // 지금 붙어 있는 닷패드를 «연결됨»으로 알린다 (호출한 쪽이 sdk 를 바꿔 끼운 다음에)
      setTimeout(() => emit(link.devices), 0);
    },
    getConnectedDevices() { return link.devices.slice(); },
    displayGraphicData(hex) { link.send(hex, null); },
    displayTextData(hex) { link.send(null, hex); },
    displayAllUp() { link.allUp(); },
    displayAllDown() { link.allDown(); },
    status: link.status,
    close() { link.close(); },
    disconnect() { link.close(); },
  };
}
