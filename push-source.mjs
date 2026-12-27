// 把本机「已被 git 跟踪的看板源文件」推到 GitHub 仓库，作为云端日更的输入。
//
// 为什么用 Git Data API 而不是 git push：
//   1) 本地 git 是给用户留历史快照的（backup.mjs），不该掺进跟远端的合并/变基；
//   2) 远端现在只有 6 个构建产物、没有源码，两个历史是无关的；
//   3) 走 API 的话 token 不出现在命令行里，也不会写进 .git/config。
//
// base_tree = 远端当前提交的 tree，只覆盖/新增我们带的文件，其余原样保留。
import { readFileSync, existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { openSync, closeSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';

const cfg = JSON.parse(readFileSync('deploy-config.json', 'utf8'));
const { repo, token } = cfg;
const API = 'https://api.github.com';
const H = {
  Authorization: `Bearer ${token}`,
  Accept: 'application/vnd.github+json',
  'User-Agent': 'dsh-push',
  'X-GitHub-Api-Version': '2022-11-28',
};

async function api(path, init = {}) {
  const r = await fetch(API + path, { ...init, headers: { ...H, ...(init.headers || {}) } });
  const text = await r.text();
  let body = null;
  try { body = JSON.parse(text); } catch { body = text; }
  if (!r.ok) throw new Error(`${init.method ?? 'GET'} ${path} → ${r.status} ${typeof body === 'string' ? body.slice(0, 200) : JSON.stringify(body).slice(0, 300)}`);
  return body;
}

// ---- 待推文件清单：就用本地 git 跟踪的那批（已经过 .gitignore 筛选，不含密钥）----
const TMP = join(tmpdir(), `lsfiles-${process.pid}.txt`);
const fd = openSync(TMP, 'w');
try { execFileSync('git', ['ls-files', '-z'], { stdio: ['ignore', fd, 'ignore'] }); } finally { closeSync(fd); }
const files = readFileSync(TMP, 'utf8').split('\0').filter(Boolean);
try { unlinkSync(TMP); } catch { /* 忽略 */ }
console.log(`待推文件 ${files.length} 个`);

// ---- 部署/构建产物不参与源码同步（2026-12-16 事故 B）----
// 线上 index.html / 看板 / 事件触发页 / 计划台 由 deploy-pages.mjs（本机）和 GitHub Actions 写入；
// 本地这些文件可能是过期产物，一旦被 push-source 当「源码变更」推上去就会覆盖线上新版本
// （实测：本机 10-30 的旧 index.html 把刚部署的 18:34 新版覆盖，功能一整批消失）。
const ARTIFACTS = new Set([
  'index.html', 'astock-dashboard.html', 'event-triggers.html', 'plan.html', 'sector-strength.html', 'shock-card.html', 'intuition.html', 'temperature.html', 'guess.html',
  'version.json', 'automation.json', 'version-plan.json',
  // 本机运行时状态（每分钟在变，不该反复提交；云端用不到）
  'scheduler-daemon.json', 'local-ai/state-ann.json', 'nohup.out',
]);
const skippedArtifacts = files.filter((f) => ARTIFACTS.has(f));
const srcFiles = files.filter((f) => !ARTIFACTS.has(f));
if (skippedArtifacts.length) {
  console.log(`  – 跳过 ${skippedArtifacts.length} 个构建产物（由部署/云端管理，不随源码同步）：${skippedArtifacts.join(', ')}`);
}
if (files.some((f) => f === 'deploy-config.json')) { console.error('✗ deploy-config.json 在清单里，拒绝推送'); process.exit(2); }

// ---- 最后一道防线：这个仓库是**公开**的，推之前必须确认清单里没有外来文件 ----
// 为什么在这里也要查一遍（backup.mjs 里已经有一道）：这条路径**直接面向公开仓库**，
// 而它的输入是 `git ls-files` —— 一旦哪天有人用 `git add -f` 绕过了 .gitignore、
// 或者 .gitignore 又被改漏，这里就是唯一还能拦住的地方。
// 2026-10-12 的教训：一次误暂存里含 9 个 .WAV 私人录音，当时仓库刚设为公开。
const FOREIGN = ['avradio/', '航空录音/', 'tools/workbench/', 'aviation/', '737/', 'gesture_keys/'];
const SECRET_LIKE = ['deploy-config.json', '.env', 'bark.json', 'push-config.json', 'credentials', 'id_rsa',
  // 私人财务数据的**精确文件名**。2026-10-13 新增 —— 这个仓库是公开的，进去就等于公开仓位。
  // ⚠️ 这里只能写精确名，不能写 'holdings' 这种子串 —— 实测它会匹配到正当源码
  //    plan-holdings.js，把整个推送拦下来（闸门本身没错，规则太宽）。
  //    扩展名类的判定交给下面的 PRIVATE_EXT。
  'holdings.local.json'];
const PRIVATE_EXT = /\.local\.json$/;
// 用户 2026-10-13 明确同意把持仓快照公开，所以这个文件**允许**推送；
// 但 holdings.local.json / *.local.json 仍然拦（那是本机私有版）。
const PUB_OK = new Set(['pa7k3f.json']);
const hits = [];
for (const f of files) {
  if (FOREIGN.some((p) => f === p || f.startsWith(p))) hits.push([f, '外来项目目录']);
  if (/\.(WAV|wav|zip|pyc|xlsx?|docx?|pptx?|mp3|mp4)$/i.test(f)) hits.push([f, '不应入库的文件类型']);
  if (PUB_OK.has(f)) continue; // 用户同意公开的持仓快照
  if (SECRET_LIKE.some((s) => f.toLowerCase().includes(s))) hits.push([f, '疑似密钥/凭据']);
  if (PRIVATE_EXT.test(f)) hits.push([f, '私人数据文件（.local.json）']);
}
if (hits.length) {
  console.error(`\n✗ 拒绝推送：待推清单里有 ${hits.length} 个可疑文件`);
  for (const [f, why] of hits.slice(0, 15)) console.error(`    ${f}   ← ${why}`);
  if (hits.length > 15) console.error(`    …还有 ${hits.length - 15} 个`);
  console.error('\n  这个仓库是公开的。请先从 git 跟踪里移除（git rm --cached <路径>）并加进 .gitignore。');
  process.exit(7);
}
console.log(`  ✓ 清单检查通过（无外来目录 / 无私人文件类型 / 无凭据）`);

const owner = (await api('/user')).login;
console.log(`目标仓库 ${owner}/${repo}`);

// ---- 远端当前 HEAD ----
const ref = await api(`/repos/${owner}/${repo}/git/ref/heads/main`);
const baseSha = ref.object.sha;
const baseCommit = await api(`/repos/${owner}/${repo}/git/commits/${baseSha}`);
console.log(`远端 HEAD = ${baseSha.slice(0, 8)}  tree = ${baseCommit.tree.sha.slice(0, 8)}`);

// ---- 只上传「内容变了 / 远端没有」的文件（用 git blob sha 比对）----
// 远端已有 160+ 个文件；全量重传 300 多个 blob 会撞 GitHub secondary rate limit（2026-12-16 实测 180 个后 403）。
const remoteTree = await api(`/repos/${owner}/${repo}/git/trees/${baseCommit.tree.sha}?recursive=1`);
const remoteBlob = new Map((remoteTree.tree || []).filter((x) => x.type === 'blob').map((x) => [x.path, x.sha]));
const changed = [];
for (const f of srcFiles) {
  if (!existsSync(f)) { console.log(`  ! 本地缺失，跳过 ${f}`); continue; }
  const lsha = execFileSync('git', ['hash-object', f], { encoding: 'utf8' }).trim();
  const rsha = remoteBlob.get(f.replace(/\\/g, '/'));
  if (rsha !== lsha) changed.push(f);
}
console.log(`需上传 ${changed.length} 个（远端已有 ${srcFiles.length - changed.length} 个相同，跳过）`);
if (!changed.length) { console.log('✓ 无需同步（源码与远端一致）'); process.exit(0); }

// ---- 并发创建 blobs（低速 + 403 退避重试）----
const entries = [];
let done = 0, failed = 0;
const CONC = 3;
let cursor = 0;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function apiRetry(path, init, tries = 5) {
  for (let i = 0; i < tries; i++) {
    try { return await api(path, init); }
    catch (e) {
      const m = String(e.message || '');
      if (!/403|429|secondary rate limit/i.test(m) || i === tries - 1) throw e;
      const wait = 20000 * (i + 1);
      console.log(`  …限流，等 ${Math.round(wait / 1000)}s 重试 (${i + 1}/${tries})`);
      await sleep(wait);
    }
  }
}
async function worker() {
  while (cursor < changed.length) {
    const f = changed[cursor++];
    try {
      const content = readFileSync(f);
      const blob = await apiRetry(`/repos/${owner}/${repo}/git/blobs`, {
        method: 'POST',
        body: JSON.stringify({ content: content.toString('base64'), encoding: 'base64' }),
      });
      entries.push({ path: f.replace(/\\/g, '/'), mode: '100644', type: 'blob', sha: blob.sha });
      done++;
      if (done % 10 === 0) console.log(`  已上传 ${done}/${changed.length}`);
      await sleep(250);
    } catch (e) {
      failed++;
      console.log(`  ✗ ${f}: ${e.message}`);
    }
  }
}
if (changed.length) await Promise.all(Array.from({ length: CONC }, worker));
console.log(`blob 上传完成：成功 ${entries.length}，失败 ${failed}`);
if (failed) { console.error('✗ 有文件上传失败，中止（避免推一个残缺的树）'); process.exit(3); }

// ---- 建树（基于 base_tree，只覆盖我们带的路径）----
const tree = await api(`/repos/${owner}/${repo}/git/trees`, {
  method: 'POST',
  body: JSON.stringify({ base_tree: baseCommit.tree.sha, tree: entries }),
});
console.log(`新 tree = ${tree.sha.slice(0, 8)}  条目 ${tree.tree?.length ?? '?'}`);

// ---- 提交 ----
const msg =
  `同步看板源码到云端（${entries.length} 个文件变更）\n\n` +
  `云端日更/盘前会用仓库里的 build-dashboard.mjs + 各注入脚本来重建看板；\n` +
  `此前仓库里缺 table-fit.js、candles.js / intraday-zoom.js / build-dashboard.mjs 是旧版，\n` +
  `云端一跑就把线上看板覆盖成没有「默认 5 日分时 / 60 根日K / 表格适配 / 四图联动」的旧版。\n` +
  `本次补齐：table-fit.css/js、candles.js、intraday-zoom.js、panels.js、build-dashboard.mjs、\n` +
  `build-events.mjs、events-page.js、fetch-event-intraday.mjs 等。`;
const commit = await api(`/repos/${owner}/${repo}/git/commits`, {
  method: 'POST',
  body: JSON.stringify({ message: msg, tree: tree.sha, parents: [baseSha] }),
});
console.log(`新提交 = ${commit.sha.slice(0, 8)}`);

// ---- 移动 main ----
await api(`/repos/${owner}/${repo}/git/refs/heads/main`, {
  method: 'PATCH',
  body: JSON.stringify({ sha: commit.sha, force: false }),
});
console.log(`✓ main 已指向 ${commit.sha.slice(0, 8)}`);
console.log(`  https://github.com/${owner}/${repo}/commit/${commit.sha}`);
