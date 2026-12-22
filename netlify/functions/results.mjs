
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const pdf = require("pdf-parse");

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
      "user-agent": "Mozilla/5.0 QUANTUM-LAB",
      "accept": "text/html,*/*"
    },
    signal: AbortSignal.timeout(15000)
  });

  if (!response.ok) {
    throw new Error(`Error HTTP ${response.status}`);
  }

  return response.text();
}

function extractIds(html) {
  const found = [];

  for (const match of html.matchAll(
    /(?:sorteo=|Sorteo\s*(?:N[º°.]?\s*)?)(\d{4,})/gi
  )) {
    const id = Number(match[1]);

    if (id > 1000 && !found.some(x => x.id === id)) {
      found.push({ id });
    }
  }

  return found.sort((a, b) => b.id - a.id).slice(0, 60);
}

function parsePdfText(text, meta) {
  const normalized = clean(text);

  const heading = normalized.match(
    /SORTEO\s*N[°ºo.]?\s*(\d+)\s*[—–-]\s*(\d{2}\/\d{2}\/\d{4})/i
  );

  if (!heading) {
    throw new Error("No se encontró el encabezado del PDF.");
  }

  const id = Number(heading[1]);
  const date = heading[2];

  if (id !== Number(meta.id)) {
    throw new Error("El número de sorteo del PDF no coincide.");
  }

  const turn = TURNOS.find(t =>
    normalized.toUpperCase().includes(t)
  );

  if (!turn) {
    throw new Error("No se pudo identificar el turno.");
  }

  // Cada fila del PDF contiene:
  // posición + Ciudad + Córdoba + Santa Fe + Entre Ríos + Mendoza
  // La primera cifra de cuatro dígitos corresponde a Ciudad.

  const rowRegex =
    /(?:^|\s)(1[0-9]|20|[1-9])\s+(\d{4})\s+(\d{4})\s+(\d{4})\s+(\d{4})\s+(\d{4})\s+(\d{4})(?!\d)/g;

  const rows = [];

  for (const match of text.matchAll(rowRegex)) {
    rows.push({
      position: Number(match[1]),
      value: match[2]
    });
  }

  if (
    rows.length !== 20 ||
    rows.some((row, index) =>
      row.position !== index + 1 ||
      !/^\d{4}$/.test(row.value)
    )
  ) {
    throw new Error(
      `El PDF no pasó la validación de 20 posiciones. Filas encontradas: ${rows.length}.`
    );
  }

  return {
    id,
    date,
    turn,
    values: rows.map(row => row.value),
    source: `${BASE}export/export_pdf.php?sorteo=${id}`
  };
}

async function getDraw(meta) {
  const pdfUrl =
    `${BASE}export/export_pdf.php?sorteo=${meta.id}`;

  const response = await fetch(pdfUrl, {
    headers: {
      "user-agent": "Mozilla/5.0 QUANTUM-LAB",
      "accept": "application/pdf,*/*"
    },
    signal: AbortSignal.timeout(20000)
  });

  if (!response.ok) {
    throw new Error(`PDF respondió HTTP ${response.status}`);
  }

  const buffer = Buffer.from(await response.arrayBuffer());

  if (
    buffer.length < 100 ||
    buffer.subarray(0, 5).toString() !== "%PDF-"
  ) {
    throw new Error("LOTBA no devolvió un PDF válido.");
  }

  const parsedPdf = await pdf(buffer);

  return parsePdfText(parsedPdf.text, meta);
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
      throw new Error(
        "No se encontraron números de sorteos en LOTBA."
      );
    }

    const selected = ids.slice(0, limit);
    const draws = [];
    const errors = [];

    for (let i = 0; i < selected.length; i += 5) {
      const batch = selected.slice(i, i + 5);

      const results = await Promise.all(
        batch.map(async meta => {
          try {
            return {
              draw: await getDraw(meta)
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
        if (result.draw) {
          draws.push(result.draw);
        } else {
          errors.push(result.error);
        }
      }
    }

    draws.sort((a, b) => b.id - a.id);

    return Response.json({
      ok: draws.length > 0,
      source: BASE,
      method: "PDF oficial LOTBA",
      retrievedAt: new Date().toISOString(),
      discovered: ids.length,
      attempted: selected.length,
      count: draws.length,
      turns: TURNOS,
      draws,
      errors: errors.slice(0, 15),
      note: "Consulta directa de extractos oficiales. No se guarda historial propio."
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

