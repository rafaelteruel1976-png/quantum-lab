// Verificación programada de disponibilidad de la fuente oficial.
// No almacena datos ni genera pronósticos; el análisis se hace al solicitarlo.
export default async () => {
  try {
    const r = await fetch("https://quiniela.loteriadelaciudad.gob.ar/", {
      headers: { "user-agent":"QUANTUM-LAB/2.0" },
      signal: AbortSignal.timeout(10000)
    });
    console.log(JSON.stringify({ task:"LOTBA-source-check", status:r.status, checkedAt:new Date().toISOString() }));
  } catch (e) {
    console.error("LOTBA source check failed:", e.message);
  }
};
export const config = { schedule: "15 */4 * * *" };
