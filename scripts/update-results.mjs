/**
 * Script de actualización diaria para GitHub Actions.
 * Consulta la fuente disponible, valida y escribe en data/results/YYYY-MM.json
 * Nunca inventa datos. Si falla la fuente, sale sin escribir.
 */
import { readFileSync, writeFileSync, existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";

const SOURCE = "https://numerosenvivo.com.ar/api/datos/quiniela/ciudad.json";
const TURN_MAP = {
  PREVIA: "PREVIA", "PREVI A": "PREVIA", "LA PREVIA": "PREVIA",
  PRIMERA: "PRIMERA", MATUTINA: "MATUTINA",
  VESPERTINA: "VESPERTINA", NOCTURNA: "NOCTURNA",
  Previa: "PREVIA", Primera: "PRIMERA", Matutina: "MATUTINA",
  Vespertina: "VESPERTINA", Nocturna: "NOCTURNA"
};
const TURN_ORDER = { PREVIA: 1, PRIMERA: 2, MATUTINA: 3, VESPERTINA: 4, NOCTURNA: 5 };

function pad4(n) { return String(n).padStart(4, "0"); }
function normalizeTurn(t) {
  if (!t) return null;
  const k = String(t).trim();
  return TURN_MAP[k] || TURN_MAP[k.toUpperCase()] || null;
}

async function main() {
  const forceDate = process.env.FORCE_DATE || "";
  console.log("Iniciando update-results. Force:", forceDate || "ninguno");

  let payload;
  try {
    const res = await fetch(SOURCE, {
      headers: { "user-agent": "QUANTUM-LAB-BOT/1.0", accept: "application/json" },
      signal: AbortSignal.timeout(25000)
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    payload = await res.json();
  } catch (e) {
    console.error("Fuente no disponible:", e.message);
    process.exit(0); // no fallar el workflow
  }

  const records = Array.isArray(payload.records) ? payload.records : [];
  if (!records.length) {
    console.log("Sin records en fuente.");
    process.exit(0);
  }

  const grouped = new Map();
  for (const r of records) {
    const fecha = String(r.fecha || "").trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(fecha)) continue;
    if (forceDate && fecha !== forceDate) continue;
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

  const byMonth = new Map();
  const nowIso = new Date().toISOString();

  for (const item of grouped.values()) {
    if (!item.values.every(v => v !== null && /^\d{4}$/.test(v))) continue;
    const monthKey = item.date.slice(0, 7); // YYYY-MM
    if (!byMonth.has(monthKey)) byMonth.set(monthKey, []);
    byMonth.get(monthKey).push({
      id: Number(item.date.replace(/-/g, "")) * 10 + (TURN_ORDER[item.turn] || 0),
      date: item.date,
      turn: item.turn,
      values: item.values,
      source: "numerosenvivo",
      recordedAt: nowIso
    });
  }

  const dataDir = join(process.cwd(), "data", "results");
  if (!existsSync(dataDir)) mkdirSync(dataDir, { recursive: true });

  let totalAdded = 0;
  for (const [month, newDraws] of byMonth) {
    const filePath = join(dataDir, `${month}.json`);
    let existing = [];
    if (existsSync(filePath)) {
      try {
        existing = JSON.parse(readFileSync(filePath, "utf8"));
        if (!Array.isArray(existing)) existing = [];
      } catch { existing = []; }
    }

    const map = new Map(existing.map(d => [`${d.date}|${d.turn}`, d]));
    for (const d of newDraws) {
      const key = `${d.date}|${d.turn}`;
      if (!map.has(key)) {
        map.set(key, d);
        totalAdded++;
      }
    }

    const merged = [...map.values()].sort((a, b) =>
      b.date.localeCompare(a.date) || (TURN_ORDER[b.turn] || 0) - (TURN_ORDER[a.turn] || 0)
    );
    writeFileSync(filePath, JSON.stringify(merged, null, 2) + "\n", "utf8");
    console.log(`Mes ${month}: ${merged.length} sorteos totales`);
  }

  console.log(`Fin. Nuevos sorteos agregados: ${totalAdded}`);
}

main().catch(e => {
  console.error(e);
  process.exit(0);
});
