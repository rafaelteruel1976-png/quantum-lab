
const $ = id => document.getElementById(id);

let rawDraws = [];
let busy = false;

const DAYS = 365;
const TURN_NAMES = ['PREVIA', 'PRIMERA', 'MATUTINA', 'VESPERTINA', 'NOCTURNA'];

function setStatus(s) {
  $('status').textContent = s;
}

// Fecha local argentina, sin conversión UTC.
function dateISO(d) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

async function fetchDay(date) {
  let lastError;

  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const r = await fetch(
        `/.netlify/functions/daily?date=${date}`,
        { cache: 'no-store' }
      );

      if (!r.ok) {
        throw new Error(`HTTP ${r.status}`);
      }

      const data = await r.json();

      if (!data || data.ok === false) {
        throw new Error(data?.error || 'Respuesta inválida');
      }

      return data;
    } catch (e) {
      lastError = e;
      if (attempt === 0) {
        await new Promise(resolve => setTimeout(resolve, 500));
      }
    }
  }

  throw new Error(`${date}: ${lastError.message}`);
}

function validDraw(d) {
  if (!d || !Array.isArray(d.values) || d.values.length !== 20) {
    return false;
  }

  return d.values.every(v => /^\d{4}$/.test(String(v).padStart(4, '0')));
}

async function loadHistory() {
  if (busy) return;

  busy = true;
  $('history').disabled = true;
  $('generate').disabled = true;

  rawDraws = [];
  $('progressBar').style.width = '0%';

  setStatus('Iniciando consulta del histórico oficial de LOTBA…');

  const today = new Date();
  const dates = [];

  for (let i = 0; i < DAYS; i++) {
    const d = new Date(today);
    d.setDate(today.getDate() - i);

    // Los domingos no tienen sorteos.
    if (d.getDay() !== 0) {
      dates.push(dateISO(d));
    }
  }

  let done = 0;
  let errors = 0;
  let invalid = 0;

  const concurrency = 3;

  try {
    for (let i = 0; i < dates.length; i += concurrency) {
      const batch = dates.slice(i, i + concurrency);

      // Un día fallido ya no interrumpe los otros.
      const results = await Promise.allSettled(
        batch.map(date => fetchDay(date))
      );

      for (const result of results) {
        if (result.status === 'rejected') {
          errors++;
          continue;
        }

        const data = result.value;

        if (!Array.isArray(data.draws)) {
          invalid++;
          continue;
        }

        for (const draw of data.draws) {
          if (validDraw(draw)) {
            rawDraws.push({
              ...draw,
              values: draw.values.map(v => String(v).padStart(4, '0'))
            });
          } else {
            invalid++;
          }
        }
      }

      done += batch.length;

      $('progressBar').style.width =
        `${Math.round(done / dates.length * 100)}%`;

      setStatus(
        `Consultando histórico LOTBA: ${done} de ${dates.length} fechas · ${rawDraws.length} sorteos recuperados.`
      );
    }

    // Eliminar duplicados.
    const unique = new Map();

    for (const d of rawDraws) {
      const key = `${d.date}|${d.id}|${d.turn}`;
      unique.set(key, d);
    }

    rawDraws = [...unique.values()];

    rawDraws.sort((a, b) =>
      String(b.date).localeCompare(String(a.date)) ||
      Number(b.id || 0) - Number(a.id || 0)
    );

    $('nDraws').textContent =
      rawDraws.length.toLocaleString('es-AR');

    $('nValues').textContent =
      (rawDraws.length * 20).toLocaleString('es-AR');

    $('updated').textContent =
      new Date().toLocaleTimeString('es-AR', {
        hour: '2-digit',
        minute: '2-digit'
      });

    $('coverage').textContent =
      [...new Set(rawDraws.map(x => x.turn))].length + '/5';

    $('integrity').textContent =
      `Fuente: extractos diarios oficiales LOTBA. ` +
      `Fechas consultadas: ${done}. ` +
      `Sorteos válidos: ${rawDraws.length}. ` +
      `Fechas con error: ${errors}. ` +
      `Registros inválidos: ${invalid}. ` +
      `Solo se incorporan sorteos con 20 números de cuatro cifras.`;

    setStatus(
      `Consulta terminada: ${rawDraws.length} sorteos oficiales recuperados.`
    );

    render();

  } catch (e) {
    setStatus(`Error durante la consulta: ${e.message}`);
    render();

  } finally {
    busy = false;
    $('history').disabled = false;
    $('generate').disabled = false;
  }
}

function getSelected() {
  const turn = $('turn').value;
  const window = $('window').value;

  let d = rawDraws.filter(x =>
    turn === 'ALL' || x.turn === turn
  );

  d.sort((a, b) =>
    String(b.date).localeCompare(String(a.date)) ||
    Number(b.id || 0) - Number(a.id || 0)
  );

  return window === 'all'
    ? d
    : d.slice(0, Number(window));
}

function entropy(c) {
  const n = c.reduce((a, b) => a + b, 0);

  return n
    ? -c.reduce((s, v) =>
        v ? s + (v / n) * Math.log2(v / n) : s, 0)
    : 0;
}

// === MOTOR SELECTIVO ORIGINAL (recuperado de server.zip / script.js) ===
// getSuggestedDigits: frecuencia de dígitos, ordena por frecuencia desc y dígito asc.
function getSuggestedDigits(digitsArray, count) {
  if (!digitsArray || digitsArray.length === 0) {
    return [];
  }
  const frequencyMap = new Map();
  digitsArray.forEach(digit => {
    frequencyMap.set(digit, (frequencyMap.get(digit) || 0) + 1);
  });
  const sortedDigitsByFrequency = Array.from(frequencyMap.entries())
    .sort((a, b) => {
      if (b[1] !== a[1]) return b[1] - a[1];
      return a[0] - b[0];
    })
    .map(entry => entry[0]);
  return sortedDigitsByFrequency.slice(0, count);
}

// getPredictedDigits: intenta análisis de transición sobre el dígito de referencia
// (el del número más reciente en la posición). Si hay >=5 transiciones fiables,
// usa las frecuencias de los dígitos que siguieron a ese dígito. Si no, cae a
// frecuencia global de la posición.
function getPredictedDigits(baseNumbers, segmentIndex, numDigitsToPredict) {
  let allSegmentDigitsForAnalysis;

  if (baseNumbers.length >= 2) {
    const referenceNumberForPrediction = baseNumbers[0];
    const referenceDigit = parseInt(referenceNumberForPrediction[segmentIndex], 10);

    if (!isNaN(referenceDigit)) {
      const followingSegmentDigits = [];
      for (let i = 1; i < baseNumbers.length; i++) {
        const historicalNumDigit = parseInt(baseNumbers[i][segmentIndex], 10);
        const chronologicallyFollowingDigit = parseInt(baseNumbers[i - 1][segmentIndex], 10);
        if (!isNaN(historicalNumDigit) && !isNaN(chronologicallyFollowingDigit) &&
            historicalNumDigit === referenceDigit) {
          followingSegmentDigits.push(chronologicallyFollowingDigit);
        }
      }

      const MIN_TRANSITIONS_FOR_RELIABILITY = 5;
      if (followingSegmentDigits.length >= MIN_TRANSITIONS_FOR_RELIABILITY) {
        allSegmentDigitsForAnalysis = followingSegmentDigits;
      }
    }
  }

  if (!allSegmentDigitsForAnalysis) {
    allSegmentDigitsForAnalysis = baseNumbers
      .map(numStr => parseInt(numStr[segmentIndex], 10))
      .filter(digit => !isNaN(digit));
  }

  if (!allSegmentDigitsForAnalysis || allSegmentDigitsForAnalysis.length === 0) {
    return [];
  }

  return getSuggestedDigits(allSegmentDigitsForAnalysis, numDigitsToPredict);
}

function analyze(draws) {
  // Flatten: draws ya están ordenados más reciente primero.
  // Cada draw aporta sus 20 valores en el orden original de posiciones.
  const baseNumbers = draws.flatMap(d => d.values.map(v => String(v).padStart(4, '0')));

  // Conteos globales por posición (para el panel de frecuencias y entropía).
  const digits = [0, 1, 2, 3].map(p =>
    baseNumbers.map(v => Number(v[p]))
  );

  const counts = digits.map(a =>
    Array.from({ length: 10 }, (_, i) =>
      a.filter(x => x === i).length
    )
  );

  // Predicción por posición exactamente como en el motor original (cuaterno):
  // Millar → 1 dígito, Centenas → 2, Decenas → 3, Unidades → 3.
  const millares = getPredictedDigits(baseNumbers, 0, 1);
  const centenas = getPredictedDigits(baseNumbers, 1, 2);
  const decenas  = getPredictedDigits(baseNumbers, 2, 3);
  const unidades = getPredictedDigits(baseNumbers, 3, 3);

  // Generar todas las combinaciones cartesianas (hasta 1×2×3×3 = 18).
  const combinations = [];
  for (const m of (millares.length ? millares : ['0'])) {
    for (const c of (centenas.length ? centenas : ['0'])) {
      for (const d of (decenas.length ? decenas : ['0'])) {
        for (const u of (unidades.length ? unidades : ['0'])) {
          combinations.push(`${m}${c}${d}${u}`);
        }
      }
    }
  }

  // Orden numérico ascendente (mismo criterio de presentación del original).
  const sorted = [...new Set(combinations)].sort((a, b) => Number(a) - Number(b));

  // Quantum Lab muestra exactamente seis cuaternos.
  const unique = sorted.slice(0, 6);

  // Si por falta de datos hay menos de 6, rellenar con ceros no es correcto;
  // se devuelven los disponibles.
  return {
    numbers: unique,
    counts,
    entropy: counts.reduce((s, c) => s + entropy(c), 0) / 4,
    draws: draws.length,
    values: baseNumbers.length,
    predictedDigits: { millares, centenas, decenas, unidades },
    totalCombinations: sorted.length
  };
}

function render() {
  const draws = getSelected();

  if (!draws.length) {
    $('numbers').innerHTML =
      '<div class="empty">Todavía no hay datos para esta selección.</div>';

    $('ternos').textContent = '—';
    $('ambos').textContent = '—';
    $('positions').innerHTML = '';
    $('diagnostics').innerHTML = '';
    return;
  }

  const a = analyze(draws);

  $('numbers').innerHTML = a.numbers.map((n, i) =>
    `<div class="num">
      <strong>${n}</strong>
      <small>MODELO ${String(i + 1).padStart(2, '0')}</small>
    </div>`
  ).join('');

  $('ternos').textContent =
    a.numbers.map(n => n.slice(-3)).join(' · ');

  $('ambos').textContent =
    a.numbers.map(n => n.slice(-2)).join(' · ');

  const names = ['MILLAR', 'CENTENA', 'DECENA', 'UNIDAD'];

  $('positions').innerHTML = a.counts.map((c, i) => {
    const max = Math.max(...c, 1);

    const rank = c
      .map((v, d) => ({ v, d }))
      .sort((x, y) => y.v - x.v)
      .slice(0, 3)
      .map(x => x.d)
      .join(' · ');

    return `
      <div class="position-row">
        <b>${names[i]}</b>
        <div>
          <div class="bar">
            <i style="width:${Math.max(...c) / max * 100}%"></i>
          </div>
          <small class="muted">Más frecuentes: ${rank}</small>
        </div>
        <b>${max}</b>
      </div>
    `;
  }).join('');

  const pd = a.predictedDigits || {};
  $('diagnostics').innerHTML = `
    <p><b>${a.draws}</b> sorteos incluidos.</p>
    <p><b>${a.values.toLocaleString('es-AR')}</b> números de cuatro cifras procesados.</p>
    <p>Entropía posicional media:
      <b>${a.entropy.toFixed(3)} bits</b>
      (máximo teórico: 3,322).
    </p>
    <p>Motor: selectivo original (transición + frecuencia por posición).
       Millar: [${(pd.millares||[]).join(',')}] ·
       Centena: [${(pd.centenas||[]).join(',')}] ·
       Decena: [${(pd.decenas||[]).join(',')}] ·
       Unidad: [${(pd.unidades||[]).join(',')}].
       Combinaciones generadas: ${a.totalCombinations || 0} → se muestran las 6 primeras ordenadas.</p>
    <p>Resultados exploratorios. No hay evidencia de capacidad predictiva frente al azar hasta completar backtesting.</p>
  `;
}

$('history').addEventListener('click', loadHistory);

$('generate').addEventListener('click', () => {
  if (!rawDraws.length) {
    loadHistory();
  } else {
    render();
  }
});

$('turn').addEventListener('change', render);
$('window').addEventListener('change', render);
