import * as cheerio from "cheerio";

const BASE = "https://quiniela.loteriadelaciudad.gob.ar/";
const TURNOS = ["PREVIA", "PRIMERA", "MATUTINA", "VESPERTINA", "NOCTURNA"];
const clean = s => (s || "").replace(/\s+/g, " ").trim();

async function getHtml(url) {
  const r = await fetch(url, {
    headers: { "user-agent": "QUANTUM-LAB/2.0 (historical statistical research)", "accept": "text/html,*/*" },
    signal: AbortSignal.timeout(8000)
  });
  if (!r.ok) throw new Error(`LOTBA respondió HTTP ${r.status}`);
  return await r.text();
}

function extractIds(home) {
  const $ = cheerio.load(home);
  const found = [];
  $("option").each((_, el) => {
    const label = clean($(el).text());
    const value = clean($(el).attr("value"));
    const match = label.match(/Sorteo\s*(?:N[º°.]?\s*)?(\d+)/i) || value.match(/(\d{4,})/);
    if (match) {
      const id = Number(match[1]);
      const turn = TURNOS.find(t => label.toUpperCase().includes(t)) || null;
      if (id > 1000 && !found.some(x => x.id === id)) found.push({ id, turn, label });
    }
  });
  // Fallback: links or inline text containing "sorteo=NNNNN"
  if (!found.length) {
    for (const m of home.matchAll(/(?:sorteo=|Sorteo\s*(?:N[º°.]?\s*)?)(\d{4,})/gi)) {
      const id = Number(m[1]);
      if (id > 1000 && !found.some(x => x.id === id)) found.push({ id, turn: null, label: "" });
    }
  }
  return found.slice(0, 60);
}

export function parseCity(html, meta) {
  const $ = cheerio.load(html);
  const body = clean($("body").text());

  // El extracto oficial presenta los datos en bloques de texto, no necesariamente
  // en una tabla HTML. Se aísla exclusivamente el bloque CIUDAD DE BS AS.
  const cityMatch = body.match(/CIUDAD\s+DE\s+BS\s+AS([\s\S]*?)LETRAS\s*:/i);
  if (!cityMatch) return null;

  const pairs = [...cityMatch[1].matchAll(/\b(\d{2})\s+(\d{4})\b/g)]
    .map(m => ({ position: Number(m[1]), value: m[2] }));

  // Exigimos las 20 posiciones, en orden y con cuatro cifras.
  if (pairs.length !== 20 ||
      pairs.some((p, i) => p.position !== i + 1 || !/^\d{4}$/.test(p.value))) {
    return null;
  }

  // La fecha y el turno se toman del encabezado del extracto, no del menú
  // desplegable que contiene otros sorteos y podría contaminar la lectura.
  const heading = body.match(/ÚLTIMO\s+SORTEO\s+(\d{2}\/\d{2}\/\d{4})\s*Sorteo\s*N[°ºo.]?\s*(\d+)\s*[·-]\s*(PREVIA|PRIMERA|MATUTINA|VESPERTINA|NOCTURNA)/i);
  if (!heading) return null;

  const date = heading[1];
  const resultId = Number(heading[2]);
  const turn = heading[3].toUpperCase();

  // No aceptamos una página equivocada o un resultado que no corresponda al ID pedido.
  if (resultId !== Number(meta.id)) return null;

  return {
    id: resultId,
    turn,
    date,
    values: pairs.map(p => p.value),
    source: `${BASE}index.php?sorteo=${resultId}`,
    title: clean($("title").text())
  };
}

export default async (req) => {
  const url = new URL(req.url);
  const limit = Math.min(40, Math.max(5, Number(url.searchParams.get("limit") || 20)));
  try {
    const home = await getHtml(BASE);
    const ids = extractIds(home);
    if (!ids.length) {
      return Response.json({ ok:false, error:"No pude identificar sorteos en la página oficial. La estructura de LOTBA puede haber cambiado.", count:0, draws:[], source:BASE }, { status:502 });
    }
    const draws = [];
    const errors = [];
    // Latest records only. Bounded to avoid exhausting the function execution window.
    const selected = ids.slice(0, limit);
    for (let i = 0; i < selected.length; i += 10) {
      const batch = selected.slice(i, i + 10);
      const settled = await Promise.all(batch.map(async meta => {
        try {
          const html = await getHtml(`${BASE}index.php?sorteo=${meta.id}`);
          const parsed = parseCity(html, meta);
          return parsed ? { parsed } : { error:{ id:meta.id, reason:"La página no devolvió una tabla CIUDAD con 20 números reconocibles." } };
        } catch (e) { return { error:{ id:meta.id, reason:e.message } }; }
      }));
      for (const item of settled) { if (item.parsed) draws.push(item.parsed); else errors.push(item.error); }
    }
    return Response.json({
      ok: draws.length > 0, source: BASE, retrievedAt: new Date().toISOString(),
      discovered: ids.length, attempted: Math.min(ids.length,limit), count:draws.length,
      turns:TURNOS, draws, errors:errors.slice(0,12),
      note:"Solo se conserva la respuesta en memoria durante esta consulta. No se guarda historial propio."
    }, { headers: { "cache-control":"no-store" } });
  } catch (e) {
    return Response.json({ ok:false, error:e.message, source:BASE, count:0, draws:[] }, { status:502 });
  }
};
