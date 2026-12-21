// 把 hide-blocks.js（长按小块隐藏）注入生成的页面（幂等）
import { readFileSync, writeFileSync } from 'node:fs';

export function injectHide(file) {
  let s = readFileSync(file, 'utf8');
  if (s.includes('/*HIDEBLOCKS')) return;
  const hide = readFileSync(new URL('./hide-blocks.js', import.meta.url), 'utf8').replace(/<\/script>/gi, '<\\/script>');
  const tag = '\n<script>/*HIDEBLOCKS*/\n' + hide + '\n</script>\n';
  if (s.includes('</body>')) s = s.replace('</body>', tag + '</body>');
  else s += tag;
  writeFileSync(file, s);
}
