import io

# ── 1) daily-update.mjs 结尾自动留记录（手动跑也记，计划任务那层已有记录会被去重）──
P = r'C:\Users\12452\Desktop\deepseek\astock\daily-update.mjs'
t = io.open(P, encoding='utf-8').read()
old = """const logLine = `${new Date().toISOString()}\\t${results.map((r) => `${r.name}:${r.ok ? 'ok' : 'FAIL'}`).join(' ')}\\n`;
try { appendFileSync('daily-update.log', logLine); } catch { /* 忽略 */ }
process.exit(failed.length ? 1 : 0);"""
new = """const logLine = `${new Date().toISOString()}\\t${results.map((r) => `${r.name}:${r.ok ? 'ok' : 'FAIL'}`).join(' ')}\\n`;
try { appendFileSync('daily-update.log', logLine); } catch { /* 忽略 */ }

// 手动跑的也要留一条结构化记录 —— 否则「数据是新的」和「记录说落后」会互相打脸。
// 计划任务那层由启动器调用 record-run.mjs，这里 60 秒内同 kind/rc/source 会被去重。
try {
  const { record } = await import('./run-record.mjs');
  record('daily', failed.length ? 1 : 0);
} catch (e) { console.log(`  ! 写运行记录失败: ${e.message}（不影响主流程）`); }

process.exit(failed.length ? 1 : 0);"""
assert old in t
t = t.replace(old, new, 1)
io.open(P, 'w', encoding='utf-8').write(t)
print('daily-update.mjs ok')

# ── 2) run-premarket.cmd 的补跑分支也要记一条 ──
P = r'C:\Users\12452\Desktop\deepseek\astock\run-premarket.cmd'
t = io.open(P, encoding='utf-8').read()
old = """%NODE% daily-update.mjs --no-push >> %LOG% 2>&1
echo [%date% %time%] catchup rc=%ERRORLEVEL% >> %LOG%"""
new = """%NODE% daily-update.mjs --no-push >> %LOG% 2>&1
set CRC=%ERRORLEVEL%
%NODE% record-run.mjs daily %CRC% >> %LOG% 2>&1
echo [%date% %time%] catchup rc=%CRC% >> %LOG%"""
assert old in t
t = t.replace(old, new, 1)
io.open(P, 'w', encoding='utf-8').write(t)
print('run-premarket.cmd ok, non-ascii:', sum(1 for b in t.encode('utf-8') if b > 127))
