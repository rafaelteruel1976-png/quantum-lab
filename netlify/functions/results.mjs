import * as cheerio from "cheerio";

const BASE = "https://quiniela.loteriadelaciudad.gob.ar/";
const TURNOS = ["PREVIA", "PRIMERA", "MATUTINA", "VESPERTINA", "NOCTURNA"];

const clean = value =>
  (value || "").replace(/\s+/g, " ").trim();

async function getHtml(url) {
  const response = await fetch(url, {
    headers: {
      "user-agent": "Mozilla/5.0 (compatible; QUANTUM-LAB/3.0)",
      "accept": "text/html,application/xhtml+xml,*/*"
    },
    signal: AbortSignal.timeout(15000)
  });

  if (!response.ok) {
    throw new Error(`LOTBA respondió HTTP ${response.status}`);
  }

  return await response.text();
}

function extractIds(html) {
  const $ = cheerio.load(html);
  const found = [];

  $("option, a, [data-sorteo]").each((_, element) => {
    const item = $(element);
    const text = clean(item.text());
    const value = clean(
      item.attr("value") ||
      item.attr("href") ||
      item.attr("data-sorteo")
    );

    const match =
      text.match(/Sorteo\s*(?:N[º°.]?\s*)?(\d+)/i) ||
      value.match(/(?:sorteo=|^)(\d{4,})/i);

    if (!match) return;

    const id = Number(match[1]);
    const turn = TURNOS.find(t =>
      text.toUpperCase().includes(t)
    ) || null;

    if (id > 1000 && !found.some(x => x.id === id)) {
      found.push({ id, turn, label: text });
    }
  });

  if (!found.length) {
    for (const match of html.matchAll(
      /(?:sorteo=|Sorteo\s*(?:N[º°.]?\s*)?)(\d{4,})/gi
    )) {
      const id = Number(match[1]);

      if (id > 1000 && !found.some(x => x.id === id)) {
        found.push({ id, turn: null, label: "" });
      }
    }
  }

  return found.slice(0, 60);
}

function parseCity(html, meta) {
  const $ = cheerio.load(html);

  // Primero intentamos localizar la sección de Ciudad
  // en el texto visible del documento.
  const body = clean($("body").text());

  const cityStart = body.search(
    /CIUDAD\s+(?:DE\s+)?BS\.?\s*AS/i
  );

  if (cityStart < 0) return null;

  const afterCity = body.slice(cityStart);

  // La sección de Ciudad termina antes de la siguiente
  // jurisdicción o del bloque de letras.
  const nextSection = afterCity.search(
    /\b(?:PROVINCIA|SANTA\s+FE|CÓRDOBA|CORDOBA|ENTRE\s+RÍOS|MENDOZA|LETRAS)\b/i
  );

  const cityText = nextSection > 0
    ? afterCity.slice(0, nextSection)
    : afterCity.slice(0, 1200);

  // Reconocemos pares posición/resultado, aunque haya
  // espacios o saltos de línea entre ellos.
  const pairs = [
    ...cityText.matchAll(
      /(?:^|\s)(0[1-9]|1\d|20)\s+(\d{4})(?=\s|$)/g
    )
  ].map(match => ({
    position: Number(match[1]),
    value: match[2]
  }));

  if (pairs.length !== 20) return null;

  for (let i = 0; i < 20; i++) {
    if (pairs[i].position !== i + 1) return null;
  }

  const heading = body.match(
    /Sorteo\s*N[°ºo.]?\s*(\d+)\s*[·\-–]\s*(PREVIA|PRIMERA|MATUTINA|VESPERTINA|NOCTURNA)/i
  );

  const dateMatch = body.match(
    /\b(\d{2}\/\d{2}\/\d{4})\b/
  );

  if (!heading || !dateMatch) return null;

  const resultId = Number(heading[1]);
  const turn = heading[2].toUpperCase();

  if (resultId !== Number(meta.id)) return null;

  return {
    id: resultId,
    turn,
    date: dateMatch[1],
    values: pairs.map(pair => pair.value),
    source: `${BASE}index.php?sorteo=${resultId}`,
    title: clean($("title").text())
  };
}

export default async request => {
  const url = new URL(request.url);

  const limit = Math.min(
    40,
    Math.max(5, Number(url.searchParams.get("limit") || 20))
  );

  try {
    const home = await getHtml(BASE);
    const ids = extractIds(home);

    if (!ids.length) {
      return Response.json({
        ok: false,
        error: "No se identificaron sorteos en LOTBA.",
        count: 0,
        draws: []
      }, { status: 502 });
    }

    const draws = [];
    const errors = [];
    const selected = ids.slice(0, limit);

    for (let i = 0; i < selected.length; i += 5) {
      const batch = selected.slice(i, i + 5);

      const results = await Promise.all(
        batch.map(async meta => {
          try {
            const html = await getHtml(
              `${BASE}index.php?sorteo=${meta.id}`
            );

            const parsed = parseCity(html, meta);

            return parsed
              ? { parsed }
              : {
                  error: {
                    id: meta.id,
                    reason: "No se pudieron validar los 20 números de Ciudad."
                  }
                };
          } catch (error) {
            return {
              error: {
                id: meta.id,
                reason: error.message
              }
            };
          }
        })
      );

      for (const result of results) {
        if (result.parsed) draws.push(result.parsed);
        else errors.push(result.error);
      }
    }

    return Response.json({
      ok: draws.length > 0,
      source: BASE,
      retrievedAt: new Date().toISOString(),
      discovered: ids.length,
      attempted: selected.length,
      count: draws.length,
      turns: TURNOS,
      draws,
      errors: errors.slice(0, 12),
      note: "Datos consultados en tiempo real. Sin historial propio."
    }, {
      headers: { "cache-control": "no-store" }
    });

  } catch (error) {
    return Response.json({
      ok: false,
      error: error.message,
      count: 0,
      draws: []
    }, { status: 502 });
  }
};
