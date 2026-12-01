// Notícias (aba #/noticias) — carregado sob demanda pelo index.html (openNews), não no boot.
// Script clássico de propósito: enxerga os globais do index ($, STOCKS, PORTFOLIO, FII_CART, FII_WATCH,
// fiiToast). Tudo aqui tem prefixo news/NEWS e ids próprios no DOM p/ não colidir com o resto.
// Dados: GET /api/news (feed), PATCH /api/news/{id} (lida/salva). O conteúdo chega pelo coletor
// local do WhatsApp (collector/whatsapp_news.py → POST /api/news-ingest).
(function(){
const CSS=`
.news-wrap{max-width:780px;}
.news-tools{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin:0 0 18px;}
.news-tools .chip .n{opacity:.7;margin-left:4px;font-family:'IBM Plex Mono',monospace;font-size:11px;}
.news-search{flex:1 1 180px;min-width:0;font:inherit;font-size:14px;padding:8px 12px;border-radius:10px;border:1px solid var(--border);background:var(--surface);color:var(--text);}
.news-search:focus{outline:2px solid var(--accent-soft);border-color:var(--accent);}
.news-day{font-family:'Space Grotesk','Inter',sans-serif;font-size:12px;font-weight:600;letter-spacing:.06em;text-transform:uppercase;color:var(--text-mute);margin:26px 0 8px;padding-bottom:6px;border-bottom:1px solid var(--border);}
.news-day:first-child{margin-top:0;}
.nitem{border-bottom:1px solid var(--border-2);}
.nitem-head{display:grid;grid-template-columns:44px 1fr 32px;gap:10px;align-items:start;padding:13px 0 12px;cursor:pointer;}
.nitem-time{font-family:'IBM Plex Mono',monospace;font-size:12px;color:var(--text-mute);padding-top:3px;position:relative;}
.nitem.unread .nitem-time::before{content:"";position:absolute;left:-12px;top:9px;width:6px;height:6px;border-radius:50%;background:var(--accent);}
.nitem-title{font-family:'Space Grotesk','Inter',sans-serif;font-size:16px;font-weight:500;line-height:1.35;color:var(--text-soft);overflow-wrap:anywhere;}
.nitem.unread .nitem-title{font-weight:600;color:var(--text);}
.nitem-exc{font-size:13.5px;line-height:1.5;color:var(--text-mute);margin-top:4px;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;overflow-wrap:anywhere;}
.nitem.open .nitem-exc{display:none;}
.nitem-meta{display:flex;flex-wrap:wrap;gap:6px;margin-top:7px;align-items:center;}
.ntk{font-family:'IBM Plex Mono',monospace;font-size:11.5px;font-weight:500;padding:2px 7px;border-radius:6px;background:var(--accent-soft);color:var(--accent);}
.ntk.mine{background:var(--worth-soft);color:var(--worth);}
.ntk:hover{text-decoration:underline;}
.nfile{font-family:'Space Grotesk','Inter',sans-serif;font-size:13px;font-weight:600;color:var(--accent-2);padding:3px 10px;border:1px solid var(--border);border-radius:8px;background:var(--surface);}
.nfile:hover{border-color:var(--accent);}
.nkind{font-size:11px;color:var(--text-mute);border:1px solid var(--border);border-radius:6px;padding:1px 6px;}
.nstar{background:none;border:0;cursor:pointer;color:var(--text-mute);padding:2px;border-radius:8px;line-height:0;}
.nstar:hover{color:var(--worth);}
.nstar.on{color:var(--worth);}
.nstar svg{width:19px;height:19px;}
.nitem-body{display:none;padding:2px 0 22px 54px;font-size:16px;line-height:1.72;color:var(--text);max-width:68ch;overflow-wrap:anywhere;}
.nitem.open .nitem-body{display:block;}
.nitem-body p{margin:0 0 .95em;}
.nitem-body a{color:var(--accent-2);text-decoration:underline;text-underline-offset:2px;}
.nitem-src{display:inline-flex;margin-top:4px;font-size:13.5px;font-weight:600;font-family:'Space Grotesk','Inter',sans-serif;}
.news-more{display:flex;justify-content:center;padding:22px 0;}
.news-empty{padding:36px 0;color:var(--text-mute);font-size:14.5px;}
@media (max-width:720px){
  .nitem-head{grid-template-columns:40px 1fr 30px;gap:8px;}
  .nitem.unread .nitem-time::before{left:-9px;}
  .nitem-body{padding-left:0;font-size:16.5px;}
  .news-tools{gap:6px;}
}`;
const st=document.createElement("style");st.textContent=CSS;document.head.appendChild(st);

const N={items:[],more:false,loading:false,filter:"all",q:"",open:new Set(),seq:0,fii:null};
try{const f=localStorage.getItem("news.filter.v1");if(f)N.filter=f;}catch(e){}
// O servidor só guarda ~3 dias (KEEP_DAYS em functions/_lib/news.js); o que tem estrela fica.
const FILTERS=[["all","Todas"],["cart","Carteira"],["watch","Monitoradas"],["unread","Não lidas"],["saved","Salvas"],["doc","PDFs"]];

const esc=s=>String(s==null?"":s).replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
function cartTickers(){
  const s=new Set(Object.keys(typeof PORTFOLIO==="object"&&PORTFOLIO?PORTFOLIO:{}));
  Object.keys((N.fii&&N.fii.cart)||{}).forEach(t=>s.add(t));return s;}
function watchTickers(){
  const s=new Set((typeof STOCKS!=="undefined"?STOCKS:[]).filter(x=>x.monitored).map(x=>x.ticker));
  ((N.fii&&N.fii.watch)||[]).forEach(t=>s.add(t));return s;}
function tickerHref(t){return (typeof STOCKS!=="undefined"&&STOCKS.some(x=>x.ticker===t))?"#/acao/"+t:"#/fii/"+t;}

// Formatação do WhatsApp → HTML: *negrito*, _itálico_, ~tachado~, links clicáveis, parágrafos.
// As URLs saem antes da formatação (placeholder) p/ o "_" de um link não virar itálico.
function fmtBody(text){
  const urls=[];
  let s=esc(text).replace(/https?:\/\/[^\s<]+/g,u=>{const m=u.match(/[.,;:!?)]+$/);const tail=m?m[0]:"";if(tail)u=u.slice(0,-tail.length);urls.push(u);return "\u0001"+(urls.length-1)+"\u0001"+tail;});
  s=s.replace(/(^|[\s(>])\*(\S(?:[^*\n]*?\S)?)\*(?=$|[\s.,;:!?)<])/gm,"$1<b>$2</b>")
     .replace(/(^|[\s(>])_(\S(?:[^_\n]*?\S)?)_(?=$|[\s.,;:!?)<])/gm,"$1<i>$2</i>")
     .replace(/(^|[\s(>])~(\S(?:[^~\n]*?\S)?)~(?=$|[\s.,;:!?)<])/gm,"$1<s>$2</s>");
  s=s.split(/\n\s*\n/).map(p=>p.trim()).filter(Boolean).map(p=>"<p>"+p.replace(/\n/g,"<br>")+"</p>").join("");
  return s.replace(/\u0001(\d+)\u0001/g,(_,i)=>{const u=urls[+i];let label=u;try{const h=new URL(u.replace(/&amp;/g,"&"));label=h.hostname.replace(/^www\./,"")+(h.pathname.length>1?"/…":"");}catch(e){}
    return `<a href="${u}" target="_blank" rel="noopener noreferrer">${label}</a>`;});
}
const plain=s=>String(s||"").replace(/https?:\/\/\S+/g,"").replace(/[*_~]/g,"").replace(/\s+/g," ").trim();
const STAR='<svg viewBox="0 0 24 24" fill="currentColor" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"><path d="M12 3l2.7 5.9 6.3.7-4.7 4.4 1.3 6.4L12 17.2 6.4 20.4l1.3-6.4L3 9.6l6.3-.7z" fill-opacity="var(--fo,0)"/></svg>';
const KIND_LBL={link:"link",image:"imagem",doc:"PDF"};

function itemHtml(it,mine){
  const d=new Date(it.published_at),hm=d.toLocaleTimeString("pt-BR",{hour:"2-digit",minute:"2-digit"});
  const exc=plain(it.body).slice(0,260);
  const onlyLink=it.url&&!exc;                      // mensagem que é só o link: o corpo vira o botão da fonte
  const open=N.open.has(it.id);
  const tks=(it.tickers||[]).map(t=>`<a class="ntk${mine.has(t)?' mine':''}" href="${tickerHref(t)}" title="${mine.has(t)?'Na sua carteira/monitoradas — ':''}abrir ${t}">${t}</a>`).join("");
  const kind=KIND_LBL[it.kind]?`<span class="nkind">${KIND_LBL[it.kind]}</span>`:"";
  const src=it.url?`<a class="nitem-src" href="${esc(it.url)}" target="_blank" rel="noopener noreferrer">Abrir a fonte ↗</a>`:"";
  const isDoc=it.kind==="doc",mb=it.file_size?(it.file_size/1048576).toLocaleString("pt-BR",{maximumFractionDigits:1})+" MB":"";
  // documento: com arquivo no storage vira link direto (abre o PDF em nova aba); sem arquivo, diz por quê
  const file=!isDoc?"":it.file_path?`<a class="nfile" data-file="${it.id}" href="/api/news-file/${it.id}" target="_blank" rel="noopener">Abrir ${mb?"· "+mb:""} ↗</a>`
    :`<span class="nkind" title="Arquivos acima do limite do coletor (max_file_mb) ou ainda não baixados pelo WhatsApp Desktop não são guardados">${it.file_size>20*1048576?"grande demais ("+mb+") — abra no WhatsApp":"arquivo ainda não enviado"}</span>`;
  const body=isDoc?"":(onlyLink?"":fmtBody(it.body||""))+src;
  return `<article class="nitem${it.read_at?'':' unread'}${open?' open':''}" data-id="${it.id}">
    <div class="nitem-head">
      <span class="nitem-time">${hm}</span>
      <div><div class="nitem-title">${esc(it.title||exc.slice(0,110)||"(sem título)")}</div>
        ${exc?`<div class="nitem-exc">${esc(exc)}</div>`:""}
        ${(tks||kind||file)?`<div class="nitem-meta">${tks}${isDoc?file:kind}</div>`:""}</div>
      <button class="nstar${it.saved?' on':''}" style="--fo:${it.saved?1:0}" data-star="${it.id}" title="${it.saved?'Remover dos salvos':'Salvar para depois'}" aria-label="Salvar">${STAR}</button>
    </div>
    <div class="nitem-body">${body}</div>
  </article>`;
}
function dayLabel(d){
  const today=new Date(),y=new Date();y.setDate(y.getDate()-1);
  const same=(a,b)=>a.toDateString()===b.toDateString();
  const full=d.toLocaleDateString("pt-BR",{weekday:"long",day:"numeric",month:"long"});
  return same(d,today)?"Hoje · "+full:same(d,y)?"Ontem · "+full:full;
}
function draw(){
  const box=$("newsList");if(!box)return;
  $("newsChips").innerHTML=FILTERS.map(([k,l])=>`<button class="chip${N.filter===k?' active':''}" data-nf="${k}">${l}</button>`).join("");
  if(N.loading&&!N.items.length){box.innerHTML='<div class="news-empty">Carregando…</div>';return;}
  if(N.error){box.innerHTML=`<div class="news-empty">${esc(N.error)}</div>`;return;}
  if(!N.items.length){
    const why={cart:"Nenhuma notícia cita ativos da sua carteira.",watch:"Nenhuma notícia cita ativos monitorados.",unread:"Tudo lido.",saved:"Nada salvo ainda — toque na estrela de uma notícia para guardar.",doc:"Nenhum PDF nos últimos dias."}[N.filter]
      ||(N.q?"Nada encontrado para essa busca.":"Ainda não há notícias. Rode o coletor: python3 collector/whatsapp_news.py");
    box.innerHTML=`<div class="news-empty">${why}</div>`;return;}
  const mine=new Set([...cartTickers(),...watchTickers()]);
  let html="",last="";
  for(const it of N.items){
    const d=new Date(it.published_at),k=d.toDateString();
    if(k!==last){html+=`<div class="news-day">${dayLabel(d)}</div>`;last=k;}
    html+=itemHtml(it,mine);
  }
  if(N.more)html+=`<div class="news-more"><button class="btn" id="newsMoreBtn">${N.loading?"Carregando…":"Carregar mais antigas"}</button></div>`;
  box.innerHTML=html;
}
async function load(append){
  const seq=++N.seq;N.loading=true;N.error=null;if(!append){N.items=[];N.more=false;}draw();
  const p=new URLSearchParams({limit:"50"});
  if(append&&N.items.length)p.set("before",N.items[N.items.length-1].published_at);
  if(N.q)p.set("q",N.q);
  if(N.filter==="unread")p.set("unread","1");
  if(N.filter==="saved")p.set("saved","1");
  if(N.filter==="doc")p.set("kind","doc");
  if(N.filter==="cart"||N.filter==="watch"){
    if(!N.fii){try{const r=await fetch("/api/fii-state");if(r.ok){const s=await r.json();N.fii={cart:s.cart||{},watch:s.watch||[]};}}catch(e){}
      if(!N.fii)N.fii={cart:(typeof FII_CART==="object"&&FII_CART)||{},watch:[...((typeof FII_WATCH!=="undefined"&&FII_WATCH)||[])]};}
    p.set("tickers",[...(N.filter==="cart"?cartTickers():watchTickers())].join(","));
  }
  try{
    const r=await fetch("/api/news?"+p);if(!r.ok)throw new Error("HTTP "+r.status);
    const j=await r.json();if(seq!==N.seq)return;       // chegou resposta de um filtro antigo: descarta
    N.items=append?N.items.concat(j.items):j.items;N.more=!!j.more;
  }catch(e){if(seq!==N.seq)return;N.error="Não consegui carregar as notícias agora.";}
  N.loading=false;draw();
}
async function patchItem(id,body,undo){
  try{const r=await fetch("/api/news/"+id,{method:"PATCH",headers:{"content-type":"application/json"},body:JSON.stringify(body)});if(!r.ok)throw 0;}
  catch(e){undo();draw();if(typeof fiiToast==="function")fiiToast("Não consegui salvar — tente de novo");}
}
function wire(){
  const view=$("view-noticias");if(view.dataset.wired)return;view.dataset.wired="1";
  view.addEventListener("click",e=>{
    const chip=e.target.closest("[data-nf]");
    if(chip){N.filter=chip.dataset.nf;try{localStorage.setItem("news.filter.v1",N.filter);}catch(_){}N.open.clear();load(false);return;}
    if(e.target.closest("#newsMoreBtn")){load(true);return;}
    const star=e.target.closest("[data-star]");
    if(star){const it=N.items.find(x=>x.id==star.dataset.star);if(!it)return;const was=it.saved;it.saved=!was;draw();patchItem(it.id,{saved:it.saved},()=>{it.saved=was;});return;}
    const fl=e.target.closest("[data-file]");            // abrir o PDF conta como leitura (o href segue normalmente)
    if(fl){const it=N.items.find(x=>x.id==fl.dataset.file);if(it&&!it.read_at){it.read_at=new Date().toISOString();fl.closest(".nitem").classList.remove("unread");patchItem(it.id,{read:true},()=>{it.read_at=null;});}return;}
    if(e.target.closest("a"))return;                      // links (ticker, fonte) seguem o href
    const head=e.target.closest(".nitem-head");
    if(head){const art=head.parentElement,id=+art.dataset.id,it=N.items.find(x=>x.id===id);if(!it)return;
      if(it.kind==="doc")return;                          // documento não tem corpo p/ expandir: o link "Abrir" é a ação
      if(N.open.has(id)){N.open.delete(id);art.classList.remove("open");return;}
      N.open.add(id);art.classList.add("open");
      if(!it.read_at){it.read_at=new Date().toISOString();art.classList.remove("unread");patchItem(id,{read:true},()=>{it.read_at=null;});}
    }
  });
  let t;$("newsSearch").addEventListener("input",e=>{clearTimeout(t);t=setTimeout(()=>{N.q=e.target.value.trim();N.open.clear();load(false);},350);});
}
window.renderNews=function(){wire();load(false);};
})();
