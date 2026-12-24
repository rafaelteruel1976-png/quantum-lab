# Quantum Lab — Motor híbrido

## Qué hace el motor actual

Combina tres piezas:

1. **Score frecuencia + recencia** (motor original de Quantum Lab)  
   - 62 % frecuencia histórica de la posición  
   - 28 % frecuencia en el 25 % más reciente  
   - 10 % uniforme  

2. **Transiciones** (motor de server.zip)  
   - Toma el dígito de referencia del número más reciente.  
   - Busca qué dígitos le siguieron históricamente en esa posición.  
   - Si hay ≥ 5 transiciones fiables, esos dígitos reciben un **bonus** (hasta +0.35) sobre el score anterior.  
   - Si no hay suficientes transiciones, se usa solo frecuencia + recencia.

3. **Beam search** (motor original de Quantum Lab)  
   - En cada posición se toman los 6 dígitos con mejor score híbrido.  
   - Se exploran combinaciones, se rankean por score acumulado y se eligen los **6 cuaternos** con mayor puntuación.

Salida de la interfaz (sin cambios visuales):
- 6 cuaternos rankeados  
- 6 ternos derivados (últimos 3 dígitos)  
- 6 ambos derivados (últimos 2 dígitos)

## Por qué este diseño

- El motor puro de server (producto cartesiano 1×2×3×3 ordenado numéricamente) no rankeaba y perdía sensibilidad a lo reciente.  
- El motor anterior de Quantum Lab se acercaba más en centena/decena y a veces en ternos.  
- El híbrido conserva esa capacidad de “acercarse” y, cuando hay datos de transición suficientes, refuerza los dígitos que históricamente siguieron al de referencia.

## Limitaciones

- Sigue siendo una heurística sobre frecuencias y secuencias pasadas.  
- No hay evidencia de capacidad predictiva frente al azar.  
- Un día de prueba no valida el modelo; hace falta walk-forward sobre muchos sorteos.

## Archivos modificados

- `public/app.js` — única modificación (motor + texto de diagnóstico).

HTML, CSS, Netlify functions y resto del proyecto intactos.
