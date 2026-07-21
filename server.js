'use strict';
/*
 * reshift-vote - jednoduché živé hlasovátko pro živou prezentaci.
 * Bez databáze, bez npm závislostí. Stav drží v paměti (jednorázovka).
 * Telefony hlasují na "/", plátno běží na "/present?key=...".
 */
const http = require('http');
const fs = require('fs');
const path = require('path');
const { QUESTIONS, OUTRO } = require('./questions.js');

const PORT = process.env.PORT || 3000;
const PRESENTER_KEY = process.env.PRESENTER_KEY || 'reshift2026';

// ---- Stav v paměti ---------------------------------------------------------
const state = { index: 0, revealed: false };
// votes[questionId] = { clientId: optionId }  (přehlasování přepíše)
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
  return { index: state.index, total, count: QUESTIONS.length, revealed: state.revealed, atEnd, counts };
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

// Otázky pro telefon - bez správné odpovědi a debriefu.
const QUESTIONS_VOTER = QUESTIONS.map(q => ({ id: q.id, phase: q.phase, type: q.type, text: q.text, options: q.options }));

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
    --purple:#9b36f7; --coral:#ff6b6b; --green:#28c840;
    --line:rgba(155,54,247,.28);
  }
  *{box-sizing:border-box;margin:0;padding:0}
  html,body{height:100%}
  body{background:radial-gradient(1200px 800px at 50% -10%, #1f0a3a 0%, #0d0218 60%);color:var(--ink);
    font-family:'Outfit',system-ui,sans-serif;-webkit-font-smoothing:antialiased;overflow-x:hidden}
  .mono{font-family:'JetBrains Mono',monospace}
  .phase{display:inline-block;font-family:'JetBrains Mono',monospace;font-size:14px;letter-spacing:.18em;
    text-transform:uppercase;padding:6px 14px;border-radius:999px;border:1px solid var(--line)}
  .phase.det{color:#c9a2ff;border-color:rgba(155,54,247,.5)}
  .phase.prob{color:#ffb0b0;border-color:rgba(255,107,107,.5)}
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
  body.prob button.opt.sel{background:var(--coral);border-color:var(--coral)}
  .done{text-align:center;padding-top:12px;color:var(--muted);font-size:16px;min-height:24px}
  .end{text-align:center}
  .end h1{font-family:'Playfair Display',serif;font-size:clamp(30px,8vw,42px);margin-bottom:12px}
  .end p{color:var(--muted);font-size:18px}
  .waiting{color:var(--muted);text-align:center;font-size:18px;padding:40px 0}
</style></head>
<body>
  <div class="wrap">
    <div id="head"><span class="phase" id="phase"></span></div>
    <div class="q" id="q"></div>
    <div class="opts" id="opts"></div>
    <div class="done" id="done"></div>
  </div>
<script>
const QS = ${JSON.stringify(QUESTIONS_VOTER)};
let cid = localStorage.getItem('rv_cid');
if(!cid){ cid = 'c'+Math.abs(Math.floor((performance.now()*1e6)%1e12))+'_'+(location.host.length); localStorage.setItem('rv_cid',cid); }
let cur = -1;
const $=id=>document.getElementById(id);

function render(st){
  document.body.classList.remove('det','prob');
  if(st.atEnd){
    $('head').style.display='none'; $('opts').innerHTML=''; $('done').textContent='';
    $('q').outerHTML = '<div class="q end"><h1>Díky!</h1><p>Sledujte plátno.</p></div>';
    cur = 'end'; return;
  }
  const q = QS[st.index];
  if(cur === st.index) return; // stejná otázka, nepřekresluj (ať drží výběr)
  cur = st.index;
  $('head').style.display='';
  const ph=$('phase'); ph.className='phase '+(q.phase==='det'?'det':'prob');
  ph.textContent = q.phase==='det' ? 'Deterministické' : 'Pravděpodobnostní';
  document.body.classList.add(q.phase==='det'?'det':'prob');
  $('q').textContent = q.text;
  const mine = localStorage.getItem('rv_vote_'+q.id);
  $('opts').innerHTML='';
  q.options.forEach(o=>{
    const b=document.createElement('button');
    b.className='opt'+(mine===o.id?' sel':'');
    b.textContent=o.label;
    b.onclick=()=>vote(q,o.id);
    $('opts').appendChild(b);
  });
  $('done').textContent = mine ? 'Zaznamenáno. Klidně přehlasuj.' : '';
}

function vote(q,oid){
  [...document.querySelectorAll('.opt')].forEach((b,i)=>b.classList.toggle('sel', q.options[i].id===oid));
  localStorage.setItem('rv_vote_'+q.id, oid);
  $('done').textContent='Zaznamenáno. Klidně přehlasuj.';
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
  .progress{display:flex;gap:8px;margin-top:14px}
  .dot{width:34px;height:5px;border-radius:3px;background:rgba(255,255,255,.14)}
  .dot.on{background:var(--purple)} .dot.oncoral{background:var(--coral)}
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
  body.prob .fill{background:var(--coral)}
  .fill.correct{background:var(--green)!important}
  .val{position:absolute;right:16px;top:50%;transform:translateY(-50%);font-family:'JetBrains Mono',monospace;
    font-size:24px;font-weight:600;color:#fff;text-shadow:0 1px 4px rgba(0,0,0,.5)}
  .debrief{margin-top:18px;padding:22px 26px;border-left:4px solid var(--purple);background:rgba(155,54,247,.08);
    border-radius:0 14px 14px 0;font-size:26px;line-height:1.35;max-width:1100px;display:none}
  body.prob .debrief{border-left-color:var(--coral);background:rgba(255,107,107,.08)}
  .debrief.show{display:block}
  .controls{display:flex;gap:12px;align-items:center;margin-top:20px;flex-wrap:wrap}
  .controls button{appearance:none;border:1px solid var(--line);background:rgba(255,255,255,.04);color:var(--ink);
    font-family:'JetBrains Mono',monospace;font-size:14px;padding:11px 16px;border-radius:10px;cursor:pointer}
  .controls button:hover{border-color:var(--purple)}
  .controls .hint{color:var(--muted);font-size:13px;margin-left:auto}
  /* outro */
  .outro{display:none;flex-direction:column;justify-content:center;flex:1}
  .outro.show{display:flex}
  .outro h1{font-family:'Playfair Display',serif;font-size:clamp(38px,5.5vw,68px);margin-bottom:32px;max-width:16ch}
  .outro li{font-size:26px;line-height:1.4;margin:14px 0;padding-left:26px;position:relative;max-width:1200px;color:#e7dcff}
  .outro li:before{content:'→';position:absolute;left:0;color:var(--purple)}
  .outro li:last-child{color:#fff;font-weight:700;font-size:30px}
  .keybad{color:#ff8a8a;text-align:center;padding-top:30vh;font-family:'JetBrains Mono',monospace}
</style></head>
<body>
<div class="stage">
  <div class="top">
    <div>
      <span class="phase" id="phase"></span>
      <div class="progress" id="progress"></div>
    </div>
    <div class="qr" id="qrbox"><div id="qr"></div><div class="url" id="qrurl"></div></div>
  </div>

  <div id="main">
    <div class="q" id="q"></div>
    <div class="total" id="total"></div>
    <div class="bars" id="bars"></div>
    <div class="debrief" id="debrief"></div>
  </div>

  <div class="outro" id="outro"></div>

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
const OUTRO = ${JSON.stringify(OUTRO)};
const $=id=>document.getElementById(id);

if(!OK){ $('keybad').style.display='block'; document.querySelector('.stage').style.display='none'; }

// QR na URL pro telefony (kořen appky)
(function(){
  const url = location.origin + '/';
  $('qrurl').textContent = url.replace(/^https?:\\/\\//,'');
  try{ new QRCode($('qr'),{text:url,width:150,height:150,colorDark:'#0d0218',colorLight:'#ffffff',correctLevel:QRCode.CorrectLevel.M}); }
  catch(e){ $('qr').textContent='QR'; }
})();

let last = -2, lastRevealed = null;

function render(st){
  // progress dots
  const prog=$('progress'); prog.innerHTML='';
  for(let i=0;i<st.count;i++){ const d=document.createElement('div');
    const q=QS[i]; d.className='dot'+(i<=st.index && !st.atEnd ? (q.phase==='prob'?' oncoral':' on') : (st.atEnd?' on':''));
    if(i>st.index) d.className='dot'; prog.appendChild(d); }

  if(st.atEnd){
    document.body.classList.remove('det','prob');
    $('main').style.display='none'; $('phase').style.display='none';
    const o=$('outro'); o.className='outro show';
    o.innerHTML='<h1>'+OUTRO.title+'</h1><ul style="list-style:none">'+OUTRO.lines.map(l=>'<li>'+l+'</li>').join('')+'</ul>';
    last=-2; return;
  }
  $('main').style.display=''; $('phase').style.display=''; $('outro').className='outro';

  const q=QS[st.index];
  document.body.classList.remove('det','prob'); document.body.classList.add(q.phase==='det'?'det':'prob');
  const ph=$('phase'); ph.className='phase '+(q.phase==='det'?'det':'prob');
  ph.textContent = q.phase==='det'?'Deterministické · jedna pravda':'Pravděpodobnostní · záleží na kontextu';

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

  // hodnoty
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

  const db=$('debrief');
  db.textContent=q.debrief||'';
  db.className='debrief'+(st.revealed?' show':'');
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
