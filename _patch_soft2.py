import io

P = r'C:\Users\12452\Desktop\deepseek\astock\daily-update.mjs'
t = io.open(P, encoding='utf-8').read()

old = """const failedNow = results.filter((r) => !r.ok);
if (failedNow.length) lines.push(`⚠️ 失败 ${failedNow.length} 项: ${failedNow.map((f) => f.name).join('、')}`);"""
new = """// 软失败不算失败：它们自己承诺"抓不到就沿用旧数据"，写进推送会让人以为数据坏了。
const failedNow = results.filter((r) => !r.ok && !r.soft);
const softNow = results.filter((r) => !r.ok && r.soft);
if (failedNow.length) lines.push(`⚠️ 失败 ${failedNow.length} 项: ${failedNow.map((f) => f.name).join('、')}`);
if (softNow.length) lines.push(`（${softNow.map((f) => f.name).join('、')} 这次没抓到新数据，沿用旧数据）`);"""
assert old in t
t = t.replace(old, new, 1)

# 日志汇总行也把软失败写成 warn，便于以后统计
old_log = """const logLine = `${new Date().toISOString()}\\t${results.map((r) => `${r.name}:${r.ok ? 'ok' : 'FAIL'}`).join(' ')}\\n`;"""
new_log = """const logLine = `${new Date().toISOString()}\\t${results.map((r) => `${r.name}:${r.ok ? 'ok' : (r.soft ? 'warn' : 'FAIL')}`).join(' ')}\\n`;"""
assert old_log in t
t = t.replace(old_log, new_log, 1)

io.open(P, 'w', encoding='utf-8').write(t)
print('ok')
