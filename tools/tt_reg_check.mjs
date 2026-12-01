#!/usr/bin/env node
// CIC BA 排课 · 课表制作「📝 注册用课表」方案 A 检查(2026-11-25)
// 打开页面(匿名只读,写入一律拦下),用该学期的存档(没有就一键排一次)画出注册用课表,列出:版块 1/2/3 各占哪些格、冲突的一般课与届别,并存一张截图。
// 用法:  node tools/tt_reg_check.mjs [学期=2569-2] [输出资料夹]   只需 Node 22+ 与 Chrome。改到注册用课表时,推送前跑一次。
// 用无头 Chrome 打开页面(匿名只读,写入一律拦下),对「按课程」「按上/下半」两种排序各量:
//   ① 画面表格的课程顺序  ② 导出 Excel 的课程顺序(必须和画面一样)  ③ 列印版面(列印媒体)实际印出的课数、页数(必须是全部课,不能只印一部分)
// 用法:  node tools/tt_dates_check.mjs [学期=2569-2] [输出资料夹] [网站根资料夹=本 repo]
//   第三个参数可指向别的拷贝(例如旧版 worktree)来重现问题。只需 Node 22+ 与 Chrome。改到上课日期的导出/列印时,推送前跑一次。
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { readFile, writeFile, mkdtemp, rm, mkdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, extname, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = process.argv[4] ? resolve(process.argv[4]) : join(dirname(fileURLToPath(import.meta.url)), '..');
const SEM = process.argv[2] || '2569-2', OUT = process.argv[3] || join(tmpdir(), 'tt-reg-check');
const sleep = ms => new Promise(r => setTimeout(r, ms));
const CHROME = [process.env.CHROME, '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'].find(p => p && existsSync(p));
await mkdir(OUT, { recursive: true });
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.json': 'application/json', '.css': 'text/css' };
const server = createServer(async (req, res) => { try { const p = decodeURIComponent(new URL(req.url, 'http://x').pathname); const f = join(ROOT, p === '/' ? 'index.html' : p); if (!f.startsWith(ROOT)) throw 0; res.writeHead(200, { 'Content-Type': MIME[extname(f)] || 'application/octet-stream' }); res.end(await readFile(f)); } catch { res.writeHead(404); res.end(); } });
await new Promise(r => server.listen(0, '127.0.0.1', r));
const target = `http://127.0.0.1:${server.address().port}/index.html`;
const profile = await mkdtemp(join(tmpdir(), 'ba-reg-'));
const chrome = spawn(CHROME, ['--headless=new', '--disable-gpu', '--no-sandbox', '--no-first-run', '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--window-size=1400,900', 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'] });
const wsUrl = await new Promise((res, rej) => { let buf = ''; const t = setTimeout(() => rej(new Error('Chrome 启动超时')), 20000); chrome.stderr.on('data', d => { buf += d; const m = buf.match(/DevTools listening on (ws:\/\/\S+)/); if (m) { clearTimeout(t); res(m[1]); } }); });
const port = new URL(wsUrl).port;
const page = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).find(t => t.type === 'page');
const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
let seq = 0; const pending = new Map(); const errors = [];
ws.onmessage = ev => { const m = JSON.parse(ev.data); if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); return; } if (m.method === 'Runtime.exceptionThrown') { const d = m.params.exceptionDetails; errors.push(((d.exception && d.exception.description) || d.text).split('\n')[0]); } };
const send = (method, params = {}) => new Promise(r => { const id = ++seq; pending.set(id, r); ws.send(JSON.stringify({ id, method, params })); });
const evaluate = async expr => { const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true }); if (r.result && r.result.exceptionDetails) throw new Error((r.result.exceptionDetails.exception || {}).description || r.result.exceptionDetails.text); return r.result && r.result.result ? r.result.result.value : undefined; };

let fail = 0; const ok = (good, msg) => { if (!good) fail++; console.log((good ? '✅ ' : '❌ ') + msg); };
try {
  await send('Runtime.enable'); await send('Page.enable');
  await send('Page.navigate', { url: target + '?dc=' + Date.now() }); await sleep(3000);
  await evaluate(`(function(){window.gasPost=async function(){return {success:true};};window.alert=function(){};window.confirm=function(){return false;};window.print=function(){};
    window.__blob=null;const o=URL.createObjectURL.bind(URL);URL.createObjectURL=function(b){window.__blob=b;return o(b);};return true;})()`);
  await evaluate(`(currentRole='teacher', unlockApp(), true)`);
  for (let i = 0; i < 40; i++) { await sleep(500); if (await evaluate(`(typeof schD!=='undefined'&&schD.length>0)`)) break; }
  await evaluate(`switchTab('tt')`); await sleep(1500);
  await evaluate(`(function(){const s=document.getElementById('tt-sem');s.value='${SEM}';s.dispatchEvent(new Event('change'));return true;})()`); await sleep(3000);
  // 有存档就用存档的课表;没有就一键排一次
  const hasSol = await evaluate(`(!!(_ttCache.sol||_ttCache.tt))`);
  if (!hasSol) { await evaluate(`(ttAutoSolve(),true)`); for (let i = 0; i < 240; i++) { await sleep(500); if (await evaluate(`(!_ttSolving&&!!_ttCache.sol)`)) break; } }
  const SOLX = '(_ttCache.sol||(_ttCache.tt?_ttSolutionFromSaved(_ttCache.sem,_ttCache.tt):null))';
  const info = JSON.parse(await evaluate(`(function(){const sol=${SOLX};return JSON.stringify(sol?{caps:(sol.placements||[]).filter(p=>p.isCap).length,plan:(function(){const P=_ttRegPlanA(sol);return {b1:P.txt('b1'),b2:P.txt('b2'),b3:P.txt('b3'),hit:P.hit.map(h=>({c:_ttName(h.p),co:h.co,wh:h.wh}))};})()}:null);})()`));
  if (!info) { ok(false, '没有可测的课表'); throw new Error('no sol'); }
  console.log(`学期 ${SEM}:Capstone ${info.caps} 门`);
  if (info.caps === 0) { ok(/没有 Capstone 课/.test(await evaluate(`(function(){const sol=${SOLX};return _ttRegHtml(sol);})()`)), '这学期没有 Capstone 课:画面写明「没有 Capstone 课」,略过其余检查'); throw new Error('no sol'); }
  console.log(`  版块 1:${info.plan.b1}　版块 2:${info.plan.b2}　版块 3:${info.plan.b3}`);
  info.plan.hit.forEach(h => console.log(`  冲突:${h.c}（${h.wh.join('、')}）→ ${h.co.join('、')}`));
  ok(info.caps > 0, '有 Capstone 课');
  ok(/整天/.test(info.plan.b1) && /整天/.test(info.plan.b2), '版块 1、2 都在周五整天');
  ok(info.plan.b3.split('＋').length === 2, '版块 3 有两格');
  // 画出来 + 截图
  const txt = await evaluate(`(function(){const sol=${SOLX};let d=document.getElementById('__regchk');if(d)d.remove();d=document.createElement('div');d.id='__regchk';d.style.cssText='position:absolute;left:0;top:0;width:1000px;background:#fff;z-index:99999;padding:12px';d.innerHTML=_ttRegHtml(sol);document.body.appendChild(d);return d.innerText;})()`);
  ok(/三个版块总览/.test(txt) && /版块 1＋3 的学生/.test(txt) && /版块 2 的学生/.test(txt), '画面有:三个版块总览、版块 1＋3、版块 2 的学生');
  ok(!/重新选第二天|还没选定/.test(txt), '画面没有旧的「第二天」字样');
  const shot = await send('Page.captureScreenshot', { format: 'png', clip: { x: 0, y: 0, width: 1024, height: 1500, scale: 1 } });
  if (shot.result && shot.result.data) { await writeFile(join(OUT, `reg-${SEM}.png`), Buffer.from(shot.result.data, 'base64')); console.log(`  截图:${join(OUT, `reg-${SEM}.png`)}`); }
  // 老师「注册打卡」:依授课老师表要有注册时间(版块 3 在周五以外),地点 51305;版块 1、2 的老师不重复列
  const clk = JSON.parse(await evaluate(`JSON.stringify((function(){const sol=${SOLX};const D=_ttEntityData(sol,'teacher');const o={};Object.keys(D.grp).forEach(function(t){const r=D.grp[t].raw,ks=Object.keys(r).filter(function(k){return r[k].some(function(x){return x.p._regClk;});});if(ks.length)o[t]=ks.map(function(k){const x=r[k].filter(function(y){return y.p._regClk;})[0];return k+'@'+x.p.room+'|'+x.p.count+'人';});});const caps=(sol.placements||[]).filter(function(p){return p.isCap&&p.tc;}),t3=[],tx=[];caps.forEach(function(p){const a=_ttRegGrp(p)==='b3'?t3:tx;if(a.indexOf(p.tc)<0)a.push(p.tc);});
    return {o:o,t3:t3,tx:tx.filter(function(t){return t3.indexOf(t)<0;}),html:_ttEntityCards(sol,'teacher').indexOf('注册打卡')>=0,fri:t3.length>0&&t3.every(function(t){const e=D.grp[t];return !!(e&&e.raw['下|周五|am']&&e.raw['下|周五|pm']);})};})())`));
  console.log('  注册打卡:' + JSON.stringify(clk.o));
  if (info.plan.b3 !== '周五整天') {
    console.log('  版块 3 老师:' + clk.t3.join('、') + '　其余 Capstone 老师:' + clk.tx.join('、'));
    ok(clk.t3.length > 0 && clk.t3.every(t => (clk.o[t] || []).length === 2 && clk.o[t].every(x => /@\d+\|/.test(x))), '版块 3 老师(' + clk.t3.join('、') + ')有两格注册打卡(有教室)');
    ok(clk.fri, '版块 3 老师同时保留周五整天(实际带班)');
  }
  ok(clk.tx.every(t => !clk.o[t]), '版块 1、2 的老师(注册时间＝周五)不重复列注册打卡');
  ok(clk.html, '依授课老师画面出现「注册打卡」');
  // 上课日期:Capstone 一律按注册打卡的时间列,每次 3 小时、15 次＝45 小时
  const dr = JSON.parse(await evaluate(`JSON.stringify((function(){const sol=${SOLX};const rows=_ttCourseDateRows(sol);if(!rows)return null;return rows.filter(function(r){return r.cap;}).map(function(r){return {n:r.name,tc:r.tc,legs:r.legs.map(function(l){return l.wd+l.slot+'@'+l.room+(l.reg?'*':'')+' '+l.dates.length+'天';}),total:r.total,hrs:r.hrs};});})())`));
  if (!dr) console.log('  (这学期没设定上下半日期,略过「上课日期」检查)');
  else {
    dr.forEach(r => console.log(`  上课日期 ${r.n}｜${r.tc}｜${r.legs.join(' / ')}｜${r.total} 次 ${r.hrs} 小时`));
    ok(dr.length > 0 && dr.every(r => r.total === 15 && r.hrs === 45), '上课日期:每门 Capstone 都是 15 次、45 小时');
    const b3 = dr.filter(r => r.legs.some(l => l.includes('*')));
    if (info.plan.b3 !== '周五整天') ok(b3.length > 0 && b3.every(r => r.legs.every(l => /@\d+/.test(l))), '上课日期:版块 3 的 Capstone 按注册打卡的时间列(周二／周四下午，教室=自动挑出的那间)');
    ok(dr.filter(r => !r.legs.some(l => l.includes('*'))).every(r => r.legs.every(l => l.startsWith('周五'))), '上课日期:版块 1、2 的 Capstone 仍是周五上午＋下午');
  }
  // 注册打卡教室(2026-11-25):预设 51305、可改、跟着存档走;被占用／容量不够会警告
  if (info.plan.b3 !== '周五整天') {
    const rr = JSON.parse(await evaluate(`(async function(){
      ttRegSetRoom('');ttRegSlotsAuto();   // 线上存档可能已经有人指定过教室／时间(rr、rs、rx)→ 先改回自动挑再量「预设」
      const sol=${SOLX};const out={};
      out.auto=_ttRegRoom(sol);out.autoIssues=_ttRegRoomIssues(sol).length;
      out.bar=_ttRegHtml(sol).indexOf('老师注册打卡教室')>=0&&_ttRegHtml(sol).indexOf('自动挑')>=0;
      ttRegSetRoom('233');const s2=_ttCache.sol;
      out.bad=_ttRegRoomIssues(s2).map(function(o){return o.why;});
      out.badChip=_ttEntityCards(s2,'teacher').indexOf('⚠')>=0;
      const dr=_ttCourseDateRows(s2).filter(function(r){return r.cap&&r.legs.some(function(l){return l.reg;});});
      out.datesRoom=dr.length>0&&dr.every(function(r){return r.legs.every(function(l){return l.room==='233';});});
      ttRegSetRoom('51405');const s3=_ttCache.sol;out.ok405=_ttRegRoomIssues(s3).length;
      let body=null;const g=window.gasPost;window.gasPost=async function(a,b){body=b||a;return {success:true,version:99};};
      const cf=window.confirm;window.confirm=function(){return true;};const al=window.alert;window.alert=function(){};
      try{window._ttVerCheck=async function(){return undefined;};await ttSave();}catch(e){out.saveErr=String(e.message);}
      window.gasPost=g;window.confirm=cf;window.alert=al;
      out.saved=/"rr":"51405"/.test(JSON.stringify(body||{}));
      ttRegSetRoom('');out.back=_ttRegRoom(_ttCache.sol);
      return JSON.stringify(out);})()`));
    // 依教室号:打卡教室的两个时段也要看得到;被别的课占着会标红
    const rv = JSON.parse(await evaluate(`(function(){
      const sol=${SOLX};const out={};const room=_ttRegRoom(sol);
      const div=document.createElement('div');div.innerHTML=_ttGridHtml('dn',sol);
      const rows=[...div.querySelectorAll('tbody tr')];const row=rows.filter(function(r){return r.cells[0].innerText.indexOf(room)===0;})[0];
      out.room=room;out.chips=row?row.querySelectorAll('.tt-regclk').length:-1;out.bad=row?row.querySelectorAll('td.bad').length:-1;
      out.up=(function(){const d2=document.createElement('div');d2.innerHTML=_ttGridHtml('up',sol);return d2.querySelectorAll('.tt-regclk').length;})();
      ttRegSetRoom('233');const s2=_ttCache.sol;const d3=document.createElement('div');d3.innerHTML=_ttGridHtml('dn',s2);
      const r3=[...d3.querySelectorAll('tbody tr')].filter(function(r){return r.cells[0].innerText.indexOf('233')===0;})[0];
      out.badRoom233=r3?r3.querySelectorAll('td.bad').length:-1;ttRegSetRoom('');
      return JSON.stringify(out);})()`));
    console.log('  依教室号:' + JSON.stringify(rv));
    ok(rv.chips === 2 && rv.up === 0, `依教室号：打卡教室 ${rv.room} 的下半学期有 2 个注册打卡格（上半学期没有）`);
    ok(rv.bad === 0 && rv.badRoom233 >= 2, '依教室号：打卡教室空着不标红；换成被占用的 233 会标红（同教室同时段多门）');
    console.log('  教室:' + JSON.stringify(rr));
    ok(rr.auto && rr.autoIssues === 0 && rr.bar, `注册打卡教室没有写死：自动挑出 ${rr.auto}、没有警告、画面有「自动挑」选择栏`);
    ok(rr.bad.some(w => /已有/.test(w)) && rr.bad.some(w => /容量/.test(w)) && rr.badChip, '换成 233：警告「已有课占用」「容量不够」，老师卡的打卡格标 ⚠');
    ok(rr.datesRoom, '「上课日期」里版块 3 的注册打卡教室跟着换');
    ok(rr.ok405 === 0 && rr.back === rr.auto, '换成 51405 没有警告；选回「自动挑」又回到 '+rr.auto);
    ok(rr.saved, '存档内容里带着注册打卡教室（rr）');
  }
  // 注册打卡可拖(2026-12-01):版块 3 的虚线框拖到周一～周四别的时段／别间教室＝手动指定,跟着存档走;可还原、可改回自动挑
  if (info.plan.b3 !== '周五整天') {
    const dg = JSON.parse(await evaluate(`(async function(){
      const out={};const S=function(){return _ttCache.sol;};const B3=function(){return _ttRegPlanA(S()).b3.map(function(x){return x[0]+x[1];}).join('+');};
      _ttEnsureSol();ttRegSlotsAuto();ttRegSetRoom('');
      const P0=_ttRegPlanA(S());out.auto=B3();out.manual0=P0.manual;const a=P0.b3.map(function(x){return x.slice();});const room0=_ttRegRoom(S());out.room0=room0;
      const half=(_ttRegClockIns(S())[0]||{p:{}}).p.half;out.half=half;
      const free=[];['周一','周二','周三','周四'].forEach(function(d){['am','pm'].forEach(function(s){if(!a.some(function(x){return x[0]===d&&x[1]===s;}))free.push([d,s]);});});
      const T=free[0];out.target=T[0]+T[1];
      const d0=document.createElement('div');d0.innerHTML=_ttGridHtml(half==='up'?'up':'dn',S());out.dragChips=d0.querySelectorAll('.tt-regclk[draggable="true"]').length;
      // 挡下来的三种:周五、另一格所在的时段、另一半学期
      _ttRegMove(a[0],room0,'周五','am',half);out.rejFri=B3()===out.auto;
      _ttRegMove(a[0],room0,a[1][0],a[1][1],half);out.rejSame=B3()===out.auto;
      if(half==='dn'||half==='up'){_ttRegMove(a[0],room0,T[0],T[1],half==='dn'?'up':'dn');out.rejHalf=B3()===out.auto;}else out.rejHalf=true;
      out.stillAuto=!_ttRegPlanA(S()).manual;
      // 真的移动:第一格拖到 T(同教室)
      _ttRegMove(a[0],room0,T[0],T[1],half);
      const P1=_ttRegPlanA(S());out.after=B3();out.manual1=P1.manual;out.hasT=P1.b3.some(function(x){return x[0]===T[0]&&x[1]===T[1];});out.keepOther=P1.b3.some(function(x){return x[0]===a[1][0]&&x[1]===a[1][1];});
      const d1=document.createElement('div');d1.innerHTML=_ttGridHtml(half==='up'?'up':'dn',S());
      out.gridChips=d1.querySelectorAll('.tt-regclk').length;
      const D=_ttEntityData(S(),'teacher');out.tchKeys=[];Object.keys(D.grp).forEach(function(t){const r=D.grp[t].raw;Object.keys(r).forEach(function(k){if(r[k].some(function(x){return x.p._regClk;}))out.tchKeys.push(k);});});
      const dr=(_ttCourseDateRows(S())||[]).filter(function(r){return r.cap&&r.legs.some(function(l){return l.reg;});});
      out.dates=dr.length?dr.every(function(r){return r.legs.some(function(l){return l.wd===T[0]&&l.slot===(T[1]==='am'?'上午':'下午');});}):null;
      const rh=_ttRegHtml(S());out.barManual=rh.indexOf('手动指定')>=0&&rh.indexOf('改回自动挑')>=0;
      out.dirty=!!_ttCache.dirty;
      // 换教室(拖到别间教室的列)
      const other=_ttRoomsByNo(S().rooms).map(function(r){return String(r.code);}).filter(function(c){return c!==String(room0);})[0];
      const O=a[1];   // 没被拖的那一格
      out.pinned=_ttRegRoomAt(S(),T[0],T[1])===room0&&_ttRegRoomAt(S(),O[0],O[1])===room0;   // 拖过时间之后两格的教室都定下来,不会因时间变了跳到别间
      _ttRegMove(T,other,T[0],T[1],half);out.roomMoved=_ttRegRoomAt(S(),T[0],T[1])===other;out.roomKeepTime=B3()===out.after;
      out.eachRoom=_ttRegRoomAt(S(),O[0],O[1])===room0&&_ttRegRoomAt(S(),T[0],T[1])===other;   // 只换被拖的那一格的教室,另一格不跟着换
      {const cl=_ttRegClockIns(S()).filter(function(x){return x.p._regG==='b3';});out.chipRooms=cl.map(function(x){return x.cs[0]+x.cs[1]+'@'+x.cs[2];}).join(',');out.chipEach=cl.length===2&&cl.some(function(x){return x.cs[2]===other;})&&cl.some(function(x){return x.cs[2]===room0;});}
      out.issuesEach=_ttRegRoomIssues(S()).every(function(o){return !o.room||o.room===other||o.room===room0;});
      {const h=_ttRegHtml(S());out.barEach=h.indexOf('@'+other)>=0&&h.indexOf('手动指定')>=0&&h.indexOf('各格不同')>=0;}
      // 还原两步:教室回来、时间回来
      ttUndo();out.undoRoom=_ttRegRoomAt(S(),T[0],T[1])===room0&&B3()===out.after;
      ttUndo();out.undoTime=B3()===out.auto&&!_ttRegPlanA(S()).manual;
      ttRedo();out.redo=B3()===out.after;
      // 「一键排」之后的新课表身上没有这两个栏位:画面与存档都要沿用手动的值
      _ttRegMove(T,other,T[0],T[1],half);const bare=Object.assign({},S());delete bare.regSlots;delete bare.regRoom;delete bare.regRooms;_ttCache.sol=bare;
      out.bareKeeps=B3()===out.after&&_ttRegRoomAt(S(),T[0],T[1])===other&&_ttRegRoomAt(S(),O[0],O[1])===room0;
      let body=null;const g=window.gasPost;window.gasPost=async function(x,y){body=y||x;return {success:true,version:99};};
      const cf=window.confirm;window.confirm=function(){return true;};
      try{window._ttVerCheck=async function(){return undefined;};await ttSave();}catch(e){out.saveErr=String(e.message);}
      window.gasPost=g;window.confirm=cf;
      const js=JSON.stringify(body||{});out.savedRs=/"rs":\\[\\[/.test(js);out.savedRx=js.indexOf('"'+T[0]+'|'+T[1]+'":"'+other+'"')>=0&&js.indexOf('"rx":{')>=0;
      // 从存档读回来
      const pl=(body&&(body.placements||(body.data&&body.data.placements)))||(_ttCache.tt&&_ttCache.tt.placements)||[];
      const back=_ttSolutionFromSaved(_ttCache.sem,{placements:JSON.parse(JSON.stringify(pl))});
      out.reload=_ttRegPlanA(back).b3.map(function(x){return x[0]+x[1];}).join('+')===out.after&&_ttRegPlanA(back).manual&&_ttRegRoomAt(back,T[0],T[1])===other&&_ttRegRoomAt(back,O[0],O[1])===room0;
      // 上方下拉选一间＝两格统一,各格设定清掉
      ttRegSetRoom(other);out.unify=_ttRegRoomAt(S(),T[0],T[1])===other&&_ttRegRoomAt(S(),O[0],O[1])===other&&Object.keys(_ttRegRooms(S())).length===0;
      // 改回自动挑
      ttRegSlotsAuto();ttRegSetRoom('');out.backAuto=B3()===out.auto&&!_ttRegPlanA(S()).manual&&_ttRegRoom(S())===room0;
      return JSON.stringify(out);})()`));
    console.log('  拖动:' + JSON.stringify(dg));
    ok(dg.manual0 === false && dg.dragChips === 2, '注册打卡预设是自动挑；依教室号的 2 个虚线框可以拖');
    ok(dg.rejFri && dg.rejSame && dg.rejHalf && dg.stillAuto, '拖到周五、拖到另一格所在的时段、拖到另一半学期：都不改');
    ok(dg.manual1 && dg.hasT && dg.keepOther && dg.gridChips === 2 && dg.dirty, `拖到 ${dg.target}：那一格换过去、另一格不动、仍是 2 格、标成未存档`);
    ok(dg.tchKeys.length === 2 && dg.tchKeys.some(k => k.indexOf(dg.target.slice(0, 2) + '|' + dg.target.slice(2)) >= 0), '依授课老师的注册打卡格跟着换');
    ok(dg.dates !== false, '「上课日期」里版块 3 的 Capstone 跟着换时间' + (dg.dates === null ? '（这学期没设日期，略过）' : ''));
    ok(dg.barManual, '「注册用」画面写明「手动指定」并有「改回自动挑」');
    ok(dg.pinned, '拖过时间之后，两格的教室都定下来（不会因为时间变了自己跳去别间）');
    ok(dg.roomMoved && dg.roomKeepTime && dg.eachRoom && dg.chipEach && dg.issuesEach, '拖到别间教室：只有被拖的那一格换教室、另一格不动、时间不变（' + dg.chipRooms + '）');
    ok(dg.barEach, '「注册用」画面写出各格教室、教室设定表的注册打卡栏显示「各格不同」');
    ok(dg.undoRoom && dg.undoTime && dg.redo, '还原两步：先回原教室、再回自动挑的时间；重做又回到手动时间');
    ok(dg.bareKeeps && dg.savedRs && dg.savedRx && !dg.saveErr, '重新排出来的课表沿用手动的时间与教室；存档内容带着时间与各格教室（rs、rx）');
    ok(dg.reload, '从存档读回来：时间、各格教室都是手动指定的那组');
    ok(dg.unify, '上方下拉选一间：两格统一成那一间，各格设定清掉');
    ok(dg.backAuto, '「改回自动挑」后回到 ' + dg.auto + '、教室回到 ' + dg.room0);
    // 真的用拖放事件拖一次(画面上的虚线框 → 画面上的格子)
    const dnd = JSON.parse(await evaluate(`(async function(){
      const out={};_ttCache.view='room';await Promise.resolve(renderTtPanel());await new Promise(function(r){setTimeout(r,400);});
      const chip=document.querySelector('#tt-body .tt-regclk[draggable="true"]');out.chip=!!chip;if(!chip)return JSON.stringify(out);
      {const cs=getComputedStyle(chip);out.styled=cs.borderTopStyle==='dashed'&&cs.backgroundColor==='rgb(255, 255, 255)'&&/dashed/.test(chip.getAttribute('style')||'');out.bs=cs.borderTopStyle+'|'+cs.backgroundColor;}
      const before=_ttRegPlanA(_ttCache.sol).b3.map(function(x){return x[0]+x[1];}).join('+');
      const tr=chip.closest('tr'),tbl=chip.closest('table'),td0=chip.closest('td');
      const tds=[...tr.querySelectorAll('td.tt-cell')].filter(function(td){const od=td.getAttribute('ondrop')||'';return td!==td0&&!td.querySelector('.tt-chip')&&/周[一二三四]/.test(od);});
      out.cands=tds.length;const td=tds[0];if(!td)return JSON.stringify(out);out.to=(td.getAttribute('ondrop').match(/'(周.)','(am|pm)'/)||[]).slice(1).join('');
      const dt=new DataTransfer();chip.dispatchEvent(new DragEvent('dragstart',{bubbles:true,cancelable:true,dataTransfer:dt}));
      td.dispatchEvent(new DragEvent('dragover',{bubbles:true,cancelable:true,dataTransfer:dt}));td.dispatchEvent(new DragEvent('drop',{bubbles:true,cancelable:true,dataTransfer:dt}));
      document.dispatchEvent(new DragEvent('dragend',{bubbles:true}));await new Promise(function(r){setTimeout(r,500);});
      const after=_ttRegPlanA(_ttCache.sol).b3.map(function(x){return x[0]+x[1];}).join('+');out.before=before;out.after=after;out.moved=after!==before&&after.indexOf(out.to)>=0;
      out.onScreen=[...document.querySelectorAll('#tt-body .tt-regclk')].length;
      ttRegSlotsAuto();ttRegSetRoom('');return JSON.stringify(out);})()`));
    console.log('  拖放事件:' + JSON.stringify(dnd));
    ok(dnd.styled, '虚线框的样式真的套上了（白底＋虚线框；style 属性没写坏）');
    ok(dnd.chip && dnd.moved && dnd.onScreen === 2, `画面上用拖放事件把虚线框拖到 ${dnd.to}：真的换过去，画面仍是 2 格`);
  }
  // 版块教室设定(2026-12-01):版块 1→51305、版块 2→234、版块 3→上课 235／注册打卡 51405;现有课表、一键自动排、四个画面都跟着
  if (info.plan.b3 !== '周五整天') {
    const CFG = { c1: '51305', c2: '234', c3: '235', r3: '51405' };
    const bk = JSON.parse(await evaluate(`(async function(){
      const out={},CFG=${JSON.stringify(CFG)},S=function(){return _ttCache.sol;};
      _ttEnsureSol();ttRegSlotsAuto();ttRegSetRoom('');
      const want=function(p){return CFG[TT_CAPROOM_KEYS[_ttRegGrp(p)]];};
      const caps=function(){return S().placements.filter(function(p){return p.isCap;});};
      out.codes=caps().map(function(p){return p.course+':'+_ttRegGrp(p);}).join(',');
      out.before=[...new Set(caps().map(function(p){return _ttRegGrp(p)+'@'+p.room;}))].sort().join(' ');
      // 1 设定 → 现有课表立刻换教室(时间不动)
      const t0=JSON.stringify(caps().map(function(p){return [p.id,(p.cells||[]).map(function(c){return c[0]+c[1];})];}));
      ['c1','c2','c3','r3'].forEach(function(k){ttCapRoomSet(k,CFG[k]);});
      out.applied=caps().every(function(p){return p.room===want(p)&&(p.cells||[]).every(function(c){return _ttCR(p,c)===want(p);});});
      out.timeKept=JSON.stringify(caps().map(function(p){return [p.id,(p.cells||[]).map(function(c){return c[0]+c[1];})];}))===t0;
      out.after=[...new Set(caps().map(function(p){return _ttRegGrp(p)+'@'+p.room;}))].sort().join(' ');
      // 2 注册打卡:版块 3 两格都在 r3
      const cl=_ttRegClockIns(S()).filter(function(x){return x.p._regG==='b3';});out.clock=cl.map(function(x){return x.cs[0]+x.cs[1]+'@'+x.cs[2];}).join(',');out.clockOk=cl.length===2&&cl.every(function(x){return x.cs[2]===CFG.r3;});
      // 3 依教室号:每个设定的教室那一列,周五有 Capstone 整天卡(版块 1、2、3),没设的教室周五没有
      const half=(cl[0]||{p:{}}).p.half==='up'?'up':'dn';
      const d=document.createElement('div');d.innerHTML=_ttGridHtml(half,S());
      const rowOf=function(code){return [...d.querySelectorAll('tbody tr')].filter(function(r){return r.cells[0].innerText.trim().indexOf(code)===0;})[0];};
      out.rowCap={};['51305','234','235','233','236'].forEach(function(c){const r=rowOf(c);out.rowCap[c]=r?r.querySelectorAll('td.capday').length:-1;});
      out.rowOk=out.rowCap['51305']>=1&&out.rowCap['234']>=1&&out.rowCap['235']>=1&&out.rowCap['233']<=0&&out.rowCap['236']<=0;
      const rr51405=rowOf('51405');out.clk405=rr51405?rr51405.querySelectorAll('.tt-regclk').length:-1;
      // 4 依授课老师:各老师周五那一格的教室
      const D=_ttEntityData(S(),'teacher');out.tch=[];let tchOk=true;
      caps().forEach(function(p){const e=D.grp[p.tc];const x=e&&(e.raw['下|周五|am']||e.raw['上|周五|am']||[]).filter(function(y){return y.p===p;})[0];if(x&&_ttCR(x.p,x.cs)!==want(p))tchOk=false;});out.tchOk=tchOk;
      // 5 上课日期:版块 1、2 周五那两格;版块 3 是注册打卡 r3
      const dr=_ttCourseDateRows(S())||[];const capRows=dr.filter(function(r){return r.cap;});
      const byName={};S().placements.filter(function(p){return p.isCap;}).forEach(function(p){byName[(_ttCodes(p)+(p.cls?'-'+p.cls:''))]=p;});
      out.datesOk=capRows.length>0&&capRows.every(function(r){const p=byName[r.name];if(!p)return true;const w=_ttRegGrp(p)==='b3'?CFG.r3:want(p);return r.legs.every(function(l){return l.room===w;});});
      // 7 还原:最后一步(r3)还原掉、重做回来
      ttUndo();out.undoR3=!_ttCapRoomsGet(S()).r3&&_ttCapRoomsGet(S()).c3==='235';ttRedo();out.redoR3=_ttCapRoomsGet(S()).r3===CFG.r3;
      // 6 存档带 cr,读回来一样
      let body=null;const g=window.gasPost;window.gasPost=async function(x,y){body=y||x;return {success:true,version:99};};
      const cf=window.confirm;window.confirm=function(){return true;};
      try{window._ttVerCheck=async function(){return undefined;};await ttSave();}catch(e){out.saveErr=String(e.message);}
      window.gasPost=g;window.confirm=cf;
      const pl=(body&&(body.placements||(body.data&&body.data.placements)))||[];out.savedCr=JSON.stringify(pl).indexOf('"cr":{')>=0;
      const back=_ttSolutionFromSaved(_ttCache.sem,{placements:JSON.parse(JSON.stringify(pl))});
      out.reload=JSON.stringify(_ttCapRoomsGet(back))===JSON.stringify(CFG);
      // 8 旧的统一教室下拉(ttRegSetRoom)仍然管版块 3 的注册打卡教室
      ttRegSetRoom('233');out.unifyR3=_ttCapRoomsGet(S()).r3==='233';ttCapRoomSet('r3',CFG.r3);
      // 9 画面:设定表有三个版块
      const h=_ttRegHtml(S());out.table=h.indexOf('周五上课教室')>=0&&h.indexOf('版块 1')>=0&&h.indexOf('版块 3')>=0&&h.indexOf('ttCapRoomSet')>=0;
      return JSON.stringify(out);})()`));
    console.log('  版块教室设定:' + JSON.stringify(bk));
    ok(bk.applied && bk.timeKept, `设定后现有课表的 Capstone 立刻换教室（${bk.before} → ${bk.after}），时间不动`);
    ok(bk.clockOk, '版块 3 的注册打卡两格都在 ' + CFG.r3 + '（' + bk.clock + '）');
    ok(bk.rowOk && bk.clk405 === 2, '依教室号：51305、234、235 周五各有 Capstone 整天卡，233、236 周五没有；51405 有 2 个注册打卡格');
    ok(bk.tchOk, '依授课老师：各老师周五那一格的教室跟设定一样');
    ok(bk.datesOk, '「上课日期」的教室：版块 1、2 是周五上课教室，版块 3 是注册打卡教室');
    ok(bk.savedCr && bk.reload && !bk.saveErr, '存档带着教室设定（cr），读回来一样');
    ok(bk.undoR3 && bk.redoR3 && bk.unifyR3, '可还原／重做；旧的「两格统一」下拉仍管版块 3 注册打卡教室');
    ok(bk.table, '「注册用」上方有教室设定表（周五上课教室／注册打卡教室）');
    // 一键自动排:照设定排,而且一般课周五不占那几间
    const sv = JSON.parse(await evaluate(`(async function(){
      const CFG=${JSON.stringify(CFG)};const out={};
      ttAutoSolve(1);for(let i=0;i<360;i++){await new Promise(function(r){setTimeout(r,500);});if(!_ttSolving)break;}
      const sol=_ttCache.sol;if(!sol){out.noSol=true;return JSON.stringify(out);}
      const caps=sol.placements.filter(function(p){return p.isCap;});
      out.n=caps.length;out.rooms=[...new Set(caps.map(function(p){return _ttRegGrp(p)+'@'+[...new Set((p.cells||[]).map(function(c){return _ttCR(p,c);}))].join('/');}))].sort().join(' ');
      out.capOk=caps.length>0&&caps.every(function(p){const w=CFG[TT_CAPROOM_KEYS[_ttRegGrp(p)]];return !w||(p.cells||[]).every(function(c){return _ttCR(p,c)===w&&c[0]==='周五';});});
      const taken=['51305','234','235'];
      out.intrude=sol.placements.filter(function(p){return !p.isCap&&(p.cells||[]).some(function(c){return c[0]==='周五'&&taken.indexOf(String(_ttCR(p,c)))>=0;}).length?true:false;}).map(function(p){return _ttName(p);}).slice(0,5);
      out.cfgKept=JSON.stringify(_ttCapRoomsGet(sol))===JSON.stringify(CFG);
      out.unplaced=(sol.unplaced||[]).length;
      const cl=_ttRegClockIns(sol).filter(function(x){return x.p._regG==='b3';});out.clockOk=cl.length===2&&cl.every(function(x){return x.cs[2]===CFG.r3;});
      return JSON.stringify(out);})()`));
    console.log('  一键自动排:' + JSON.stringify(sv));
    ok(!sv.noSol && sv.capOk && sv.cfgKept, `一键自动排：Capstone 照设定排在周五的 51305／234／235（${sv.rooms}）`);
    ok(!sv.noSol && sv.intrude.length === 0, '一键自动排：一般课周五不占 51305、234、235' + (sv.intrude && sv.intrude.length ? '（占了：' + sv.intrude.join('、') + '）' : ''));
    ok(!sv.noSol && sv.clockOk, '一键自动排之后版块 3 的注册打卡仍在 ' + CFG.r3);
  }
  if (errors.length) { fail++; console.log('❌ JS 报错: ' + errors.slice(0, 3).join(' | ')); }
} catch (e) { if (!/no sol/.test(e.message)) { fail++; console.log('❌ 测试本身: ' + e.message); } }
finally { try { ws.close(); } catch {} chrome.kill(); server.close(); await sleep(300); await rm(profile, { recursive: true, force: true }).catch(() => {}); }
console.log(`\n(输出在 ${OUT})\n=== 注册用课表检查:${fail ? fail + ' 项失败' : '全部通过'} ===`);
process.exit(fail ? 1 : 0);
