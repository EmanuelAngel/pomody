# Conciencia de Sesión — Decisiones de Diseño

> Registro de las decisiones tomadas con el usuario antes de escribir código. El **qué** está en [`spec.md`](./spec.md).

---

## 1. Objetivo

Que el usuario sepa, mirando el timer, si está dentro de una sesión planificada, y que lo avisen cuando la sesión termine.

## 2. Decisiones

| Decisión        | Valor                                         | Por qué                                                                                                                                         |
| --------------- | --------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| «Sesión»        | Un `SessionPlan` activo                       | Es lo que el usuario confunde con foco libre. El fin de bloque ya tiene su aviso (#138).                                                        |
| Presencia       | El chip solo existe con sesión activa         | Pedido literal: «cuando hay una sesión activa lo diga, y si no, no». Evita un tercer y cuarto estado que explicar («Foco libre», «Completada»). |
| Ubicación       | Bajo los circulitos de ronda, dentro del arco | Pedido del usuario. Es donde ya se mira para saber en qué ronda se está.                                                                        |
| Contenido       | `Sesión · bloque N/M`                         | El progreso responde «¿cuánto falta?» sin abrir Planning.                                                                                       |
| Qué cuenta      | Solo bloques de foco                          | Los descansos son bloques del plan, pero no es lo que el usuario siente como avance; además los circulitos de ronda ya cuentan rondas de foco.  |
| Mini-Player     | Sin chip                                      | «El mini player ya tiene bastante información».                                                                                                 |
| Componente      | `Badge` de shadcn-svelte, color del modo      | Regla del repo: ninguna marca estructural a mano.                                                                                               |
| Alto de la fila | Fijo y reservado                              | Que el reloj no salte al empezar o terminar una sesión.                                                                                         |

## 3. Fuera de alcance

- La cadencia del plan se guarda como ajuste del usuario y nunca se revierte al terminar la sesión; el `pause()` del último bloque no hace nada. Va en un issue aparte.
