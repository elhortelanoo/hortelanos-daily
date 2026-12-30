// Experimento (no se queda): determinismo de guardar/cargar y reproducir pulsaciones.
import puppeteer from 'puppeteer-core';
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
const [game='dailyred', dayArg='1', lang='es', turnsArg='2', PORT='8990'] = process.argv.slice(2);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const symbols = JSON.parse(readFileSync(`games/${game}/archive/symbols${lang==='en'?'-en':''}.json`));
const server = spawn(process.execPath, ['scripts/serve.mjs', PORT], { stdio: 'ignore' });
await wait(500);
const RATIO=process.env.RATIO||'5';
const browser = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: 'new', protocolTimeout: 120000,
  args: ['--no-sandbox','--mute-audio','--autoplay-policy=no-user-gesture-required','--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE localhost'] });
const NOW = Date.UTC(2026,10,2,12) + Number(dayArg)*864e5;
async function open() {
  const ctx = await browser.createBrowserContext(); const page = await ctx.newPage();
  page.on('pageerror', e => console.log('ERR', e.message));
  await page.setBypassServiceWorker(true); await page.setRequestInterception(true);
  page.on('request', r => { const u = new URL(r.url());
    if (u.protocol.startsWith('http') && u.hostname !== 'localhost') r.abort();
    else if (u.pathname === '/runner/game-speed.js') r.respond({contentType:'text/javascript', body: readFileSync('runner/game-speed.js','utf8').replace("'2.000000'", `'${RATIO}.000000'`)});
    else r.continue(); });
  await page.evaluateOnNewDocument((now, lang) => { const R = Date, s = now - R.now();
    window.Date = class extends R { constructor(...a){ if(a.length) super(...a); else super(R.now()+s);} static now(){return R.now()+s;} };
    localStorage.setItem('hortelano:speed','x2'); localStorage.setItem('hortelano:ranking-ask','never'); localStorage.setItem('hortelano:order-tip','never'); localStorage.setItem('hortelano:lang', lang); }, NOW, lang);
  await page.goto(`http://localhost:${PORT}/runner/?game=${game}&lang=${lang}`, { waitUntil: 'load' });
  await page.waitForFunction(() => window.hortelano && !document.querySelector('#play').hidden, { timeout: 40000 });
  await page.evaluate(() => document.querySelector('#play').click());
  await page.waitForFunction(() => document.querySelector('.app').dataset.state === 'playing', { timeout: 40000 });
  await wait(1200);
  for (let i=0;i<12;i++) { await page.evaluate(install, symbols).catch(()=>{}); if (await page.evaluate(()=>window.X?.hooked>0)) break; await wait(500); }
  return page;
}
async function install(symbols) {
  const emu = window.hortelano.emulator; const M = emu.getEmscriptenModule(); const { unwrapSaveState } = await import('/runner/archive-party.js');
  const raw = emu.saveState.bind(emu); let chain = Promise.resolve(); emu.saveState = () => { const n = chain.then(raw); chain = n.catch(()=>{}); return n; };
  const magic = new TextEncoder().encode('DAILYMAX-STATUS1'), magic2 = new TextEncoder().encode('DAILYRED-STATUS1');
  const find = (h, from=0, to=h.length) => { const out=[]; for (const m of [magic,magic2]) for (let i=h.indexOf(m[0],from); i!==-1&&i<to; i=h.indexOf(m[0],i+1)) { let ok=true; for (let j=1;j<16;j++) if (h[i+j]!==m[j]) {ok=false;break;} if (ok) out.push(i);} return out; };
  const st = new Uint8Array(await (await emu.saveState()).state.arrayBuffer()); const mem = unwrapSaveState(st);
  const ew = mem.read(0x02000000, 0x40000); const at = find(ew); const h = M.HEAPU8; const cands = find(h);
  const X = window.X = { size: st.length, at, cands, trace: [], log: [], replay: null, frames: 0 };
  const u32 = (o) => { const h=M.HEAPU8; return (h[o]|h[o+1]<<8|h[o+2]<<16|h[o+3]<<24)>>>0; };
  const bases = []; for (const c of cands) for (const a of at) bases.push(c-a);
  const VC = 0x030067d0+0x24-0x03000000+0x40000;
  const a0 = bases.map(b => u32(b+VC)); await new Promise(r=>setTimeout(r,150)); const a1 = bases.map(b => u32(b+VC));
  X.bases = bases.map((b,i)=>[b,a0[i],a1[i]]);
  const base = bases.find((b,i)=> a1[i]>a0[i] && a1[i]-a0[i]<200); X.base = base; if (base===undefined) return;
  const E = (a) => base + (a>=0x03000000 ? a-0x03000000+0x40000 : a-0x02000000);
  X.r32 = (a) => u32(E(a)); X.r8 = (a) => M.HEAPU8[E(a)]; X.r16=(a)=>X.r8(a)|X.r8(a+1)<<8;
  X.count = () => u32(E(0x030067d0+0x24)); X.keys = () => X.r16(0x030067d0+0x28);
  X.fn = () => X.r32(0x0300251c); X.inBattle = () => (X.r8(0x030067d0+0x439)>>1)&1;
  X.sig = () => { let s = [X.r32(0x03006c74),X.r32(0x03006c78)]; for (let b=0;b<4;b++) s.push(X.r16(0x020004f4+b*140+42)); return s.join(','); };
  const names = ['a','b','select','start','right','left','up','down','r','l'];
  let held = 0; X.set = (k) => { for (let i=0;i<10;i++) if ((k^held)>>i&1) { try { (k>>i&1) ? emu.pressDown(names[i]) : emu.pressUp(names[i]); } catch {} } held = k; };
  let lastKeys = 0; let last = performance.now(); X.gaps=[];
  X.hook = () => { const now=performance.now(); X.frames++; if (X.timing) X.gaps.push(now-last); last=now; const c = X.count(), k = X.keys();
    if (X.rec) { if (k!==lastKeys) { X.log.push([c,k]); lastKeys = k; } X.trace.push([c, X.sig(), X.fn(), X.r8(0x02000134+4)]); }
    if (X.replay) { const next = X.replay.map.get(c+1); if (next!==undefined) X.set(next); }
    X.onframe?.(c); };
  M.postMainLoop = X.hook; const bm = M.Browser?.mainLoop; X.hasBrowser = !!bm; await new Promise(r=>setTimeout(r,300)); X.hooked = X.frames;
}
const T0 = Date.now(); const say = (...a) => console.log(game, lang, ((Date.now()-T0)/1000).toFixed(1), ...a);
try {
  const p = await open();
  say(await p.evaluate(() => ({ size: X.size, at: X.at, n: X.cands.length, bases: X.bases, base: X.base, hooked: X.hooked, hasBrowser: X.hasBrowser })));
  // hasta el combate
  let i=0; const lim=Date.now()+60000; const mainFns = new Map();
  while (Date.now()<lim) { const s = await p.evaluate((b)=>{ window.hortelano.emulator.press(b,1,30); return [X.inBattle(), X.fn(), X.r8(0x02000138), X.r8(0x020000d0)]; }, i++%4<2?'up':'a'); if (s[0] && s[3]) { say('combate', s.map(x=>x.toString(16))); break; } await wait(60); }
  // robot dentro de la página: machaca y espera a que se confirmen las acciones
  const out = await p.evaluate(async (want) => {
    const S = { fns: {} }; const emu = window.hortelano.emulator; const sleep = (ms)=>new Promise(r=>setTimeout(r,ms));
    let menuFn = null; let confirmed = 0; let saved=null; let prev=null; let trig=null; const t0=performance.now();
    X.onframe = () => { const f = X.fn(); S.fns[f.toString(16)] = (S.fns[f.toString(16)]||0)+1; const c4 = X.r8(0x02000138), n = X.r8(0x020000d0); const SEL=[0x080859ad,0x08085a05,0x08085b21,0x08085b79,0x08085a41]; if (f!==prev && SEL.includes(f-0x186c)) { confirmed++; S.confFn = f.toString(16); if (confirmed===want && !saved) { X.rec=true; X.timing=true; X.trace=[]; X.log=[]; X.gaps=[]; const t=performance.now(); saved=emu.saveState().then(async r=>({ms:performance.now()-t, buf:new Uint8Array(await r.state.arrayBuffer())})); S.savedAt=X.count(); } else if (confirmed===want+1) { X.stop=true; } } if (X.rec && X.trace.length>1800) X.stop=true; if (f!==prev) { (S.seq ??= []).push([X.count(), f.toString(16), [0,1,2,3].map(b=>X.r8(0x02000134+b)).join(''), [0,1,2,3].map(b=>X.r8(0x020002ac+b)).join(','), X.r8(0x0300252c+21), X.r8(0x030067d0+0x439)]); } prev=f; };
    const seq = ['a','a','a','a','a','right','a','a','a','down','a','b']; let j=0;
    while (!X.stop && performance.now()-t0<75000) { emu.press(seq[Math.random()*seq.length|0],1,20+Math.random()*60); await sleep(50+Math.random()*80); }
    X.rec=false; X.timing=false; if(!saved) return {...S, fail:true};
    const { ms, buf } = await saved; X.state = buf; let b=''; for (let k=0;k<buf.length;k+=32768) b+=String.fromCharCode(...buf.subarray(k,k+32768));
    const gz = new Uint8Array(await new Response(new Blob([buf]).stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer()).length;
    const g=[...X.gaps].slice(0,400).sort((a,b)=>b-a);
    return { ...S, ms: Math.round(ms), size: buf.length, gz, gapsTop: g.slice(0,5).map(x=>+x.toFixed(1)), log: X.log, trace: X.trace, b64: btoa(b) };
  }, Number(turnsArg));
  if (process.env.SEQ) { for (const q of out.seq) console.log(JSON.stringify(q)); } say('fns', out.fns, 'conf', out.confFn, 'ms', out.ms, 'size', out.size, 'gz', out.gz, 'gaps', out.gapsTop, 'log', out.log?.length, 'trace', out.trace?.length);
  if (!out.fail) {
    const full = new Map(out.trace.map(t=>[t[0],t[1]]));
    const run = async (mode) => { const q = await open(); const r = await q.evaluate(async ({b64, log, mode, last}) => {
        const emu = window.hortelano.emulator; const bin = Uint8Array.from(atob(b64), c=>c.charCodeAt(0));
        const c0 = X.count(); X.set(0);
        let seen = null; const map = new Map(log.map(([c,k])=>[c,k])); X.trace=[]; X.rec=false;
        X.replay = mode==='replay' ? { map } : null; let started=false; let pc=c0;
        X.onframe = (c) => { if (!started && Math.abs(c-pc)>30) { started=true; X.first=c; } pc=c; if (started && c<=last) X.trace.push([c, X.sig()]); if (started && c>=last) X.stop=true; };
        const t=performance.now(); await emu.loadState(new Blob([bin])); 
        const t0=performance.now(); while(!X.stop && performance.now()-t0<60000) { if (mode==='mash') emu.press(Math.random()<.5?'a':'b',1,30); await new Promise(r=>setTimeout(r,mode==='mash'?90:50)); }
        return { hpDistinto: 0, first: X.first, load: Math.round(t0-t), trace: X.trace };
      }, { b64: out.b64, log: out.log, mode, last: out.trace.at(-1)[0] });
      let same=0, diff=null; for (const [c,s] of r.trace) { if (!full.has(c)) continue; if (full.get(c)===s) same++; else if (!diff) diff=[c,s,full.get(c)]; }
      say(mode, 'primer', r.first, 'guardado', out.savedAt, 'iguales', same, 'de', r.trace.length, 'primera diferencia', diff, 'final', r.trace.at(-1), 'orig', out.trace.at(-1).slice(0,2)); await q.close(); };
    await Promise.all(['replay','mash'].map(run));
  }
} catch (e) { console.log(e); } finally { await browser.close(); server.kill(); }
