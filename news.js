// Notícias (aba #/noticias) — carregado sob demanda pelo index.html (openNews), não no boot.
// Script clássico de propósito: enxerga os globais do index ($, STOCKS, PORTFOLIO, FII_CART, FII_WATCH,
// fiiToast). Tudo aqui tem prefixo news/NEWS e ids próprios no DOM p/ não colidir com o resto.
// Dados: GET /api/news (feed), PATCH /api/news/{id} (lida/salva). O conteúdo chega pelo coletor
// local do WhatsApp (collector/whatsapp_news.py → POST /api/news-ingest).
(function(){
const CSS=`
.news-col{max-width:780px;min-width:0;}
/* PDFs: grade de capas ocupando a largura toda; com o leitor aberto vira 2 colunas (lista | leitor fixo) */
.news-wrap.wide .news-col{max-width:none;}
.news-wrap.reading{display:grid;grid-template-columns:minmax(360px,1fr) minmax(520px,1100px);gap:22px;align-items:start;}
.main:has(.news-wrap.wide),.main:has(.news-wrap.reading){max-width:none;}
.news-reader{position:sticky;top:12px;height:calc(100vh - 24px);display:flex;flex-direction:column;background:var(--surface);border:1px solid var(--border);border-radius:14px;box-shadow:var(--shadow);overflow:hidden;min-width:0;}
.news-reader[hidden]{display:none;}
.nrd-bar{display:flex;align-items:center;gap:6px;padding:8px 10px;border-bottom:1px solid var(--border);}
.nrd-title{flex:1;min-width:0;font-family:'Space Grotesk','Inter',sans-serif;font-size:14.5px;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;padding:0 4px;}
.nrd-pos{font-family:'IBM Plex Mono',monospace;font-size:11.5px;color:var(--text-mute);white-space:nowrap;}
.nrd-btn{display:inline-flex;align-items:center;justify-content:center;min-width:32px;height:32px;padding:0 8px;border-radius:8px;border:1px solid var(--border);background:var(--surface);color:var(--text-soft);cursor:pointer;font:inherit;font-size:13px;font-weight:600;}
.nrd-btn:hover:not(:disabled){color:var(--text);border-color:var(--text-mute);}
.nrd-btn:disabled{opacity:.35;cursor:default;}
.nrd-body{flex:1;min-height:0;overflow:auto;}
.nrd-body.pdf{overflow:hidden;display:flex;}
.nrd-frame{flex:1;width:100%;height:100%;border:0;background:var(--surface-2);}
/* notícia (texto, link, imagem, áudio, vídeo) aberta no painel: coluna de leitura centralizada */
.nrd-article{max-width:76ch;margin:0 auto;padding:28px 36px 64px;font-size:17px;line-height:1.75;color:var(--text);overflow-wrap:anywhere;}
.nrd-when{font-family:'IBM Plex Mono',monospace;font-size:12px;color:var(--text-mute);text-transform:uppercase;letter-spacing:.04em;}
.nrd-h{font-family:'Space Grotesk','Inter',sans-serif;font-size:25px;line-height:1.25;font-weight:600;letter-spacing:-.01em;margin:8px 0 14px;}
.nrd-article .nitem-meta{margin:0 0 18px;}
.nrd-article p{margin:0 0 1em;}
.nrd-article a:not(.ntk):not(.nitem-src){color:var(--accent-2);text-decoration:underline;text-underline-offset:2px;}
.nrd-article .nimg{margin:0 0 20px;}
.nrd-article .nimg img{max-height:none;width:100%;}
.nrd-article .naudio{width:100%;margin:0 0 20px;}
.nrd-article .nvideo{margin:0 0 20px;max-height:62vh;}
.nrd-article .nitem-src{margin-top:10px;padding:8px 14px;border:1px solid var(--border);border-radius:10px;background:var(--surface-2);}
/* conteúdo da página do link, trazido pelo servidor em modo leitura (/api/news-page) */
.npage{margin-top:28px;padding-top:18px;border-top:1px solid var(--border);}
.npage-h{font-family:'IBM Plex Mono',monospace;font-size:12px;color:var(--text-mute);text-transform:uppercase;letter-spacing:.04em;margin-bottom:14px;}
.npage-h b{color:var(--text-soft);font-weight:600;}
.npage h4{font-family:'Space Grotesk','Inter',sans-serif;font-size:18.5px;line-height:1.3;font-weight:600;margin:1.3em 0 .5em;}
.npage-msg{font-size:14.5px;color:var(--text-mute);}
.nitem.sel{background:var(--surface);box-shadow:-16px 0 0 var(--surface),16px 0 0 var(--surface),inset 0 0 0 0 transparent;}
.nitem.sel .nitem-title{color:var(--accent);}
.pgrid{display:grid;grid-template-columns:repeat(auto-fill,minmax(176px,1fr));gap:18px 16px;margin-bottom:8px;}
.pcard{position:relative;cursor:pointer;border-radius:12px;min-width:0;}
.pcard-cover{position:relative;aspect-ratio:3/4;border-radius:10px;overflow:hidden;background:var(--surface-2);border:1px solid var(--border);box-shadow:var(--shadow);transition:transform .15s,box-shadow .15s,border-color .15s;}
.pcard-cover img{width:100%;height:100%;object-fit:contain;object-position:center top;display:block;}   /* contain: capa de slide (paisagem) aparece inteira, sem corte */
.pcard:hover .pcard-cover{transform:translateY(-2px);box-shadow:var(--shadow-lg);}
.pcard.sel .pcard-cover{border-color:var(--accent);box-shadow:0 0 0 2px var(--accent);}
.pcard:focus-visible{outline:2px solid var(--accent);outline-offset:3px;}
.pcard-ph{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;font-family:'Space Grotesk',sans-serif;font-weight:700;font-size:20px;letter-spacing:.08em;color:var(--text-mute);}
.pcard.nofile .pcard-cover img{opacity:.55;filter:grayscale(.6);}
.pcard-flag{position:absolute;left:8px;bottom:8px;right:8px;font-size:11px;font-weight:600;padding:4px 7px;border-radius:6px;background:var(--surface);color:var(--text-soft);border:1px solid var(--border);text-align:center;}
.pcard-new{position:absolute;top:8px;left:8px;width:9px;height:9px;border-radius:50%;background:var(--accent);box-shadow:0 0 0 2px var(--surface);}
.pcard .nstar{position:absolute;top:5px;right:5px;background:var(--surface);border-radius:50%;padding:5px;box-shadow:var(--shadow);opacity:0;transition:opacity .15s;}
.pcard:hover .nstar,.pcard .nstar.on,.pcard:focus-within .nstar{opacity:1;}
.pcard .nstar svg{width:16px;height:16px;}
.pcard-title{font-family:'Space Grotesk','Inter',sans-serif;font-size:13.5px;line-height:1.3;font-weight:500;color:var(--text-soft);margin-top:9px;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;overflow-wrap:anywhere;}
.pcard.unread .pcard-title{font-weight:600;color:var(--text);}
.pcard-meta{font-family:'IBM Plex Mono',monospace;font-size:11.5px;color:var(--text-mute);margin-top:3px;}
@media (max-width:999px){.news-wrap.reading{display:block;}.news-reader{display:none!important;}}
@media (max-width:720px){.pgrid{grid-template-columns:repeat(2,minmax(0,1fr));gap:16px 12px;}.pcard .nstar{opacity:1;}}
.news-tools{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin:0 0 18px;}
.news-tools .chip .n{opacity:.7;margin-left:4px;font-family:'IBM Plex Mono',monospace;font-size:11px;}
.nrefresh{border-style:dashed;}
.nrefresh.busy{opacity:.6;cursor:progress;}
.nsync{font-size:12.5px;color:var(--text-mute);}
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
.nimg-th{display:block;margin-top:8px;max-width:min(100%,300px);max-height:170px;border-radius:8px;border:1px solid var(--border);background:var(--surface-2);}
.nitem.open .nimg-th{display:none;}
.naudio{display:block;margin-top:9px;width:min(100%,440px);height:38px;}
.nvid-th{position:relative;display:inline-block;}
.nvid-th::after{content:"▶";position:absolute;left:50%;top:calc(50% + 4px);transform:translate(-50%,-50%);width:42px;height:42px;border-radius:50%;background:rgba(20,20,18,.62);color:#fff;font-size:15px;display:flex;align-items:center;justify-content:center;padding-left:3px;}
.nitem.open .nvid-th{display:none;}
.nvideo{display:block;max-width:100%;max-height:70vh;border-radius:10px;background:#000;margin:0 0 14px;}
.nimg{display:block;margin:0 0 14px;}
.nimg img{display:block;max-width:100%;max-height:80vh;border-radius:10px;border:1px solid var(--border);}
.nitem-title.mute{color:var(--text-mute);font-weight:500;}
/* repetidas: a versão mais recente fica na lista com o contador; as outras abrem logo abaixo, recuadas */
.ndup-btn{font:inherit;font-size:11.5px;font-weight:600;font-family:'Space Grotesk','Inter',sans-serif;cursor:pointer;padding:2px 8px;border-radius:6px;border:1px solid var(--worth);background:var(--worth-soft);color:var(--worth);}
.ndups{margin:0 0 6px 54px;padding-left:14px;border-left:2px solid var(--worth);}
.ndups-lbl{font-size:11.5px;color:var(--text-mute);padding:8px 0 0;font-family:'Space Grotesk','Inter',sans-serif;letter-spacing:.04em;text-transform:uppercase;}
.ndups .nitem:last-child{border-bottom:0;}
.ndups .nitem-body{padding-left:0;}
@media (max-width:720px){.ndups{margin-left:8px;}}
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

const N={items:[],more:false,loading:false,filter:"all",q:"",open:new Set(),dupOpen:new Set(),dups:{},seq:0,fii:null,read:null};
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
const KIND_LBL={link:"link",image:"imagem",doc:"PDF",audio:"áudio",video:"vídeo"};

function itemHtml(it,mine,dupN,withDate){
  const d=new Date(it.published_at),hm=d.toLocaleTimeString("pt-BR",{hour:"2-digit",minute:"2-digit"});
  const exc=plain(it.body).slice(0,260);
  const onlyLink=it.url&&!exc;                      // mensagem que é só o link: o corpo vira o botão da fonte
  const open=N.open.has(it.id);
  const tks=(it.tickers||[]).map(t=>`<a class="ntk${mine.has(t)?' mine':''}" href="${tickerHref(t)}" title="${mine.has(t)?'Na sua carteira/monitoradas — ':''}abrir ${t}">${t}</a>`).join("");
  const kind=KIND_LBL[it.kind]?`<span class="nkind">${KIND_LBL[it.kind]}</span>`:"";
  const src=/^https?:\/\//i.test(it.url||"")?`<a class="nitem-src" href="${esc(it.url)}" target="_blank" rel="noopener noreferrer">Abrir a fonte ↗</a>`:"";
  const isDoc=it.kind==="doc",mb=it.file_size?(it.file_size/1048576).toLocaleString("pt-BR",{maximumFractionDigits:1})+" MB":"";
  // documento: com arquivo no storage vira link direto (abre o PDF em nova aba); sem arquivo, diz por quê
  const file=!isDoc?"":it.file_path?`<a class="nfile" data-file="${it.id}" href="/api/news-file/${it.id}" target="_blank" rel="noopener">Abrir PDF${mb?" · "+mb:""}</a>`
    :`<span class="nkind" title="Arquivos acima do limite do coletor (max_file_mb) ou ainda não baixados pelo WhatsApp Desktop não são guardados">${it.file_size>BIG?"grande demais ("+mb+") — abra no WhatsApp":"arquivo ainda não enviado"}</span>`;
  // imagem do grupo (gráfico, tabela): miniatura na linha fechada, inteira ao abrir (clique abre em nova aba)
  const hasImg=it.kind==="image"&&it.file_path,imgUrl="/api/news-file/"+it.id;
  const thumb=hasImg?`<img class="nimg-th" loading="lazy" decoding="async" src="${imgUrl}" alt="">`:"";
  const full=hasImg?`<a class="nimg" href="${imgUrl}" target="_blank" rel="noopener" title="Abrir a imagem em nova aba"><img loading="lazy" decoding="async" src="${imgUrl}" alt=""></a>`:"";
  // áudio: o player fica na própria linha (toca sem abrir); vídeo: quadro inicial na linha, player ao abrir.
  // preload="none": nada é baixado até dar play (são ~150 itens por dia).
  const player=it.kind==="audio"?(it.file_path?`<audio class="naudio" controls preload="none" src="${imgUrl}"></audio>`:`<span class="nkind">áudio ainda não enviado</span>`):"";
  const poster=it.thumb_path?`/api/news-file/${it.id}?thumb=1`:"";
  const vthumb=it.kind==="video"&&poster?`<span class="nvid-th"><img class="nimg-th" loading="lazy" decoding="async" src="${poster}" alt=""></span>`:"";
  const video=it.kind==="video"?(it.file_path?`<video class="nvideo" controls preload="none"${poster?` poster="${poster}"`:""} src="${imgUrl}"></video>`
    :`<p style="color:var(--text-mute)">${it.file_size>BIG?"Vídeo grande demais para guardar — abra no WhatsApp.":"Vídeo ainda não enviado pelo coletor."}</p>`):"";
  const body=isDoc?"":full+video+(onlyLink?"":fmtBody(it.body||""))+src;
  const ttl=it.title||exc.slice(0,110)||(it.kind==="image"?"Imagem sem legenda":"(sem título)");
  return `<article class="nitem${it.read_at?'':' unread'}${open?' open':''}${N.read===it.id?' sel':''}" data-id="${it.id}">
    <div class="nitem-head">
      <span class="nitem-time">${withDate?d.toLocaleDateString("pt-BR",{day:"2-digit",month:"2-digit"})+"<br>":""}${hm}</span>
      <div><div class="nitem-title${it.title||exc?'':' mute'}">${esc(ttl)}</div>
        ${exc?`<div class="nitem-exc">${esc(exc)}</div>`:""}${thumb}${vthumb}${player}
        ${(tks||kind||file||dupN)?`<div class="nitem-meta">${dupN?`<button class="ndup-btn" data-dup="${esc(it.dup_group)}" title="A mesma notícia chegou mais de uma vez (reenvio ou fontes diferentes). Nada foi removido: clique para ver as outras versões.">${dupN+1} versões ${N.dupOpen.has(it.dup_group)?"▾":"▸"}</button>`:""}${tks}${isDoc?file:kind}</div>`:""}</div>
      <button class="nstar${it.saved?' on':''}" style="--fo:${it.saved?1:0}" data-star="${it.id}" title="${it.saved?'Remover dos salvos':'Salvar para depois'}" aria-label="Salvar">${STAR}</button>
    </div>
    <div class="nitem-body">${body}</div>
  </article>`;
}
const BIG=40*1048576;   // = MAX_FILE do servidor: acima disso o arquivo não é guardado (só a capa)
const mbOf=it=>it.file_size?(it.file_size/1048576).toLocaleString("pt-BR",{maximumFractionDigits:1})+" MB":"";
// Card da grade de PDFs: a capa é a 1ª página (JPEG gerado pelo coletor). Sem arquivo no storage
// (acima do limite do coletor) a capa fica esmaecida com o motivo.
function cardHtml(it){
  const hm=new Date(it.published_at).toLocaleTimeString("pt-BR",{hour:"2-digit",minute:"2-digit"}),mb=mbOf(it);
  const cover=it.thumb_path?`<img loading="lazy" decoding="async" src="/api/news-file/${it.id}?thumb=1" alt="">`:`<span class="pcard-ph">PDF</span>`;
  const flag=it.file_path?"":`<span class="pcard-flag">${it.file_size>BIG?"grande demais — abra no WhatsApp":"arquivo ainda não enviado"}</span>`;
  return `<article class="pcard${it.read_at?'':' unread'}${N.read===it.id?' sel':''}${it.file_path?'':' nofile'}" data-doc="${it.id}" tabindex="0" title="${esc(it.title||"")}">
    <div class="pcard-cover">${cover}${it.read_at?'':'<span class="pcard-new"></span>'}${flag}</div>
    <button class="nstar${it.saved?' on':''}" style="--fo:${it.saved?1:0}" data-star="${it.id}" title="${it.saved?'Remover dos salvos':'Salvar (não é apagado após 3 dias)'}" aria-label="Salvar">${STAR}</button>
    <div class="pcard-title">${esc(it.title||"Documento")}</div>
    <div class="pcard-meta">${hm}${mb?" · "+mb:""}${it.file_path&&it.file_type!=="application/pdf"?" · baixar":""}</div>
  </article>`;
}
// Conteúdo de uma notícia no painel lateral (texto, link, imagem, áudio, vídeo). Mesmas peças da lista,
// em formato de artigo: data, título, ativos citados, mídia inteira, texto completo e o link da fonte.
function articleHtml(it,mine){
  const d=new Date(it.published_at),hm=d.toLocaleTimeString("pt-BR",{hour:"2-digit",minute:"2-digit"}),u="/api/news-file/"+it.id;
  const txt=plain(it.body),poster=it.thumb_path?u+"?thumb=1":"";
  const tks=(it.tickers||[]).map(t=>`<a class="ntk${mine.has(t)?' mine':''}" href="${tickerHref(t)}" title="abrir ${t}">${t}</a>`).join("");
  const src=/^https?:\/\//i.test(it.url||"")?`<a class="nitem-src" href="${esc(it.url)}" target="_blank" rel="noopener noreferrer">Abrir a fonte ↗</a>`:"";
  const none=w=>`<p style="color:var(--text-mute)">${it.file_size>BIG?w+" grande demais para guardar — abra no WhatsApp.":w+" ainda não enviado pelo coletor."}</p>`;
  const media=it.kind==="image"?(it.file_path?`<a class="nimg" href="${u}" target="_blank" rel="noopener" title="Abrir a imagem em nova aba"><img src="${u}" alt=""></a>`:"")
    :it.kind==="video"?(it.file_path?`<video class="nvideo" controls preload="metadata"${poster?` poster="${poster}"`:""} src="${u}"></video>`:none("Vídeo"))
    :it.kind==="audio"?(it.file_path?`<audio class="naudio" controls preload="metadata" src="${u}"></audio>`:none("Áudio")):"";
  const ttl=it.title||txt.slice(0,110)||(it.kind==="image"?"Imagem sem legenda":"(sem título)");
  return `<article class="nrd-article" data-id="${it.id}"><div class="nrd-when">${dayLabel(d)} · ${hm}${KIND_LBL[it.kind]?" · "+KIND_LBL[it.kind]:""}</div>
    <h2 class="nrd-h">${esc(ttl)}</h2>${tks?`<div class="nitem-meta">${tks}</div>`:""}${media}${txt?fmtBody(it.body):""}${src}</article>`;
}
// Conteúdo da página do link, dentro do app: o servidor busca a página e devolve só o texto (os portais não
// deixam ser embutidos em iframe). Vem como texto puro e é escapado aqui — nenhum HTML do site é inserido.
// auto=true busca na hora (mensagem que é só a manchete + link); senão fica um botão, porque quando o grupo
// já colou a matéria inteira na mensagem o conteúdo da página seria o mesmo texto de novo.
const PAGES=new Map();
function pageHtml(r,it){
  const out=`<a href="${esc(it.url)}" target="_blank" rel="noopener noreferrer">abrir a fonte ↗</a>`;
  if(!r.ok)return `<div class="npage-msg">Não deu para trazer o texto desta página para cá${r.reason?" — "+esc(r.reason):""}. Dá para ${out}.</div>`;
  const chars=r.paragraphs.reduce((a,x)=>a+x.text.length,0);
  return `<div class="npage-h">Conteúdo da página · <b>${esc(r.site||"")}</b>${chars<1200?" · texto curto: a página pode ter paywall":""}</div>`
    +r.paragraphs.map(x=>x.t==="h"?`<h4>${esc(x.text)}</h4>`:`<p>${esc(x.text)}</p>`).join("")
    +`<div class="npage-msg">Texto extraído automaticamente; pode faltar parte do conteúdo (gráficos, tabelas). Vale ${out}.</div>`;
}
function attachPage(host,it,auto){
  if(!host||!/^https?:\/\//i.test(it.url||"")||host.querySelector(".npage"))return;
  const sec=document.createElement("section");sec.className="npage";host.appendChild(sec);
  const run=async()=>{
    sec.innerHTML='<div class="npage-msg">Buscando o conteúdo da página…</div>';
    let r=PAGES.get(it.id);
    if(!r){try{const x=await fetch("/api/news-page/"+it.id);r=await x.json();}catch(e){r={ok:false,reason:"sem conexão"};}
      if(!r||!Array.isArray(r.paragraphs))r={ok:false,reason:r&&r.reason};PAGES.set(it.id,r);}
    if(sec.isConnected)sec.innerHTML=pageHtml(r,it);
  };
  if(auto)run();
  else{sec.innerHTML='<button class="btn" type="button">Ver o conteúdo da página aqui</button>';sec.querySelector("button").onclick=run;}
}
const pageAuto=it=>plain(it.body).length<1500;
const allItems=()=>N.items.concat(Object.values(N.dups||{}));
const isPdf=x=>x.kind==="doc"&&!!x.file_path&&x.file_type==="application/pdf";
const navList=()=>N.items.filter(x=>x.kind==="doc"?isPdf(x):true);   // o que ←/→ percorrem no painel: notícias e PDFs com arquivo
function markRead(it){if(it.read_at)return;it.read_at=new Date().toISOString();
  document.querySelectorAll(`#newsList [data-doc="${it.id}"],#newsList .nitem[data-id="${it.id}"]`).forEach(el=>{el.classList.remove("unread");const d=el.querySelector(".pcard-new");if(d)d.remove();});
  patchItem(it.id,{read:true},()=>{it.read_at=null;});}
// Painel lateral: PDF (viewer nativo num iframe) OU notícia (texto/link/imagem/áudio/vídeo) abrem à direita e
// a lista continua à vista. Em tela estreita (<1000px) não há espaço p/ dividir: PDF vai p/ nova aba e a
// notícia abre no próprio lugar (quem chama trata o retorno false).
function openItem(id){
  const it=allItems().find(x=>x.id===id);if(!it)return false;
  if(it.kind!=="doc"){
    if(window.innerWidth<1000)return false;
    markRead(it);N.read=id;drawReader();selectRow(id);return true;
  }
  if(!it.file_path){if(typeof fiiToast==="function")fiiToast(it.file_size>BIG?"Arquivo grande demais para guardar — abra no WhatsApp":"Arquivo ainda não enviado pelo coletor");return true;}
  markRead(it);
  // só PDF abre no leitor; planilhas e outros tipos o servidor entrega como download (nunca inline — ver news-file)
  if(it.file_type!=="application/pdf"){window.open("/api/news-file/"+id,"_blank","noopener");return true;}
  if(window.innerWidth<1000){window.open("/api/news-file/"+id,"_blank","noopener");return true;}
  N.read=id;drawReader();selectRow(id);return true;
}
const openDoc=openItem;
function selectRow(id){
  document.querySelectorAll("#newsList .sel").forEach(el=>el.classList.remove("sel"));
  const el=document.querySelector(`#newsList [data-doc="${id}"],#newsList .nitem[data-id="${id}"]`);
  if(el){el.classList.add("sel");el.scrollIntoView({block:"nearest",behavior:"smooth"});}
}
function closeDoc(){N.read=null;drawReader();document.querySelectorAll("#newsList .sel").forEach(el=>el.classList.remove("sel"));}
function stepDoc(dir){const L=navList(),i=L.findIndex(x=>x.id===N.read),n=L[i+dir];if(i>=0&&n)openItem(n.id);}
function drawReader(){
  const box=$("newsReader"),wrap=$("newsWrap"),it=N.read!=null&&allItems().find(x=>x.id===N.read);
  wrap.classList.toggle("reading",!!it);
  if(!it){N.read=null;box.hidden=true;box.innerHTML="";return;}
  const L=navList(),i=L.findIndex(x=>x.id===it.id),pdf=isPdf(it);
  // "abrir fora": o arquivo (PDF) ou a página da fonte (link); notícia só de texto não tem para onde ir
  const out=pdf?"/api/news-file/"+it.id:(/^https?:\/\//i.test(it.url||"")?it.url:"");
  const barHtml=`<button class="nrd-btn" data-nrd="prev" title="Anterior (←)" ${i<=0?"disabled":""}>←</button>
    <button class="nrd-btn" data-nrd="next" title="Próxima (→)" ${i<0||i>=L.length-1?"disabled":""}>→</button>
    ${i>=0?`<span class="nrd-pos">${i+1}/${L.length}</span>`:""}
    <div class="nrd-title" title="${esc(it.title||"")}">${esc(it.title||(pdf?"Documento":""))}</div>
    <button class="nstar${it.saved?' on':''}" style="--fo:${it.saved?1:0}" data-star="${it.id}" title="${it.saved?'Remover dos salvos':'Salvar (não é apagado após 3 dias)'}" aria-label="Salvar">${STAR}</button>
    ${out?`<a class="nrd-btn" href="${esc(out)}" target="_blank" rel="noopener noreferrer" title="${pdf?"Abrir o PDF em nova aba":"Abrir a fonte em nova aba"}">↗</a>`:""}
    <button class="nrd-btn" data-nrd="close" title="Fechar (Esc)">✕</button>`;
  if(!box.querySelector(".nrd-bar")||!box.querySelector(".nrd-body"))box.innerHTML='<div class="nrd-bar"></div><div class="nrd-body"></div>';
  box.querySelector(".nrd-bar").innerHTML=barHtml;
  // O corpo só é refeito quando MUDA o item (marcar estrela não recarrega o PDF nem para o áudio). Elemento
  // novo a cada troca: o iframe do PDF não vira entrada no histórico do navegador e a rolagem volta ao topo.
  const body=box.querySelector(".nrd-body");
  if(body.dataset.id!==String(it.id)){
    const nb=document.createElement("div");nb.className="nrd-body"+(pdf?" pdf":"");nb.dataset.id=String(it.id);
    nb.innerHTML=pdf?`<iframe class="nrd-frame" src="/api/news-file/${it.id}#view=FitH" title="Leitor de PDF"></iframe>`
      :articleHtml(it,new Set([...cartTickers(),...watchTickers()]));
    body.replaceWith(nb);
    if(!pdf)attachPage(nb.querySelector(".nrd-article"),it,pageAuto(it));
  }
  box.hidden=false;
}
function dayLabel(d){
  const today=new Date(),y=new Date();y.setDate(y.getDate()-1);
  const same=(a,b)=>a.toDateString()===b.toDateString();
  const full=d.toLocaleDateString("pt-BR",{weekday:"long",day:"numeric",month:"long"});
  return same(d,today)?"Hoje · "+full:same(d,y)?"Ontem · "+full:full;
}
function draw(){
  const box=$("newsList");if(!box)return;
  const grid=N.filter==="doc";$("newsWrap").classList.toggle("wide",grid);
  $("newsChips").innerHTML=FILTERS.map(([k,l])=>`<button class="chip${N.filter===k?' active':''}" data-nf="${k}">${l}</button>`).join("")
    +`<button class="chip nrefresh${N.syncing?' busy':''}" data-refresh title="Busca as mensagens novas no WhatsApp deste Mac (precisa do agente local rodando)"${N.syncing?" disabled":""}>↻ Atualizar</button>`
    +(N.sync?`<span class="nsync">${esc(N.sync)}</span>`:"");
  if(N.loading&&!N.items.length){box.innerHTML='<div class="news-empty">Carregando…</div>';return;}
  if(N.error){box.innerHTML=`<div class="news-empty">${esc(N.error)}</div>`;return;}
  if(!N.items.length){
    const why={cart:"Nenhuma notícia cita ativos da sua carteira.",watch:"Nenhuma notícia cita ativos monitorados.",unread:"Tudo lido.",saved:"Nada salvo ainda — toque na estrela de uma notícia para guardar.",doc:"Nenhum PDF nos últimos dias."}[N.filter]
      ||(N.q?"Nada encontrado para essa busca.":"Ainda não há notícias. Rode o coletor: python3 collector/whatsapp_news.py");
    box.innerHTML=`<div class="news-empty">${why}</div>`;return;}
  const mine=new Set([...cartTickers(),...watchTickers()]);
  // Repetidas (dup_group, calculado pelo coletor): a versão mais recente aparece na lista com o contador
  // "N versões"; as demais ficam logo abaixo dela, recolhidas — nenhuma some, só deixam de ocupar o feed.
  const others={},inPage=new Set(N.items.map(x=>x.id));
  if(!grid){
    for(const it of N.items)if(it.dup_group)(others[it.dup_group]=others[it.dup_group]||[]).push(it);
    for(const x of Object.values(N.dups||{}))if(!inPage.has(x.id)&&others[x.dup_group])others[x.dup_group].push(x);
  }
  const shown=new Set();
  // "Salvas" mistura notícias e documentos: os PDFs do dia saem como grade de capas (igual ao filtro PDFs),
  // acima das notícias do mesmo dia. O marcador guarda o lugar da grade até o dia terminar.
  const mixed=N.filter==="saved",dayCards=[];
  let html="",last="";
  for(const it of N.items){
    if(mixed&&it.kind==="doc"){
      const d=new Date(it.published_at),k=d.toDateString();
      if(k!==last){html+=`<div class="news-day">${dayLabel(d)}</div>\u0000${dayCards.length}\u0000`;dayCards.push("");last=k;}
      dayCards[dayCards.length-1]+=cardHtml(it);continue;
    }
    const g=!grid&&it.dup_group&&others[it.dup_group].length>1?others[it.dup_group]:null;
    if(g&&shown.has(it.dup_group))continue;               // já saiu embaixo da versão principal
    const d=new Date(it.published_at),k=d.toDateString();
    if(k!==last){html+=(grid&&last?"</div>":"")+`<div class="news-day">${dayLabel(d)}</div>`+(grid?'<div class="pgrid">':"");last=k;
      if(mixed){html+=`\u0000${dayCards.length}\u0000`;dayCards.push("");}}
    if(grid){html+=cardHtml(it);continue;}
    html+=itemHtml(it,mine,g?g.length-1:0);
    if(g){shown.add(it.dup_group);
      if(N.dupOpen.has(it.dup_group))html+=`<div class="ndups"><div class="ndups-lbl">Outras versões da mesma notícia</div>${g.filter(x=>x!==it).sort((a,b)=>a.published_at<b.published_at?1:-1).map(x=>itemHtml(x,mine,0,true)).join("")}</div>`;}
  }
  if(grid)html+="</div>";
  if(mixed)html=html.replace(/\u0000(\d+)\u0000/g,(_,i)=>dayCards[i]?`<div class="pgrid">${dayCards[i]}</div>`:"");
  if(N.more)html+=`<div class="news-more"><button class="btn" id="newsMoreBtn">${N.loading?"Carregando…":"Carregar mais antigas"}</button></div>`;
  box.innerHTML=html;
  if(N.read!=null)drawReader();                          // mantém barra (estrela, posição) em dia; fecha se o doc saiu da lista
}
// keep=true: recarga "por baixo" (após uma coleta) — não esvazia a lista nem fecha o leitor enquanto busca
async function load(append,keep){
  const seq=++N.seq;N.loading=true;N.error=null;if(!append&&!keep){N.items=[];N.more=false;}draw();
  const p=new URLSearchParams({limit:N.filter==="doc"?"100":"50"});   // grade de capas: página maior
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
    if(!append)N.dups={};(j.dups||[]).forEach(x=>{N.dups[x.id]=x;});   // versões repetidas fora da página/filtro
  }catch(e){if(seq!==N.seq)return;N.error="Não consegui carregar as notícias agora.";}
  N.loading=false;draw();
}
// ---- Atualizar: pede ao AGENTE LOCAL (collector/agent.py, só em 127.0.0.1) que rode a coleta agora.
// As mensagens estão num arquivo do Mac, que nem o site nem o navegador leem — a página só consegue pedir.
// O agente não recebe dado nenhum daqui (POST sem corpo) e só responde números/horários. Em aparelho sem
// agente (celular) a chamada falha rápido e a tela segue com o que já foi coletado. A tentativa automática
// ao abrir só acontece onde o agente já respondeu uma vez (flag local) — assim o celular nunca vê o
// pedido de permissão de "rede local" do navegador sem ter clicado em Atualizar.
const AGENT="http://127.0.0.1:8791",AGENT_FLAG="news.agent.v1";
async function agentCall(path,method,ms){
  const c=new AbortController(),t=setTimeout(()=>c.abort(),ms||5000);
  try{const r=await fetch(AGENT+path,{method,signal:c.signal,cache:"no-store"});if(!r.ok)throw new Error("agent "+r.status);return await r.json();}
  finally{clearTimeout(t);}
}
// Permissão de "acesso à rede local" do Chrome (≥138; obrigatória p/ um site https falar com 127.0.0.1).
// Enquanto está em "prompt" o fetch fica PENDURADO esperando o usuário responder ao balão do navegador — com
// o limite normal de 5 s a página desistia antes de ele conseguir clicar (era o "Atualizar não funciona").
// Devolve "granted" | "prompt" | "denied" | null (navegador sem essa permissão: Safari, Firefox, Chrome antigo).
async function lnaState(){try{return (await navigator.permissions.query({name:"local-network-access"})).state;}catch(e){return null;}}
const LNA_HELP="clique no ícone à esquerda do endereço do site → Configurações do site → Acesso à rede local → Permitir, e recarregue a página";
const hhmm=iso=>new Date(iso).toLocaleTimeString("pt-BR",{hour:"2-digit",minute:"2-digit"});
// Safari/Firefox bloqueiam fetch de https → http://127.0.0.1 (conteúdo misto), mas deixam NAVEGAR até lá.
// Então o botão abre uma janelinha servida pelo próprio agente (/go): ela dispara a coleta, manda o andamento
// de volta por postMessage (só aceitamos mensagens vindas da origem do agente) e se fecha sozinha.
function refreshViaPopup(){
  N.syncing=true;N.sync="Buscando no WhatsApp deste Mac…";draw();
  const w=window.open(AGENT+"/go?o="+encodeURIComponent(location.origin),"dvnews","popup,width=420,height=240");
  if(!w){N.syncing=false;N.sync="O navegador bloqueou a janelinha do coletor — permita pop-ups para este site e clique em Atualizar de novo.";draw();return;}
  let got=false,timer;
  const finish=msg=>{window.removeEventListener("message",onMsg);clearTimeout(timer);N.syncing=false;N.sync=msg;load(false,true);};
  const onMsg=e=>{
    if(e.origin!==AGENT||!e.data||e.data.type!=="dvnews")return;
    got=true;const s=e.data;
    if(s.error){finish("A coleta falhou — veja o log do agente no Mac");return;}
    if(!s.done)return;
    try{localStorage.setItem(AGENT_FLAG,"popup");}catch(_){}
    if(s.running){finish("Notícias atualizadas · PDFs ainda subindo em segundo plano");setTimeout(()=>load(false,true),40000);setTimeout(()=>load(false,true),120000);}
    else finish(s.last&&s.last.ok?"Atualizado às "+hhmm(s.last.at):s.last?"A coleta falhou — veja o log do agente no Mac":"");
  };
  window.addEventListener("message",onMsg);
  // sem nenhuma mensagem em 8 s: a janela não conseguiu abrir o agente (não está rodando neste aparelho)
  timer=setTimeout(function chk(){if(!got){try{w.close();}catch(_){}finish("Coletor deste Mac não respondeu (o agente está rodando?) — mostrando o que já foi coletado");}
    else timer=setTimeout(()=>{if(N.syncing)finish("Notícias atualizadas");},5*60*1000);},8000);
}
// O estado da permissão é consultado já no carregamento e guardado: o Safari só deixa abrir janela se o
// window.open acontecer DENTRO do clique — depois de um await o gesto do usuário pode não valer mais.
let LNA;lnaState().then(v=>{LNA=v;});
async function refreshNews(manual){
  if(N.syncing)return;
  // navegador sem a permissão de rede local do Chrome, em https: o fetch seria bloqueado → janelinha (só no clique)
  if(LNA===null&&location.protocol==="https:"){if(manual)refreshViaPopup();return;}
  const perm=await lnaState();
  if(perm==="denied"){if(manual){N.sync="O navegador está bloqueando o acesso ao coletor deste Mac. Para liberar: "+LNA_HELP+".";draw();}return;}
  if(perm==="prompt"&&!manual)return;                    // o pedido de permissão só aparece quando o usuário clica
  N.syncing=true;
  N.sync=perm==="prompt"?"O navegador vai pedir permissão para acessar a rede local — clique em Permitir (é o coletor de notícias deste Mac).":"Buscando no WhatsApp deste Mac…";draw();
  try{
    let s=await agentCall("/refresh","POST",perm==="prompt"?120000:5000),early=false;   // 2 min p/ responder ao balão
    if(perm==="prompt"){N.sync="Buscando no WhatsApp deste Mac…";draw();}
    try{localStorage.setItem(AGENT_FLAG,"1");}catch(_){}
    const until=Date.now()+10*60*1000;
    while(s.running&&Date.now()<until){
      if(s.phase==="files"&&!early){early=true;N.sync="Notícias atualizadas · enviando PDFs…";load(false,true);}   // o texto já chegou: não espera os PDFs
      await new Promise(r=>setTimeout(r,2000));s=await agentCall("/status","GET");
    }
    N.sync=s.running?"Ainda enviando PDFs em segundo plano…":s.last?(s.last.ok?"Atualizado às "+hhmm(s.last.at):"A coleta falhou — veja o log do agente no Mac"):"";
    N.syncing=false;load(false,true);
  }catch(e){
    N.syncing=false;
    if(manual){
      const now=await lnaState(),https=location.protocol==="https:";
      N.sync=now==="denied"?"O acesso à rede local foi negado. Para liberar: "+LNA_HELP+"."
        :now==="prompt"?"A permissão de rede local não foi respondida — clique em Atualizar de novo e escolha Permitir."
        :"Coletor deste Mac não respondeu (o agente está rodando?) — mostrando o que já foi coletado";
    }else N.sync="";
    draw();
  }
}
async function patchItem(id,body,undo){
  try{const r=await fetch("/api/news/"+id,{method:"PATCH",headers:{"content-type":"application/json"},body:JSON.stringify(body)});if(!r.ok)throw 0;}
  catch(e){undo();draw();if(typeof fiiToast==="function")fiiToast("Não consegui salvar — tente de novo");}
}
function wire(){
  const view=$("view-noticias");if(view.dataset.wired)return;view.dataset.wired="1";
  view.addEventListener("click",e=>{
    const chip=e.target.closest("[data-nf]");
    if(chip){N.filter=chip.dataset.nf;N.read=null;drawReader();try{localStorage.setItem("news.filter.v1",N.filter);}catch(_){}N.open.clear();load(false);return;}
    if(e.target.closest("#newsMoreBtn")){load(true);return;}
    if(e.target.closest("[data-refresh]")){refreshNews(true);return;}
    const dp=e.target.closest("[data-dup]");
    if(dp){const k=dp.dataset.dup;if(N.dupOpen.has(k))N.dupOpen.delete(k);else N.dupOpen.add(k);draw();return;}
    const star=e.target.closest("[data-star]");
    if(star){const it=allItems().find(x=>x.id==star.dataset.star);if(!it)return;const was=it.saved;it.saved=!was;draw();patchItem(it.id,{saved:it.saved},()=>{it.saved=was;});return;}
    const nb=e.target.closest("[data-nrd]");
    if(nb){const a=nb.dataset.nrd;if(a==="close")closeDoc();else stepDoc(a==="next"?1:-1);return;}
    const fl=e.target.closest("[data-file]");            // documento numa lista (salvos): abre no leitor lateral
    if(fl){e.preventDefault();openDoc(+fl.dataset.file);return;}
    const card=e.target.closest("[data-doc]");
    if(card){openDoc(+card.dataset.doc);return;}
    if(e.target.closest("a"))return;                      // links (ticker, fonte) seguem o href
    if(e.target.closest("audio,video"))return;            // mexer no player não abre/fecha a notícia
    if(e.target.closest("#newsReader"))return;            // cliques dentro do painel (texto, imagem) não são da lista
    const head=e.target.closest(".nitem-head");
    if(head){const art=head.parentElement,id=+art.dataset.id,it=allItems().find(x=>x.id===id);if(!it)return;
      if(openItem(id))return;                             // tela larga (ou PDF): abre no painel da direita; senão expande no lugar
      if(N.open.has(id)){N.open.delete(id);art.classList.remove("open");return;}
      N.open.add(id);art.classList.add("open");attachPage(art.querySelector(".nitem-body"),it,pageAuto(it));
      if(!it.read_at){it.read_at=new Date().toISOString();art.classList.remove("unread");patchItem(id,{read:true},()=>{it.read_at=null;});}
    }
  });
  // dar play num áudio/vídeo conta como leitura ("play" não borbulha: captura no contêiner)
  view.addEventListener("play",e=>{const art=e.target.closest&&e.target.closest(".nitem,.nrd-article"),it=art&&allItems().find(x=>x.id===+art.dataset.id);if(it)markRead(it);},true);
  // teclado: Esc fecha o leitor, ←/→ trocam de documento (fora de campos de texto), Enter abre o card focado
  document.addEventListener("keydown",e=>{
    if(view.hidden||/^(INPUT|TEXTAREA|SELECT)$/.test((e.target.tagName||"")))return;
    if(e.key==="Enter"&&e.target.dataset&&e.target.dataset.doc){openDoc(+e.target.dataset.doc);return;}
    if(N.read==null)return;
    if(e.key==="Escape")closeDoc();else if(e.key==="ArrowRight")stepDoc(1);else if(e.key==="ArrowLeft")stepDoc(-1);
  });
  let t;$("newsSearch").addEventListener("input",e=>{clearTimeout(t);t=setTimeout(()=>{N.q=e.target.value.trim();N.open.clear();load(false);},350);});
}
window.renderNews=function(){wire();load(false);
  let known=false;try{known=localStorage.getItem(AGENT_FLAG)==="1";}catch(_){}
  if(known&&Date.now()-(N.lastAuto||0)>5*60*1000){N.lastAuto=Date.now();refreshNews(false);}   // ao abrir, no máx. a cada 5 min
};
})();
