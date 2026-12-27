# Resultados oficiales (cabeza + 20 posiciones)

Cada archivo `YYYY-MM.json` contiene un array de sorteos del mes.

Esquema de cada objeto:
```json
{
  "id": 2026122701,
  "date": "2026-12-27",
  "turn": "PREVIA|PRIMERA|MATUTINA|VESPERTINA|NOCTURNA",
  "values": ["1234","5678", ... 20 strings de 4 dígitos],
  "source": "oficial|manual|numerosenvivo",
  "recordedAt": "2026-12-27T14:30:00-03:00"
}
```

Regla: nunca se sobrescribe un sorteo ya existente con la misma clave `date|turn`.
Solo se agrega o se corrige vía carga manual con confirmación.