'use strict';
/*
 * reshift-vote - jednoduché živé hlasovátko pro živou prezentaci.
 * Bez databáze, bez npm závislostí. Stav drží v paměti (jednorázovka).
 * Telefony hlasují na "/", plátno běží na "/present?key=...".
 */
const http = require('http');
const fs = require('fs');
const path = require('path');
const { QUESTIONS } = require('./questions.js');

const PORT = process.env.PORT || 3000;
const PRESENTER_KEY = process.env.PRESENTER_KEY || 'reshift2026';
// Kam vede tlačítko "Zpět do prezentace" na výsledkové obrazovce
const DECK_URL = process.env.DECK_URL || 'https://ai-transformace.reshift.cz/';

// ---- Stav v paměti ---------------------------------------------------------
const state = { index: 0, revealed: false };
// votes[questionId] = { clientId: optionId }
const votes = {};
QUESTIONS.forEach(q => { votes[q.id] = {}; });

// SSE klienti
let sseClients = [];

function tally(qid) {
  const counts = {};
  const map = votes[qid] || {};
  for (const cid in map) {
    const oid = map[cid];
    counts[oid] = (counts[oid] || 0) + 1;
  }
  return counts;
}

function publicState() {
  const atEnd = state.index >= QUESTIONS.length;
  const q = atEnd ? null : QUESTIONS[state.index];
  const counts = q ? tally(q.id) : {};
  let total = 0;
  for (const k in counts) total += counts[k];
  const s = { index: state.index, total, count: QUESTIONS.length, revealed: state.revealed, atEnd, counts };
  if (atEnd) {
    // přehled všech 6 hlasování pro výslednou obrazovku
    s.all = QUESTIONS.map(qq => {
      const c = tally(qq.id);
      let t = 0; for (const k in c) t += c[k];
      return { id: qq.id, counts: c, total: t };
    });
  }
  return s;
}

function broadcast() {
  const payload = 'data: ' + JSON.stringify(publicState()) + '\n\n';
  sseClients.forEach(res => { try { res.write(payload); } catch (e) {} });
}

// ---- HTTP helpers ----------------------------------------------------------
function send(res, code, type, body) {
  res.writeHead(code, { 'Content-Type': type, 'Cache-Control': 'no-store' });
  res.end(body);
}
function readBody(req, cb) {
  let data = '';
  req.on('data', c => { data += c; if (data.length > 1e5) req.destroy(); });
  req.on('end', () => { try { cb(JSON.parse(data || '{}')); } catch (e) { cb(null); } });
}

// Otázky pro telefon - jen to nutné.
const QUESTIONS_VOTER = QUESTIONS.map(q => ({ id: q.id, text: q.text, options: q.options }));

// ---- Server ----------------------------------------------------------------
const server = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://x');
  const p = u.pathname;

  if (p === '/healthz') return send(res, 200, 'text/plain', 'ok');

  if (p === '/' && req.method === 'GET') return send(res, 200, 'text/html; charset=utf-8', voterPage());
  if (p === '/present' && req.method === 'GET') return send(res, 200, 'text/html; charset=utf-8', presenterPage(u.searchParams.get('key') || ''));

  if (p === '/snapshot' && req.method === 'GET')
    return send(res, 200, 'application/json', JSON.stringify(publicState()));

  if (p === '/stream' && req.method === 'GET') {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      'Connection': 'keep-alive'
    });
    res.write('retry: 2000\n\n');
    res.write('data: ' + JSON.stringify(publicState()) + '\n\n');
    sseClients.push(res);
    req.on('close', () => { sseClients = sseClients.filter(c => c !== res); });
    return;
  }

  if (p === '/vote' && req.method === 'POST') {
    return readBody(req, body => {
      if (!body || !body.clientId || !body.qid || !body.oid) return send(res, 400, 'application/json', '{"ok":false}');
      const q = QUESTIONS.find(x => x.id === body.qid);
      if (!q || !q.options.some(o => o.id === body.oid)) return send(res, 400, 'application/json', '{"ok":false}');
      // hlasovat lze jen pro aktuálně zobrazenou otázku
      if (QUESTIONS[state.index] && QUESTIONS[state.index].id !== body.qid) return send(res, 409, 'application/json', '{"ok":false,"reason":"stale"}');
      // jeden hlas na klienta a otázku - pokud už hlasoval, neměň
      if (Object.prototype.hasOwnProperty.call(votes[q.id], body.clientId)) return send(res, 200, 'application/json', '{"ok":true,"already":true}');
      votes[q.id][body.clientId] = body.oid;
      broadcast();
      return send(res, 200, 'application/json', '{"ok":true}');
    });
  }

  if (p === '/control' && req.method === 'POST') {
    return readBody(req, body => {
      if (!body || body.key !== PRESENTER_KEY) return send(res, 403, 'application/json', '{"ok":false}');
      switch (body.action) {
        case 'next': if (state.index < QUESTIONS.length) { state.index++; state.revealed = false; } break;
        case 'prev': if (state.index > 0) { state.index--; state.revealed = false; } break;
        case 'reveal': state.revealed = !state.revealed; break;
        case 'goto': if (typeof body.index === 'number' && body.index >= 0 && body.index <= QUESTIONS.length) { state.index = body.index; state.revealed = false; } break;
        case 'resetOne': { const q = QUESTIONS[state.index]; if (q) votes[q.id] = {}; break; }
        case 'resetAll': QUESTIONS.forEach(q => { votes[q.id] = {}; }); state.index = 0; state.revealed = false; break;
      }
      broadcast();
      return send(res, 200, 'application/json', '{"ok":true}');
    });
  }

  // statické soubory z /public (qrcode.min.js)
  if (req.method === 'GET' && p.startsWith('/public/')) {
    const file = path.join(__dirname, 'public', path.basename(p));
    return fs.readFile(file, (err, buf) => {
      if (err) return send(res, 404, 'text/plain', 'not found');
      const ext = path.extname(file);
      const type = ext === '.js' ? 'application/javascript' : 'application/octet-stream';
      send(res, 200, type, buf);
    });
  }

  send(res, 404, 'text/plain', 'not found');
});

// heartbeat, ať proxy nezavře SSE spojení
setInterval(() => {
  sseClients.forEach(res => { try { res.write(': ping\n\n'); } catch (e) {} });
}, 20000);

server.listen(PORT, '0.0.0.0', () => {
  console.log('reshift-vote běží na portu ' + PORT + '  (presenter key: ' + PRESENTER_KEY + ')');
});

// ============================================================================
//  FRONTEND
// ============================================================================
const HEAD = `
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Outfit:wght@400;500;600;700;800&family=Playfair+Display:wght@700&family=JetBrains+Mono:wght@600&display=swap" rel="stylesheet">
<style>
  :root{
    --bg:#0d0218; --bg2:#1f0a3a; --ink:#f8faff; --muted:#b79fe0;
    --purple:#9b36f7; --green:#28c840;
    --line:rgba(155,54,247,.28);
  }
  *{box-sizing:border-box;margin:0;padding:0}
  html,body{height:100%}
  body{background:radial-gradient(1200px 800px at 50% -10%, #1f0a3a 0%, #0d0218 60%);color:var(--ink);
    font-family:'Outfit',system-ui,sans-serif;-webkit-font-smoothing:antialiased;overflow-x:hidden}
  .mono{font-family:'JetBrains Mono',monospace}
</style>`;

// -------- Telefon -----------------------------------------------------------
function voterPage() {
  return `<!doctype html><html lang="cs"><head><title>Hlasování</title>${HEAD}
<style>
  .wrap{min-height:100dvh;display:flex;flex-direction:column;justify-content:center;padding:24px;max-width:560px;margin:0 auto}
  .q{font-family:'Playfair Display',Georgia,serif;font-size:clamp(30px,9vw,46px);line-height:1.1;margin:18px 0 26px}
  .opts{display:grid;gap:14px}
  button.opt{appearance:none;border:1.5px solid var(--line);background:rgba(255,255,255,.03);color:var(--ink);
    font-family:inherit;font-size:22px;font-weight:600;padding:22px 20px;border-radius:16px;text-align:left;
    cursor:pointer;transition:transform .08s, border-color .15s, background .15s}
  button.opt:active{transform:scale(.98)}
  button.opt.sel{background:var(--purple);border-color:var(--purple);color:#fff}
  button.opt:disabled{cursor:default;opacity:.55}
  button.opt.sel:disabled{opacity:1}
  .done{text-align:center;padding-top:14px;color:var(--muted);font-size:16px;min-height:24px}
  .end{text-align:center}
  .end h1{font-family:'Playfair Display',serif;font-size:clamp(30px,8vw,42px);margin-bottom:12px}
  .end p{color:var(--muted);font-size:18px}
</style></head>
<body>
  <div class="wrap">
    <div class="q" id="q"></div>
    <div class="opts" id="opts"></div>
    <div class="done" id="done"></div>
  </div>
<script>
const QS = ${JSON.stringify(QUESTIONS_VOTER)};
let cid = localStorage.getItem('rv_cid');
if(!cid){ cid = 'c'+Math.abs(Math.floor((performance.now()*1e6)%1e12))+'_'+(location.host.length); localStorage.setItem('rv_cid',cid); }
let cur = -1;
const voted = {};   // voted[qid] = true (jen v paměti této relace)
const $=id=>document.getElementById(id);

function render(st){
  if(st.atEnd){
    if(cur==='end') return;
    $('opts').innerHTML=''; $('done').textContent='';
    $('q').innerHTML='<span class="end"><h1>Díky!</h1><p>Sledujte plátno.</p></span>';
    cur='end'; return;
  }
  const q = QS[st.index];
  if(cur === st.index) return;   // stejná otázka - nepřekresluj (drží zámek/výběr)
  cur = st.index;

  const locked = !!voted[q.id];
  $('q').textContent = q.text;
  $('opts').innerHTML='';
  q.options.forEach(o=>{
    const b=document.createElement('button');
    b.className='opt';            // VŽDY bez označení na začátku
    b.textContent=o.label;
    b.disabled = locked;
    b.onclick=()=>vote(q,o.id,b);
    $('opts').appendChild(b);
  });
  $('done').textContent = locked ? 'Zaznamenáno.' : '';
}

function vote(q,oid,btn){
  if(voted[q.id]) return;         // jen jeden hlas
  voted[q.id]=true;
  [...document.querySelectorAll('.opt')].forEach(b=>{ b.disabled=true; b.classList.remove('sel'); });
  btn.classList.add('sel');
  $('done').textContent='Zaznamenáno.';
  fetch('/vote',{method:'POST',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({clientId:cid,qid:q.id,oid})}).catch(()=>{});
}

const es=new EventSource('/stream');
es.onmessage=e=>{ try{render(JSON.parse(e.data))}catch(_){} };
</script>
</body></html>`;
}

// -------- Plátno ------------------------------------------------------------
function presenterPage(key) {
  return `<!doctype html><html lang="cs"><head><title>Hlasování - plátno</title>${HEAD}
<script src="/public/qrcode.min.js"></script>
<style>
  .stage{min-height:100dvh;display:flex;flex-direction:column;padding:40px 56px 24px}
  .top{display:flex;justify-content:space-between;align-items:flex-start;gap:24px}
  .progress{display:flex;gap:8px}
  .dot{width:34px;height:5px;border-radius:3px;background:rgba(255,255,255,.14)}
  .dot.on{background:var(--purple)}
  .qr{background:#fff;padding:10px;border-radius:12px;text-align:center;min-width:150px}
  .qr canvas,.qr img{display:block}
  .qr .url{color:#0d0218;font-family:'JetBrains Mono',monospace;font-size:13px;font-weight:600;margin-top:6px}
  .q{font-family:'Playfair Display',Georgia,serif;font-size:clamp(40px,6.5vw,86px);line-height:1.05;margin:26px 0 8px}
  .total{color:var(--muted);font-family:'JetBrains Mono',monospace;font-size:20px;margin-bottom:18px}
  .bars{display:grid;gap:16px;flex:1;align-content:start}
  .bar{display:grid;grid-template-columns:220px 1fr;align-items:center;gap:20px}
  .bar .lab{font-size:30px;font-weight:700;text-align:right}
  .track{position:relative;height:56px;border-radius:12px;background:rgba(255,255,255,.05);overflow:hidden}
  .fill{position:absolute;inset:0 auto 0 0;width:0;border-radius:12px;transition:width .6s cubic-bezier(.2,.8,.2,1);
    background:var(--purple)}
  .fill.correct{background:var(--green)!important}
  .val{position:absolute;right:16px;top:50%;transform:translateY(-50%);font-family:'JetBrains Mono',monospace;
    font-size:24px;font-weight:600;color:#fff;text-shadow:0 1px 4px rgba(0,0,0,.5)}
  .controls{display:flex;gap:12px;align-items:center;margin-top:20px;flex-wrap:wrap}
  .controls button{appearance:none;border:1px solid var(--line);background:rgba(255,255,255,.04);color:var(--ink);
    font-family:'JetBrains Mono',monospace;font-size:14px;padding:11px 16px;border-radius:10px;cursor:pointer}
  .controls button:hover{border-color:var(--purple)}
  .controls .hint{color:var(--muted);font-size:13px;margin-left:auto}
  /* výsledková obrazovka */
  .results{display:none;flex:1;flex-direction:column}
  .results.show{display:flex}
  .res-title{font-family:'Playfair Display',serif;font-size:clamp(28px,3.4vw,46px);margin-bottom:18px}
  .res-grid{display:grid;grid-template-columns:1fr 1fr;grid-auto-rows:1fr;gap:20px 30px;flex:1}
  .res-card{display:flex;flex-direction:column;background:rgba(255,255,255,.025);
    border:1px solid rgba(155,54,247,.18);border-radius:16px;padding:16px 24px}
  .res-q{font-family:'Playfair Display',serif;font-size:clamp(19px,2vw,28px);font-weight:700;
    margin-bottom:10px;line-height:1.1}
  .res-bars{display:flex;flex-direction:column;justify-content:space-around;flex:1;gap:7px}
  .res-row{display:grid;grid-template-columns:120px 1fr 96px;align-items:center;gap:14px}
  .res-lab{font-size:18px;font-weight:600;text-align:right;color:#d9ccf5}
  .res-track{position:relative;height:24px;border-radius:7px;background:rgba(255,255,255,.06);overflow:hidden}
  .res-fill{position:absolute;inset:0 auto 0 0;border-radius:7px;background:var(--purple)}
  .res-val{font-family:'JetBrains Mono',monospace;font-size:16px;color:#fff}
  .back-wrap{display:flex;justify-content:center;margin-top:16px}
  .back-btn{display:inline-flex;align-items:center;gap:.5em;padding:.8em 1.7em;border-radius:999px;
    background:var(--purple);color:#fff;font-family:'JetBrains Mono',monospace;font-weight:600;font-size:17px;
    text-decoration:none;letter-spacing:.03em}
  .keybad{color:#c9a2ff;text-align:center;padding-top:30vh;font-family:'JetBrains Mono',monospace}
</style></head>
<body>
<div class="stage">
  <div class="top">
    <div class="progress" id="progress"></div>
    <div class="qr" id="qrbox"><div id="qr"></div><div class="url" id="qrurl"></div></div>
  </div>

  <div id="main">
    <div class="q" id="q"></div>
    <div class="total" id="total"></div>
    <div class="bars" id="bars"></div>
  </div>

  <div class="results" id="results">
    <div class="res-title">Výsledky</div>
    <div class="res-grid" id="resGrid"></div>
    <div class="back-wrap">
      <a class="back-btn" href="${DECK_URL}" onclick="window.close()">← Zpět do prezentace</a>
    </div>
  </div>

  <div class="controls" id="controls">
    <button data-a="prev">← Zpět</button>
    <button data-a="reveal">Odhalit / skrýt (mezerník)</button>
    <button data-a="next">Další →</button>
    <button data-a="resetOne">Reset otázky</button>
    <button data-a="resetAll">Reset vše</button>
    <span class="hint">← → posun · mezerník odhalí · šipky fungují i z klikátka</span>
  </div>
</div>

<div class="keybad" id="keybad" style="display:none">
  Chybí nebo je špatný klíč.<br>Otevři <b>/present?key=TVUJ_KLIC</b>
</div>

<script>
const KEY = ${JSON.stringify(key)};
const OK  = ${JSON.stringify(key === PRESENTER_KEY)};
const QS  = ${JSON.stringify(QUESTIONS)};
const $=id=>document.getElementById(id);

if(!OK){ $('keybad').style.display='block'; document.querySelector('.stage').style.display='none'; }

// QR na URL pro telefony (kořen appky)
(function(){
  const url = location.origin + '/';
  $('qrurl').textContent = url.replace(/^https?:\\/\\//,'');
  try{ new QRCode($('qr'),{text:url,width:150,height:150,colorDark:'#0d0218',colorLight:'#ffffff',correctLevel:QRCode.CorrectLevel.M}); }
  catch(e){ $('qr').textContent='QR'; }
})();

let last = -2;

function render(st){
  // tečky postupu - vše fialově
  const prog=$('progress'); prog.innerHTML='';
  for(let i=0;i<st.count;i++){ const d=document.createElement('div');
    d.className='dot'+((!st.atEnd && i<=st.index) || st.atEnd ? ' on':''); prog.appendChild(d); }

  if(st.atEnd){
    $('main').style.display='none';
    $('qrbox').style.display='none';           // na výsledcích žádné QR
    $('results').className='results show';
    renderResults(st);
    last=-2; return;
  }
  $('main').style.display=''; $('qrbox').style.display=''; $('results').className='results';

  const q=QS[st.index];
  if(st.index!==last){
    last=st.index;
    $('q').textContent=q.text;
    $('bars').innerHTML='';
    q.options.forEach(o=>{
      const row=document.createElement('div'); row.className='bar'; row.dataset.oid=o.id;
      row.innerHTML='<div class="lab">'+o.label+'</div><div class="track"><div class="fill" data-oid="'+o.id+'"></div><div class="val">0</div></div>';
      $('bars').appendChild(row);
    });
  }

  const total=st.total||0;
  q.options.forEach(o=>{
    const c=st.counts[o.id]||0;
    const pct= total? Math.round(c/total*100):0;
    const row=[...$('bars').children].find(r=>r.dataset.oid===o.id);
    if(!row) return;
    const fill=row.querySelector('.fill'); const val=row.querySelector('.val');
    fill.style.width=(c>0? Math.max(pct,2):0)+'%';
    fill.classList.toggle('correct', st.revealed && q.type==='quiz' && q.correct===o.id);
    val.textContent = c + (total? '  ·  '+pct+'%':'');
  });
  $('total').textContent = 'Hlasů: '+total;
}

function renderResults(st){
  const all = st.all || [];
  $('resGrid').innerHTML = QS.map((q)=>{
    const r = all.find(a=>a.id===q.id) || {counts:{},total:0};
    const rows = q.options.map(o=>{
      const c = r.counts[o.id]||0;
      const pct = r.total? Math.round(c/r.total*100):0;
      return '<div class="res-row"><div class="res-lab">'+o.label+'</div>'
           + '<div class="res-track"><div class="res-fill" style="width:'+(c>0?Math.max(pct,2):0)+'%"></div></div>'
           + '<div class="res-val">'+c+' · '+pct+'%</div></div>';
    }).join('');
    return '<div class="res-card"><div class="res-q">'+q.text+'</div><div class="res-bars">'+rows+'</div></div>';
  }).join('');
}

// ovládání
function ctl(action){
  fetch('/control',{method:'POST',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({key:KEY,action})}).catch(()=>{});
}
document.querySelectorAll('.controls button').forEach(b=>b.onclick=()=>ctl(b.dataset.a));
document.addEventListener('keydown',e=>{
  if(e.key==='ArrowRight'||e.key==='PageDown') ctl('next');
  else if(e.key==='ArrowLeft'||e.key==='PageUp') ctl('prev');
  else if(e.key===' '){ e.preventDefault(); ctl('reveal'); }
  else if(e.key.toLowerCase()==='r') ctl('resetOne');
});

if(OK){
  const es=new EventSource('/stream');
  es.onmessage=e=>{ try{render(JSON.parse(e.data))}catch(_){} };
}
</script>
</body></html>`;
}
