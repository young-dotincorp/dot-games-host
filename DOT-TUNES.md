# Dot Tunes 연결

Dot Tunes(닷패드를 대신 잡아 두는 Windows 앱)가 켜져 있으면 게임이 연결 단추·기기 고르기 없이 그쪽으로 닷패드를 쓴다. Dot Tunes가 없으면 지금처럼 DotPadSDK로 직접 연결한다.

적용한 게임: dotsimon · dotbattle · dotbraille · dotmaze · tictactoe · robo77

## 파일

- `shared/dot-tunes-link.js` — 원본. `GET /connect` · `POST /send` · `GET /events`(SSE)를 다룬다.
- `<게임>/dotpad-sdk/dot-tunes-link.js` — 원본의 복사본. 게임 폴더마다 SDK를 따로 두는 방식에 맞춰 같은 내용을 둔다.
  고칠 때는 `shared/`를 고친 뒤 `node tools/sync-dot-tunes-link.mjs`로 복사한다(`--check`로 어긋남 확인).

## 동작

| 상황 | 동작 |
|---|---|
| 페이지를 열 때 | 항상 Dot Tunes에 묻는다. 응답하면 Dot Tunes 모드(닷패드가 있으면 «연결됨», 0대면 «Dot Tunes에서 닷패드를 기다리는 중» — 직접 연결 안 함) |
| Dot Tunes로 붙은 뒤 닷패드가 빠짐 | 연결을 끝내지 않고 «닷패드 기다리는 중»을 알림. 다시 붙으면 화면을 다시 낸다 |
| Dot Tunes를 끔 | «기다리는 중»으로 바뀌고, 단추를 누르면 Dot Tunes가 없음을 확인한 뒤 직접 연결로 돌아간다 |
| 직접 연결 중 | Dot Tunes를 쓰지 않는다(두 방식을 섞지 않음) |


키 입력은 Dot Tunes가 SDK 값 그대로(`KeyFunction1`, `PanningLeft`, `LPF1` …) 넘기므로 기존 `handleDotPadKey`에 그대로 들어간다. `KeyRaw`로 시작하는 raw 키(`KeyRawFunction`·`KeyRawPerkins`)는 버린다 — SDK 3.0.0은 이 키를 내지 않아서, 넘기면 키 한 번에 동작이 2~3번 일어난다.

`/send`는 전체 화면만 받으므로, 그래픽이나 점자 한쪽만 바뀌어도 마지막 전체 화면에 덮어 그래픽·점자를 함께 보낸다. `displayAllDown()`은 `'00'`으로 채운 전체 화면이다.

## Dot Tunes 쪽에 알릴 것

- 운영 출처(경로 제외): `https://dot-games-host.vercel.app` — Dot Tunes 허용 목록(`dot-tunes/src/main/config.js`의 ALLOWED_ORIGINS)에 이미 있다(12/7 16:38 이후 설치 파일). 미리보기 주소(`*-git-*.vercel.app` 등)에서 시험하려면 그 주소도 더해야 한다.
- CSP: 이 저장소에는 CSP가 없다. 나중에 넣으면 `connect-src`에 `http://127.0.0.1:8291`을 더한다.

## 확인

1. Dot Tunes 실행 + 닷패드 연결(Dot Connect Mate는 종료).
2. `python -m http.server 8000` 후 `http://localhost:8000/dotsimon/` 등 열기 → 연결 단추 없이 닷패드에 화면이 나오는지, F1~F4·넘김 키가 직접 연결 때처럼 동작하는지.
3. Dot Tunes «문제 해결 → 연결 정보»에 «키 입력을 받는 웹 1곳»이 뜨는지.
4. 닷패드 전원 껐다 켜기 → 끊기지 않고 화면이 다시 나오는지.
5. Dot Tunes를 끈 채 열기 → 기존 연결 단추가 정상 동작하는지.
