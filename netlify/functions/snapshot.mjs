const SOURCE = 'https://numerosenvivo.com.ar/api/datos/quiniela/ciudad.json';

const TURN_MAP = {
  'PREVIA': 'PREVIA',
  'PREVI A': 'PREVIA',
  'LA PREVIA': 'PREVIA',
  'PRIMERA': 'PRIMERA',
  'MATUTINA': 'MATUTINA',
  'VESPERTINA': 'VESPERTINA',
  'NOCTURNA': 'NOCTURNA',
  'Previa': 'PREVIA',
  'Primera': 'PRIMERA',
  'Matutina': 'MATUTINA',
  'Vespertina': 'VESPERTINA',
  'Nocturna': 'NOCTURNA'
};

const TURN_ORDER = {
  PREVIA: 1,
  PRIMERA: 2,
  MATUTINA: 3,
  VESPERTINA: 4,
  NOCTURNA: 5
};

function normalizeTurn(t) {
  if (!t) return null;
  const key = String(t).trim();
  return TURN_MAP[key] || TURN_MAP[key.toUpperCase()] || null;
}

function pad4(n) {
  return String(n).padStart(4, '0');
}

function fnv1aHex(str) {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}

export default async function handler(req) {
  const url = new URL(req.url);
  const days = Math.min(365, Math.max(20, Number(url.searchParams.get('days') || 365)));
  const requestedCutoff = url.searchParams.get('asOf') || '';

  try {
    const response = await fetch(SOURCE, {
      headers: {
        'user-agent': 'QUANTUM-LAB/3.1',
        'accept': 'application/json'
      },
      signal: AbortSignal.timeout(25000)
    });

    if (!response.ok) {
      return Response.json({
        ok: false,
        error: `Fuente respondió HTTP ${response.status}`,
        draws: []
      }, { status: 502 });
    }

    const payload = await response.json();
    const records = Array.isArray(payload.records) ? payload.records : [];

    // Agrupar por fecha y turno
    const grouped = new Map();
    let maxDate = '';

    for (const r of records) {
      const fecha = String(r.fecha || '').trim();
      if (!/^\d{4}-\d{2}-\d{2}$/.test(fecha)) continue;
      if (requestedCutoff && fecha > requestedCutoff) continue;
      if (fecha > maxDate) maxDate = fecha;

      const turn = normalizeTurn(r.turno);
      if (!turn) continue;

      const pos = Number(r.posicion);
      if (!pos || pos < 1 || pos > 20) continue;

      const key = `${fecha}|${turn}`;
      if (!grouped.has(key)) {
        grouped.set(key, { date: fecha, turn, values: new Array(20).fill(null) });
      }
      grouped.get(key).values[pos - 1] = pad4(r.numero);
    }

    const cutoffDate = requestedCutoff || maxDate;
    const minDateObj = cutoffDate ? new Date(`${cutoffDate}T00:00:00-03:00`) : null;
    if (minDateObj) {
      minDateObj.setDate(minDateObj.getDate() - days);
    }
    const minDate = minDateObj
      ? minDateObj.toISOString().slice(0, 10)
      : '';

    const draws = [];
    for (const item of grouped.values()) {
      if (minDate && item.date < minDate) continue;
      if (!item.values.every(v => v !== null && /^\d{4}$/.test(v))) continue;
      draws.push({
        id: Number(item.date.replace(/-/g, '')) * 10 + (TURN_ORDER[item.turn] || 0),
        date: item.date,
        turn: item.turn,
        values: item.values
      });
    }

    draws.sort((a, b) =>
      b.date.localeCompare(a.date) ||
      (TURN_ORDER[b.turn] || 0) - (TURN_ORDER[a.turn] || 0)
    );

    const canonicalPayload = JSON.stringify(draws.map(d => [d.date, d.turn, d.values]));
    const checksum = fnv1aHex(canonicalPayload);

    return Response.json({
      ok: true,
      asOf: cutoffDate,
      minDate,
      days,
      count: draws.length,
      checksum,
      draws,
      source: SOURCE
    }, {
      headers: {
        'cache-control': 'public, max-age=300'
      }
    });
  } catch (error) {
    return Response.json({
      ok: false,
      error: error.message,
      draws: []
    }, { status: 502 });
  }
}
