// 只测东财搜索解析：不走整轮探测（避免网络抖动影响判断）
const EM_QUERIES = ['国资委 组建', '国资委 重组', '国务院批准 组建'];
const EM_SEARCH = (kw) => 'https://search-api-web.eastmoney.com/search/jsonp?cb=cb&param=' +
  encodeURIComponent(JSON.stringify({ uid:'', keyword:kw, type:['cmsArticleWebOld'], client:'web', clientType:'web', clientVersion:'curr',
    param:{ cmsArticleWebOld:{ searchScope:'default', sort:'time', pageIndex:1, pageSize:5 } } }));
for (const kw of EM_QUERIES) {
  const r = await fetch(EM_SEARCH(kw), { headers:{ 'User-Agent':'Mozilla/5.0', Referer:'https://so.eastmoney.com/' } });
  const t = await r.text();
  const m = /^\s*cb\(([\s\S]*)\)\s*;?\s*$/.exec(t);
  let j=null; try{ j=JSON.parse(m?m[1]:t); }catch{ console.log(kw,'parse-fail'); continue; }
  const list = ((j.result||{}).cmsArticleWebOld)||[];
  console.log('==', kw, 'n=', list.length);
  for (const it of list.slice(0,3)) console.log('  ', String(it.date).slice(0,10), '|', String(it.title).replace(/<[^>]+>/g,'').slice(0,40));
}
