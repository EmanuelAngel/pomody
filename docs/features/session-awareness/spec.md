# Especificación Técnica: Conciencia de Sesión

> Qué se construye y cómo se integra. El **por qué** de cada decisión está en [`decisions.md`](./decisions.md).

---

## 1. Problema

Pomody tiene dos formas de correr el timer: foco libre y una **sesión** (un `SessionPlan` activo, creado desde Planning). La pantalla del timer no distingue una de otra: el usuario puede creer que está dentro de una sesión planificada cuando no lo está.

## 2. Indicador de sesión

Un chip bajo los circulitos de ronda, dentro del arco del timer: **«Sesión · bloque 2/4»**.

| Condición                                 | Chip |
| ----------------------------------------- | ---- |
| Hay una sesión activa (`isSessionActive`) | Sí   |
| No hay plan                               | No   |
| El plan se completó                       | No   |
| Mini-Player                               | No   |

- No existe un estado «Foco libre» ni «Sesión completada»: el chip está o no está.
- `N/M` cuenta **bloques de foco**. Un plan lista sus descansos como bloques propios (4 focos son 7 bloques), pero el usuario piensa en focos. `N` es el foco en curso, o el que acaba de terminar mientras la sesión está en el descanso que le sigue.
- La fila del chip tiene alto fijo y siempre está reservada: el reloj no se mueve al empezar o terminar una sesión.

### Arquitectura

```text
src/lib/
├── state/planning.svelte.ts                    # sessionProgress: { current, total } | null
├── components/timer/timer-display.svelte       # prop `session`, chip con shadcn-svelte Badge
├── components/timer/timer.svelte               # pasa planningState.sessionProgress
└── messages/{en,es}.json                       # timer_session_chip
```

`sessionProgress` es `null` salvo mientras `isSessionActive`; el componente no decide nada, dibuja o no según la prop.
