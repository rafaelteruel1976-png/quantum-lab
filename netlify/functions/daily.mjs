
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const pdf = require('pdf-parse');

const BASE = 'https://quiniela.loteriadelaciudad.gob.ar/';

const TURN_MAP = {
  'LA PREVIA': 'PREVIA',
  'PREVIA': 'PREVIA',
  'PRIMERA': 'PRIMERA',
  'MATUTINA': 'MATUTINA',
  'VESPERTINA': 'VESPERTINA',
  'NOCTURNA': 'NOCTURNA'
};

const clean = s =>
  String(s || '').replace(/\s+/g, ' ').trim();

function normalize(s) {
  return clean(s)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase();
}

// Reconstruye las filas del PDF respetando la posición horizontal.
async function renderPage(page) {
  const content = await page.getTextContent({
    normalizeWhitespace: true,
    disableCombineTextItems: false
  });

  const rows = [];

  for (const item of content.items || []) {
    if (!item.str || !item.str.trim()) continue;

    const x = item.transform?.[4] || 0;
    const y = item.transform?.[5] || 0;

    let row = rows.find(r => Math.abs(r.y - y) <= 2);

    if (!row) {
      row = { y, parts: [] };
      rows.push(row);
    }

    row.parts.push({ x, text: item.str });
  }

  rows.sort((a, b) => b.y - a.y);

  return rows.map(row =>
    row.parts
      .sort((a, b) => a.x - b.x)
      .map(p => p.text)
      .join(' ')
  ).join('\n');
}

function detectTurn(value) {
  const name = normalize(value);

  if (name.includes('LA PREVIA')) return 'PREVIA';

  for (const [key, turn] of Object.entries(TURN_MAP)) {
    if (name.includes(key)) return turn;
  }

  return null;
}

function extractHeadings(text) {
  const regex =
    /Sorteo\s*N\s*[°ºo.]?\s*:?\s*(\d+)\s*[|—–-]+\s*MODALIDAD\s*:?\s*((?:LA\s+)?(?:PREVIA|PRIMERA|MATUTINA|VESPERTINA|NOCTURNA))/gi;

  return [...text.matchAll(regex)];
}

function extractCityValues(block) {
  const normalized = normalize(block);

  const cityIndex = normalized.search(/\bCIUDAD\b/);

  if (cityIndex === -1) return [];

  let cityText = normalized.slice(cityIndex);

  // Evita mezclar números pertenecientes a otras jurisdicciones.
  const nextJurisdiction = cityText.search(
    /\b(BUENOS AIRES|CORDOBA|SANTA FE|ENTRE RIOS|MENDOZA|MONTEVIDEO|LETRAS)\b/
  );

  if (nextJurisdiction !== -1) {
    cityText = cityText.slice(0, nextJurisdiction);
  }

  return [...cityText.matchAll(/\b\d{4}\b/g)]
    .map(match => match[0]);
}

function parseDailyText(text, isoDate) {
  const joined = String(text || '');
  const headings = extractHeadings(joined);
  const draws = [];

  for (let i = 0; i < headings.length; i++) {
    const heading = headings[i];

    const start = heading.index + heading[0].length;
    const end = i + 1 < headings.length
      ? headings[i + 1].index
      : joined.length;

    const block = joined.slice(start, end);

    const turn = detectTurn(heading[2]);

    if (!turn) continue;

    const values = extractCityValues(block);

    if (values.length !== 20) continue;

    if (!values.every(v => /^\d{4}$/.test(v))) continue;

    draws.push({
      id: Number(heading[1]),
      date: isoDate,
      turn,
      values,
      source:
        `${BASE}extractoOficialTodos.php?fecha=` +
        encodeURIComponent(
          isoDate.split('-').reverse().join('/')
        )
    });
  }

  // Evita duplicados por encabezados repetidos.
  const unique = new Map();

  for (const draw of draws) {
    unique.set(`${draw.id}-${draw.turn}`, draw);
  }

  return [...unique.values()].sort(
    (a, b) => a.id - b.id
  );
}

export default async function handler(req) {
  const url = new URL(req.url);
  const date = url.searchParams.get('date') || '';

  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    return Response.json({
      ok: false,
      error: 'Fecha inválida. Formato requerido: AAAA-MM-DD.'
    }, { status: 400 });
  }

  const [year, month, day] = date.split('-').map(Number);

  const check = new Date(Date.UTC(year, month - 1, day));

  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() !== month - 1 ||
    check.getUTCDate() !== day
  ) {
    return Response.json({
      ok: false,
      error: 'La fecha indicada no existe.'
    }, { status: 400 });
  }

  const formattedDate = `${day}/${month}/${year}`;

  const urlPdf =
    `${BASE}extractoOficialTodos.php?fecha=` +
    encodeURIComponent(formattedDate);

  try {
    const response = await fetch(urlPdf, {
      headers: {
        'user-agent': 'Mozilla/5.0 QUANTUM-LAB',
        'accept': 'application/pdf,*/*'
      },
      signal: AbortSignal.timeout(25000)
    });

    if (!response.ok) {
      return Response.json({
        ok: true,
        date,
        count: 0,
        draws: [],
        empty: true,
        reason: `LOTBA respondió HTTP ${response.status}`
      });
    }

    const buffer = Buffer.from(
      await response.arrayBuffer()
    );

    if (
      buffer.length < 100 ||
      buffer.subarray(0, 5).toString() !== '%PDF-'
    ) {
      return Response.json({
        ok: true,
        date,
        count: 0,
        draws: [],
        empty: true,
        reason: 'No se recibió un PDF oficial válido.'
      });
    }

    const parsed = await pdf(buffer, {
      pagerender: renderPage
    });

    const draws = parseDailyText(parsed.text, date);

    return Response.json({
      ok: true,
      date,
      count: draws.length,
      draws,
      empty: draws.length === 0,
      source: urlPdf,
      method: 'Extracto diario oficial LOTBA',
      diagnostics: {
        pdfBytes: buffer.length,
        pages: parsed.numpages,
        extractedTextLength: parsed.text.length,
        headingsDetected: extractHeadings(parsed.text).length,
        turnsRecovered: [...new Set(draws.map(d => d.turn))]
      }
    }, {
      headers: {
        'cache-control': 'no-store'
      }
    });

  } catch (error) {
    return Response.json({
      ok: false,
      date,
      error: error.message,
      draws: []
    }, { status: 502 });
  }
}
