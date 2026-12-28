// 把 hide-blocks.js（长按小块隐藏 + 「隐藏功能解释小字」CSS）注入生成的页面（幂等，内容变了会替换）
import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';

export function injectHide(file) {
  let s = readFileSync(file, 'utf8');
  const hide = readFileSync(new URL('./hide-blocks.js', import.meta.url), 'utf8').replace(/<\/script>/gi, '<\\/script>');
  if (/<html\s/.test(s) && !/<html[^>]*\bclass="[^"]*help-off/.test(s)) s = s.replace(/<html\s/, '<html class="help-off" ');
  const h = createHash('sha1').update(hide).digest('hex').slice(0, 8);
  const mark = '/*HIDEBLOCKS ' + h + '*/';
  if (s.includes(mark)) return;
  const tag = '\n<script>' + mark + '\n' + hide + '\n</script>\n';
  const re = /\n?<script>\/\*HIDEBLOCKS[^\n]*\n[\s\S]*?<\/script>\n?/;
  if (re.test(s)) s = s.replace(re, tag);
  else if (s.includes('</body>')) s = s.replace('</body>', tag + '</body>');
  else s += tag;
  writeFileSync(file, s);
}
