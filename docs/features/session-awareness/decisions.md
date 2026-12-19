# Conciencia de Sesión — Decisiones de Diseño

> Registro de las decisiones tomadas con el usuario antes de escribir código. El **qué** está en [`spec.md`](./spec.md).

---

## 1. Objetivo

Que el usuario sepa, mirando el timer, si está dentro de una sesión planificada, y que lo avisen cuando la sesión termine.

## 2. Decisiones

| Decisión                      | Valor                                                                                     | Por qué                                                                                                                                                                                                                      |
| ----------------------------- | ----------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| «Sesión»                      | Un `SessionPlan` activo                                                                   | Es lo que el usuario confunde con foco libre. El fin de bloque ya tiene su aviso (#138).                                                                                                                                     |
| Presencia                     | El ícono solo existe con sesión activa                                                    | Pedido literal: «cuando hay una sesión activa lo diga, y si no, no». Evita un tercer y cuarto estado que explicar («Foco libre», «Completada»).                                                                              |
| Ubicación                     | Bajo los circulitos de ronda, dentro del arco                                             | Pedido del usuario. Es donde ya se mira para saber en qué ronda se está.                                                                                                                                                     |
| Contenido                     | Ícono de Planning con tooltip «Estás en una sesión»; el progreso lo llevan los circulitos | El texto del chip no convenció junto al resto de la identidad; el ícono es el mismo que identifica a Planning en la barra. El progreso ya se lee en los circulitos.                                                          |
| Qué cuenta                    | Solo bloques de foco                                                                      | Los descansos son bloques del plan, pero no es lo que el usuario siente como avance; además los circulitos de ronda ya cuentan rondas de foco.                                                                               |
| Mini-Player                   | Sin ícono                                                                                 | «El mini player ya tiene bastante información».                                                                                                                                                                              |
| Componente                    | `SimpleTooltip` (shadcn-svelte) sobre un ícono `ListChecks`, en el color del modo         | Reusa el tooltip del repo; es un botón enfocable con teclado y tiene `aria-label`.                                                                                                                                           |
| Alto de la fila               | Fijo y reservado                                                                          | Que el reloj no salte al empezar o terminar una sesión.                                                                                                                                                                      |
| Canal del aviso de fin        | Mismo canal y compuerta que el fin de bloque                                              | Pedido (S4): reusar los canales y reglas. Un solo predicado evita que los dos avisos diverjan.                                                                                                                               |
| Sonido de fin                 | Reemplaza al chime del último bloque, nunca suma uno                                      | Un solo cierre sonoro: dos chimes seguidos se leen como dos fines.                                                                                                                                                           |
| Texto del resumen             | «Hiciste N bloques de foco · duración»; parcial «Hiciste X de N»                          | Cuenta focos, no descansos, igual que los circulitos. La duración es lo que el usuario siente como trabajo.                                                                                                                  |
| Sin ajustes nuevos            | Reusa `soundEnabled` y el interruptor de Comportamiento                                   | Pedido: nada nuevo que configurar.                                                                                                                                                                                           |
| Sin «siguiente fase» al final | El aviso de sesión reemplaza al de bloque                                                 | No hay siguiente fase; decir «vuelve al foco» sería falso.                                                                                                                                                                   |
| Respuesta por evento          | `endsSession` guarda la respuesta de cada bloque al asentarlo, por identidad del evento   | Los suscriptores corren en cualquier orden. Con solo el estado posterior al avance, el descanso previo al último foco se tomaba por el fin. Por identidad y no por milisegundos: dos bloques pueden terminar en el mismo ms. |

## 3. Fuera de alcance

- La cadencia del plan se guarda como ajuste del usuario y nunca se revierte al terminar la sesión; el `pause()` del último bloque no hace nada. Va en un issue aparte.
