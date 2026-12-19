# Especificación Técnica: Conciencia de Sesión

> Qué se construye y cómo se integra. El **por qué** de cada decisión está en [`decisions.md`](./decisions.md).

---

## 1. Problema

Pomody tiene dos formas de correr el timer: foco libre y una **sesión** (un `SessionPlan` activo, creado desde Planning). La pantalla del timer no distingue una de otra: el usuario puede creer que está dentro de una sesión planificada cuando no lo está.

## 2. Indicador de sesión

Un chip con el ícono de Planning (`ListChecks`) bajo los circulitos de ronda, dentro del arco del timer, con un tooltip **«Estás en una sesión»**; los circulitos pasan a contar los bloques de foco de la sesión, no las rondas del ciclo.

| Condición                                 | Ícono |
| ----------------------------------------- | ----- |
| Hay una sesión activa (`isSessionActive`) | Sí    |
| No hay plan                               | No    |
| El plan se completó                       | No    |
| Mini-Player                               | No    |

- No existe un estado «Foco libre» ni «Sesión completada»: el ícono está o no está.
- Con sesión activa los **circulitos cuentan los bloques de foco de la sesión** (uno por foco, hasta 24), en vez de las rondas hasta el descanso largo. Un plan lista sus descansos como bloques propios (4 focos son 7 bloques), pero el usuario piensa en focos. El foco en curso es el circulito con aro; durante el descanso que le sigue, ese foco ya figura como hecho. Pasados 10 circulitos se achican para seguir en una sola fila. Sin sesión, los circulitos siguen siendo las rondas del ciclo.
- La fila del ícono tiene alto fijo y siempre está reservada: el reloj no se mueve al empezar o terminar una sesión.

### Arquitectura

```text
src/lib/
├── state/planning.svelte.ts                    # sessionProgress: { current, total } | null
├── components/timer/timer-display.svelte       # prop `session`: circulitos por foco + ícono con SimpleTooltip
├── components/timer/timer.svelte               # pasa planningState.sessionProgress
└── messages/{en,es}.json                       # timer_session_chip
```

`sessionProgress` es `null` salvo mientras `isSessionActive`; el componente no decide nada, dibuja o no según la prop.

## 3. Aviso de fin de sesión

Cuando el último bloque del plan termina solo (no se salta), el aviso de «siguiente fase» **no** se muestra. En su lugar aparece un aviso de sesión completada:

| Caso                             | Título            | Cuerpo                                      |
| -------------------------------- | ----------------- | ------------------------------------------- |
| Todos los focos hechos (4)       | Sesión completada | Hiciste 4 bloques de foco · 1 h 40 min      |
| Todos los focos hechos (1)       | Sesión completada | Hiciste 1 bloque de foco · 25 min           |
| Plan con focos saltados (3 de 4) | Sesión completada | Hiciste 3 de 4 bloques de foco · 1 h 15 min |

- Usa los mismos canales y reglas que el aviso de fin de bloque: notificación del sistema y toast persistente, solo con la ventana desatendida, nunca con el Mini-Player (siempre encima), y con el mismo interruptor de Comportamiento.
- Cuenta focos **completados** (los saltados no suman). El tiempo es la suma de sus duraciones planificadas. Formato: «25 min», «1 h 40 min», «2 h».
- Se emite una sola vez, al completar el último bloque. Saltar el último bloque no es un fin natural: no avisa.

## 4. Sonido de fin de sesión

- Un arpegio ascendente C5 → E5 → G5 → C6, con la última nota sostenida para resolver en la octava. Es más largo que el chime de bloque.
- **Reemplaza** al chime del último bloque: nunca suenan dos. Va bajo el mismo `soundEnabled`; no hay ajustes nuevos.

### Cómo se engancha

```text
TimerState ──(evento block-completed)──┬─> PlanningState.handleTimerDomainEvent
                                       │      asienta endsSession, avanza el plan
                                       │      al terminar el último: onSessionCompleted
                                       └─> probe(endsSession) -> chime de sesión | chime de bloque

BlockNoticeState
  ├─ evento block-completed: si endsSession -> sin aviso regular
  └─ onSessionCompleted -> toast + notificación del sistema (sesión completada)
```

El orden de suscripción no importa: `endsSession` responde lo mismo antes o después de que el plan avance.

### Arquitectura (T2)

```text
src/lib/
├── domain/planning/session-summary.ts          # summarizeSession, formatSessionDuration (puro)
├── domain/ports/IAudioNotifier.ts              # notifySessionCompleted
├── adapters/audio/web-audio-notifier.ts        # arpegio de cierre, degrada sin contexto
├── state/planning.svelte.ts                    # onSessionCompleted, endsSession, probe en connectTimer
├── state/timer.svelte.ts                       # setSessionEndProbe: elige el chime
├── state/block-notice.svelte.ts                # opción `session`: aviso de sesión completada
└── messages/{en,es}.json                       # session_notice_*
```
