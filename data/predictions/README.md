# Predicciones con timestamp previo al sorteo

Archivos `YYYY-MM.json`. Cada predicción se guarda **antes** del sorteo correspondiente.

Esquema:
```json
{
  "id": "pred-2026-12-27-PREVIA-1735300000",
  "date": "2026-12-27",
  "turn": "PREVIA",
  "predictedAt": "2026-12-27T10:15:00-03:00",
  "numbers": ["0123","4567","8901","2345","6789","0124"],
  "params": {
    "mode": "soft",
    "weights": { "w20": 0.25, "w50": 0.30, "w100": 0.25, "wAll": 0.20 },
    "window": "all",
    "version": "v2.1-adaptive"
  },
  "evaluated": false,
  "hits": null
}
```