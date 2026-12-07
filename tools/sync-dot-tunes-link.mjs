// shared/dot-tunes-link.js 를 각 게임의 dotpad-sdk/ 로 복사한다.
//   node tools/sync-dot-tunes-link.mjs          복사
//   node tools/sync-dot-tunes-link.mjs --check  다른 게 있으면 실패(배포 전 확인용)
import { readFileSync, writeFileSync, readdirSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const src = readFileSync(join(root, 'shared', 'dot-tunes-link.js'), 'utf8');
const check = process.argv.includes('--check');
let bad = 0;

for (const name of readdirSync(root)) {
  const sdkDir = join(root, name, 'dotpad-sdk');
  if (!existsSync(join(sdkDir, 'DotPadSDK-3.0.0.js'))) continue;
  const dst = join(sdkDir, 'dot-tunes-link.js');
  const cur = existsSync(dst) ? readFileSync(dst, 'utf8') : null;
  if (cur === src) { console.log('same   ', name); continue; }
  if (check) { console.log('DIFF   ', name); bad++; continue; }
  writeFileSync(dst, src);
  console.log('copied ', name);
}
if (bad) process.exit(1);
