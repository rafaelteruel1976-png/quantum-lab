import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const pdf = require('pdf-parse');
const BASE = 'https://quiniela.loteriadelaciudad.gob.ar/';
const TURN_MAP = [
  ['LA PREVIA','PREVIA'],['PREVIA','PREVIA'],['PRIMERA','PRIMERA'],
  ['MATUTINA','MATUTINA'],['VESPERTINA','VESPERTINA'],['NOCTURNA','NOCTURNA']
];
const clean = s => String(s || '').replace(/\s+/g,' ').trim();

// pdf-parse normally flattens table columns. Rebuild text rows from PDF item coordinates.
async function renderPage(page) {
  const content = await page.getTextContent({ normalizeWhitespace: true, disableCombineTextItems: false });
  const rows = [];
  for (const item of content.items || []) {
    if (!item.str || !item.str.trim()) continue;
    const y = Math.round(item.transform?.[5] || 0);
    let row = rows.find(r => Math.abs(r.y-y) <= 2);
    if (!row) { row = { y, parts: [] }; rows.push(row); }
    row.parts.push({ x: item.transform?.[4] || 0, text: item.str });
  }
  rows.sort((a,b) => b.y-a.y);
  return rows.map(r => r.parts.sort((a,b)=>a.x-b.x).map(p=>p.text).join(' ')).join('\n');
}
function parseDailyText(text, isoDate) {
  const lines = text.split(/\r?\n/).map(clean).filter(Boolean);
  const joined = lines.join('\n');
  const headings = [...joined.matchAll(/Sorteo\s*N[°ºo.]?\s*:?\s*(\d+)\s*[|—–-]\s*MODALIDAD\s*:\s*((?:LA\s+)?[A-ZÁÉÍÓÚÑ]+)/gi)];
  const draws = [];
  for (let i=0;i<headings.length;i++) {
    const h = headings[i];
    const start = h.index + h[0].length;
    const end = i+1 < headings.length ? headings[i+1].index : joined.length;
    const block = joined.slice(start,end);
    const turnRaw = h[2].normalize('NFD').replace(/[\u0300-\u036f]/g,'').toUpperCase();
    const turn = TURN_MAP.find(([k])=>turnRaw.includes(k.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toUpperCase()))?.[1];
    if (!turn) continue;
    // Extract the Ciudad row only; stop before the next jurisdiction label.
    const city = block.match(/CIUDAD\s*[:|]?\s*([\s\S]*?)(?=BUENOS\s+AIRES|CORDOBA|SANTA\s+FE|ENTRE\s+RIOS|MENDOZA|MONTEVIDEO|LETRAS\s*:|$)/i);
    if (!city) continue;
    const values = [...city[1].matchAll(/\b\d{4}\b/g)].map(m=>m[0]);
    if (values.length !== 20) continue;
    draws.push({ id:Number(h[1]), date:isoDate, turn, values, source:`${BASE}extractoOficialTodos.php?fecha=${encodeURIComponent(isoDate.split('-').reverse().join('/'))}` });
  }
  return draws;
}
export default async (req) => {
  const url = new URL(req.url);
  const date = url.searchParams.get('date') || '';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return Response.json({ok:false,error:'Fecha inválida. Usá AAAA-MM-DD.'},{status:400});
  const [y,m,d] = date.split('-').map(Number);
  const check = new Date(Date.UTC(y,m-1,d));
  if (check.getUTCFullYear()!==y || check.getUTCMonth()!==m-1 || check.getUTCDate()!==d) return Response.json({ok:false,error:'Fecha inexistente.'},{status:400});
  const urlPdf = `${BASE}extractoOficialTodos.php?fecha=${encodeURIComponent(`${d}/${m}/${y}`)}`;
  try {
    const response = await fetch(urlPdf,{headers:{'user-agent':'Mozilla/5.0 QUANTUM-LAB','accept':'application/pdf,*/*'},signal:AbortSignal.timeout(18000)});
    if (!response.ok) return Response.json({ok:true,date,draws:[],empty:true,reason:`LOTBA respondió HTTP ${response.status}`});
    const buffer = Buffer.from(await response.arrayBuffer());
    if (buffer.length < 100 || buffer.subarray(0,5).toString() !== '%PDF-') return Response.json({ok:true,date,draws:[],empty:true,reason:'No hay extracto PDF para esa fecha.'});
    const parsed = await pdf(buffer,{pagerender:renderPage});
    const draws = parseDailyText(parsed.text,date);
    return Response.json({ok:true,date,count:draws.length,draws,empty:draws.length===0,source:urlPdf,method:'Extracto diario oficial LOTBA'} ,{headers:{'cache-control':'no-store'}});
  } catch (e) {
    return Response.json({ok:false,date,error:e.message,draws:[]},{status:502});
  }
};
