const $ = id => document.getElementById(id);
let rawDraws = [];
let busy = false;

function setStatus(msg, cls="") { $("status").textContent = msg; $("status").className = "status "+cls; }
function getSelected() {
  const t = $("turn").value;
  const w = $("window").value;
  let d = rawDraws.filter(x => t === "ALL" || x.turn === t);
  d.sort((a,b) => b.id-a.id);
  return w === "all" ? d : d.slice(0,Number(w));
}
function entropy(counts) {
  const n=counts.reduce((a,b)=>a+b,0);
  if(!n)return 0;
  return -counts.reduce((s,c)=>c?s+(c/n)*Math.log2(c/n):s,0);
}
function analyze(draws) {
  const values = draws.flatMap(d=>d.values);
  const digits = [0,1,2,3].map(pos=>values.map(v=>Number(v[pos])));
  const counts = digits.map(a=>Array(10).fill(0).map((_,i)=>a.filter(x=>x===i).length));
  const scores = counts.map((c,p)=>{
    const recent = digits[p].slice(0,Math.max(1,Math.floor(digits[p].length*.25)));
    const rc=Array(10).fill(0); recent.forEach(x=>rc[x]++);
    const max=Math.max(...c,1), rmax=Math.max(...rc,1);
    // Frecuencia suavizada + señal reciente suavizada + leve penalización de repetición inmediata.
    return c.map((v,i)=>0.62*((v+1)/(max+1))+0.28*((rc[i]+1)/(rmax+1))+0.10*(1/10));
  });
  // Top combinations by independent positional scores; diversify with beam search.
  let beam=[{s:"",score:0}];
  for(let p=0;p<4;p++){
    const ranked=scores[p].map((v,i)=>({d:String(i),v})).sort((a,b)=>b.v-a.v);
    const choices=ranked.slice(0,6);
    beam=beam.flatMap(b=>choices.map(x=>({s:b.s+x.d,score:b.score+x.v}))).sort((a,b)=>b.score-a.score).slice(0,40);
  }
  const unique=[];
  for(const item of beam){if(!unique.includes(item.s))unique.push(item.s);if(unique.length===6)break;}
  const avgEntropy=counts.reduce((s,c)=>s+entropy(c),0)/4;
  return {numbers:unique,counts,entropy:avgEntropy,draws:draws.length,values:values.length};
}
function render() {
  const draws=getSelected();
  if(!draws.length){$("numbers").innerHTML='<div class="empty">No hay datos reconocidos para esta selección. Probá «Todos los turnos» o actualizá la consulta.</div>';return;}
  const a=analyze(draws);
  $("numbers").innerHTML=a.numbers.map((n,i)=>`<div class="num"><strong>${n}</strong><small>MODELO ${String(i+1).padStart(2,"0")}</small></div>`).join("");
  $("ternos").textContent=a.numbers.map(n=>n.slice(-3)).join(" · ");
  $("ambos").textContent=a.numbers.map(n=>n.slice(-2)).join(" · ");
  const names=["MILLAR","CENTENA","DECENA","UNIDAD"];
  $("positions").innerHTML=a.counts.map((c,i)=>{const max=Math.max(...c,1);const rank=c.map((v,d)=>({v,d})).sort((x,y)=>y.v-x.v).slice(0,3).map(x=>x.d).join(" · ");return `<div class="position-row"><b>${names[i]}</b><div><div class="bar"><i style="width:${(max/Math.max(...c))*100}%"></i></div><small class="muted">Más frecuentes: ${rank}</small></div><b>${Math.max(...c)}</b></div>`}).join("");
  $("diagnostics").innerHTML=`<p><b>${a.draws}</b> sorteos incluidos en esta ventana.</p><p><b>${a.values.toLocaleString("es-AR")}</b> números de cuatro cifras procesados.</p><p>Entropía posicional media: <b>${a.entropy.toFixed(3)} bits</b> (máximo teórico: 3,322).</p><p>Motor actual: frecuencia suavizada + recencia. No se atribuye capacidad predictiva demostrada.</p><p>Validación walk-forward completa pendiente de ampliar la base histórica.</p>`;
}
async function load() {
  if(busy)return;busy=true;$("history").disabled=true;$("generate").disabled=true;setStatus("Consultando resultados oficiales de LOTBA…","loading");
  try{
    const r=await fetch("/.netlify/functions/results?limit=40",{cache:"no-store"});
    const data=await r.json();
    if(!r.ok||!data.ok)throw new Error(data.error||"La fuente oficial no devolvió datos.");
    rawDraws=data.draws||[];
    $("nDraws").textContent=data.count;
    $("nValues").textContent=(data.count*20).toLocaleString("es-AR");
    $("updated").textContent=new Date(data.retrievedAt).toLocaleTimeString("es-AR",{hour:"2-digit",minute:"2-digit"});
    $("coverage").textContent=[...new Set(rawDraws.map(x=>x.turn))].length+"/5";
    $("integrity").innerHTML=`Fuente: <a href="${data.source}" target="_blank" rel="noopener">LOTBA oficial</a>. Se recuperaron ${data.count} sorteos de ${data.attempted} intentos. Solo se aceptan filas CIUDAD con exactamente 20 números de cuatro cifras. ${data.errors?.length?`Incidencias: ${data.errors.length}.`:"Sin errores de lectura reportados."}<br><br>La consulta no guarda datos ni pronósticos en una base propia.`;
    setStatus(`Consulta terminada: ${data.count} sorteos oficiales leídos. ${data.errors?.length||0} registros no pudieron interpretarse.`);
    render();
  }catch(e){setStatus("No se pudo completar la consulta: "+e.message);$("integrity").textContent="No se recibieron datos válidos. Revisá la disponibilidad de LOTBA o la función de Netlify.";}
  finally{busy=false;$("history").disabled=false;$("generate").disabled=false;}
}
$("history").addEventListener("click",load);
$("generate").addEventListener("click",()=>{if(!rawDraws.length)load();else render();});
$("turn").addEventListener("change",render);
$("window").addEventListener("change",render);
