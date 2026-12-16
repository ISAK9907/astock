import io

P = r'C:\Users\12452\Desktop\deepseek\astock\daily-update.mjs'
t = io.open(P, encoding='utf-8').read()

# 1) 定义「软失败」步骤：它们自己就有"抓不到就沿用旧数据"的契约，
#    退出码非 0 只是说明这次没抓到新数据，不该让整盘日更被判为失败。
old_head = """process.env.DSH_IN_PIPELINE = '1';
for (const [name, script] of steps) {"""
new_head = """// 「软失败」步骤：脚本自己承诺"抓不到就沿用旧数据、绝不丢数据"，
// 所以退出码非 0 只代表这次没拿到新数据，不该让整盘日更被记为失败。
// 2026-10-22 之前 fetch-daily-long 偶发 exit=1（东财 kline 整段封禁 + 同花顺残缺 bar 被挡），
// 结果日更天天显示「⚠️ 失败 1 项」，用户以为数据坏了 —— 数据其实是旧的、完整的。
const SOFT_STEPS = new Set(['长历史日线', '全球市场日线']);

process.env.DSH_IN_PIPELINE = '1';
for (const [name, script] of steps) {"""
assert old_head in t
t = t.replace(old_head, new_head, 1)

# 2) 成功分支不变；失败分支标 soft
old_catch = """    results.push({ name, ok: false, ms, err });
    console.log(`  ✗ ${name.padEnd(14)} ${(ms / 1000).toFixed(1)}s  ${err}`);"""
new_catch = """    const soft = SOFT_STEPS.has(name);
    results.push({ name, ok: false, ms, err, soft });
    console.log(`  ${soft ? '⚠' : '✗'} ${name.padEnd(14)} ${(ms / 1000).toFixed(1)}s  ${err}${soft ? '（软失败：沿用旧数据，不算整盘失败）' : ''}`);"""
assert old_catch in t
t = t.replace(old_catch, new_catch, 1)

# 3) 汇总只把硬失败算失败
old_fail = "const failed = results.filter((r) => !r.ok);"
new_fail = """const failed = results.filter((r) => !r.ok && !r.soft);
const softFailed = results.filter((r) => !r.ok && r.soft);"""
assert old_fail in t
t = t.replace(old_fail, new_fail, 1)

old_summary = """console.log(`\\n完成 ${results.length - failed.length}/${results.length}${failed.length ? `，失败: ${failed.map((f) => f.name).join(', ')}` : ''}`);"""
new_summary = """console.log(`\\n完成 ${results.length - failed.length - softFailed.length}/${results.length}`
  + `${failed.length ? `，失败: ${failed.map((f) => f.name).join(', ')}` : ''}`
  + `${softFailed.length ? `，软失败: ${softFailed.map((f) => f.name).join(', ')}` : ''}`);"""
assert old_summary in t, 'summary line not found'
t = t.replace(old_summary, new_summary, 1)

io.open(P, 'w', encoding='utf-8').write(t)
print('patched soft-fail')
