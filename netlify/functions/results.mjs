import * as cheerio from "cheerio";

const BASE = "https://quiniela.loteriadelaciudad.gob.ar/";
const TURNOS = [
  "PREVIA",
  "PRIMERA",
  "MATUTINA",
  "VESPERTINA",
  "NOCTURNA"
];

const clean = s => (s || "").replace(/\s+/g, " ").trim();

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

function extractIds(home) {
  const $ = cheerio.load(home);
  const found = [];

  $("option, a, [data-sorteo]").each((_, el) => {
    const label = clean($(el).text());
    const value = clean(
      $(el).attr("value") ||
      $(el).attr("href") ||
      $(el).attr("data-sorteo")
    );

    const matches = [
      ...label.matchAll(/Sorteo\s*(?:N[º°.]?\s*)?(\d{4,})/gi),
      ...value.matchAll(/(?:sorteo=|^)(\d{4,})/gi)
    ];

    for (const match of matches) {
      const id = Number(match[1]);

      if (id > 1000 && !found.some(x => x.id === id)) {
        const turn = TURNOS.find(t =>
          label.toUpperCase().includes(t)
        ) || null;

        found.push({ id, turn, label });
      }
    }
  });

  if (!found.length) {
    for (const match of home.matchAll(
      /(?:sorteo=|Sorteo\s*(?:N[º°.]?\s*)?)(\d{4,})/gi
    )) {
      const id = Number(match[1]);

      if (id > 1000 && !found.some(x => x.id === id)) {
        found.push({ id, turn: null, label: "" });
      }
    }
  }

  return found.sort((a, b) => b.id - a.id).slice(0, 60);
}

export function parseCity(html, meta) {
  const $ = cheerio.load(html);
  const body = clean($("body").text());

  // Extraer exclusivamente el bloque de CIUDAD.
  const cityMatch = body.match(
    /CIUDAD\s+DE\s+BS\s+AS([\s\S]*?)LETRAS\s*:/i
  );

  if (!cityMatch) return null;

  // LOTBA publica cada resultado como seis cifras:
  // dos cifras de posición + cuatro cifras del número.
  // Ejemplo: 012675 = posición 01, número 2675.
  const pairs = [
    ...cityMatch[1].matchAll(/\b(\d{2})\s*(\d{4})\b/g)
  ].map(match => ({
    position: Number(match[1]),
    value: match[2]
  }));

  // Validar que existan exactamente 20 posiciones consecutivas.
  if (
    pairs.length !== 20 ||
    pairs.some((p, i) =>
      p.position !== i + 1 ||
      !/^\d{4}$/.test(p.value)
    )
  ) {
    return null;
  }

  // Identificar fecha, número de sorteo y turno.
  const heading = body.match(
    /ÚLTIMO\s+SORTEO\s+(\d{2}\/\d{2}\/\d{4})\s*Sorteo\s*N[°ºo.]?\s*(\d+)\s*[·-]\s*(PREVIA|PRIMERA|MATUTINA|VESPERTINA|NOCTURNA)/i
  );

  if (!heading) return null;

  const date = heading[1];
  const resultId = Number(heading[2]);
  const turn = heading[3].toUpperCase();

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
        error: "No se pudieron identificar sorteos en la página oficial.",
        count: 0,
        draws: [],
        source: BASE
      }, { status: 502 });
    }

    const draws = [];
    const errors = [];
    const selected = ids.slice(0, limit);

    // Consultar en grupos pequeños para evitar sobrecargar LOTBA.
    for (let i = 0; i < selected.length; i += 5) {
      const batch = selected.slice(i, i + 5);

      const settled = await Promise.all(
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
                    reason: "No se pudo validar el bloque CIUDAD con sus 20 resultados."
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

      for (const item of settled) {
        if (item.parsed) {
          draws.push(item.parsed);
        } else {
          errors.push(item.error);
        }
      }
    }

    draws.sort((a, b) => b.id - a.id);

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
      note: "Los resultados se consultan directamente a LOTBA y no se guarda un historial propio."
    }, {
      headers: {
        "cache-control": "no-store"
      }
    });

  } catch (error) {
    return Response.json({
      ok: false,
      error: error.message,
      source: BASE,
      count: 0,
      draws: []
    }, { status: 502 });
  }
};
