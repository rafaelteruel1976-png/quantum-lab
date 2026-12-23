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

function normalizeTurn(t) {
  if (!t) return null;
  const key = String(t).trim();
  return TURN_MAP[key] || TURN_MAP[key.toUpperCase()] || null;
}

function pad4(n) {
  return String(n).padStart(4, '0');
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

  try {
    const response = await fetch(SOURCE, {
      headers: {
        'user-agent': 'QUANTUM-LAB/3.0',
        'accept': 'application/json'
      },
      signal: AbortSignal.timeout(20000)
    });

    if (!response.ok) {
      return Response.json({
        ok: true,
        date,
        count: 0,
        draws: [],
        empty: true,
        reason: `Fuente respondió HTTP ${response.status}`
      });
    }

    const payload = await response.json();
    const records = Array.isArray(payload.records) ? payload.records : [];

    // Filtrar solo la fecha pedida
    const dayRecords = records.filter(r => r.fecha === date);

    if (dayRecords.length === 0) {
      return Response.json({
        ok: true,
        date,
        count: 0,
        draws: [],
        empty: true,
        reason: 'Sin datos para esa fecha en la fuente.'
      });
    }

    // Agrupar por turno
    const byTurn = new Map();

    for (const r of dayRecords) {
      const turn = normalizeTurn(r.turno);
      if (!turn) continue;

      const pos = Number(r.posicion);
      if (!pos || pos < 1 || pos > 20) continue;

      const num = pad4(r.numero);

      if (!byTurn.has(turn)) {
        byTurn.set(turn, new Array(20).fill(null));
      }

      byTurn.get(turn)[pos - 1] = num;
    }

    const draws = [];

    for (const [turn, values] of byTurn.entries()) {
      // Solo aceptar si tenemos los 20 números
      if (values.every(v => v !== null && /^\d{4}$/.test(v))) {
        draws.push({
          id: Number(date.replace(/-/g, '')) + turn.charCodeAt(0), // id sintético estable
          date,
          turn,
          values
        });
      }
    }

    draws.sort((a, b) => a.turn.localeCompare(b.turn));

    return Response.json({
      ok: true,
      date,
      count: draws.length,
      draws,
      empty: draws.length === 0,
      source: SOURCE,
      method: 'numerosenvivo ciudad histórico',
      diagnostics: {
        totalRecordsInSource: records.length,
        recordsForDate: dayRecords.length,
        turnsRecovered: draws.map(d => d.turn)
      }
    }, {
      headers: {
        'cache-control': 'public, max-age=300'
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

