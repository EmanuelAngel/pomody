# Integración de Presencia (Discord RPC) — Decisiones de Diseño

> Registro de las decisiones tomadas **antes** de escribir la primera línea, en una sesión de _grilling_ (preguntas y respuestas una a una). Explica **por qué** cada cosa es como es y qué se descartó.
>
> Milestone 7, P5 del [`roadmap.md`](../../roadmap.md). Origen del ítem: propuesta 4 de [`proposals/vortex-ideas.md`](../../proposals/vortex-ideas.md). Precedente de arquitectura: [`distraction-detector/decisions.md`](../distraction-detector/decisions.md).
>
> **Estado:** implementado (pendiente de fijar el Application ID y la clave del asset del Discord Developer Portal, y completar la prueba manual en Windows). No hay `spec.md` todavía: este documento es la única fuente hasta que se escriba.

---

## 1. Objetivo

Una sola cosa: **que el usuario pueda mostrar en su perfil de Discord que está en foco o descansando**, con cuenta regresiva, sin que eso afecte nunca al temporizador ni salga de la app sin que lo haya pedido.

No es analítica. No es sincronización social. No expone nada que el usuario no haya activado.

---

## 2. Alcance

**Incluye**: puerto `IPresenceProvider` + adaptador Tauri (Windows) + `NoopPresenceProvider` (Web y el resto), un módulo Rust `presence_bridge`, dos ajustes y una línea de estado en Settings.

**Excluye, a propósito**:

- Web, Linux y macOS (el crate los soporta; quedan para después sin cambiar el puerto).
- Estados de pausa, inactivo y espera: no se muestra presencia (§3).
- Botones, imagen pequeña o assets distintos por estado.
- Textos de presencia fijos en un idioma: siguen el idioma activo de la app.
- Un tercer toggle para la cuenta regresiva.
- Un panel "Integraciones" en Settings (se justificaría con el No Molestar del SO del mismo milestone).

---

## 3. Decisiones

| Decisión                     | Valor                                                                                                                                                                                                                                                 | Por qué                                                                                                                                                                                     |
| ---------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Estados que muestran         | **Foco y descanso**, cada uno con su texto. Pausa, inactivo y espera **limpian** la presencia                                                                                                                                                         | Foco y descanso son señal real. Pausa e inactivo no le sirven a nadie, y mostrar "Descansando" por inercia mientras la app espera al usuario informaría algo falso.                         |
| Opt-in                       | **Apagada por defecto.** Toggle en Settings, visible sólo en desktop Windows. Sin ningún envío a Discord hasta activarlo                                                                                                                              | Pomody es offline-first y sin telemetría: toda salida de datos tiene que ser una decisión explícita.                                                                                        |
| Título de la tarea           | **Oculto por defecto.** Segundo toggle "Mostrar tarea en curso", apagado, que sólo aparece con la presencia activa                                                                                                                                    | El título puede ser sensible (cliente, proyecto). Sin el toggle se muestra "En foco".                                                                                                       |
| Tiempo mostrado              | **Cuenta regresiva** (`timestamps.end = blockEndsAt`). Va siempre que la presencia está activa; **no** tiene toggle propio                                                                                                                            | Es lo que el usuario ve en su timer y `blockEndsAt` ya existe. Quien activa la presencia ya aceptó mostrar su estado; la cuenta regresiva no revela más que eso.                            |
| Application ID de Discord    | **Constante en el repo**, creada por el dueño del proyecto con el nombre "Pomody" y la marca. Es público, no un secreto                                                                                                                               | Que cada usuario cree su propia app sería una barrera absurda para algo cosmético.                                                                                                          |
| Plataformas                  | **Sólo desktop Windows.** Web y el resto: `NoopPresenceProvider` y UI oculta por completo                                                                                                                                                             | Coherente con el roadmap y con el detector de dispersión.                                                                                                                                   |
| Dependencia de Rust          | **Crate `discord-rich-presence` 1.1.0** (MIT), en un hilo dedicado                                                                                                                                                                                    | Alta adopción y mantenimiento reciente. Se descarta `tauri-plugin-drpc` (GPL-3.0, sin actualizar desde abril de 2025). Antes de fijar la versión se mide el impacto en `Cargo.lock` (§5.1). |
| Cuándo se envía              | **Sólo ante un cambio real** de `(estado, modo, blockEndsAt, tarea visible)`, suscribiéndose al timer. Sin polling. Debounce de ~1 s                                                                                                                  | Discord dibuja la cuenta regresiva solo. El límite de Discord es ~1 actualización cada 15 s, y el debounce lo respeta ante saltos rápidos de bloque (skip).                                 |
| Ciclo de vida de la conexión | **El hilo y el cliente se crean sólo al activar el toggle.** Reintento con backoff creciente (5 s hasta un tope de 60 s) y sólo mientras haya algo que mostrar. Se cierra al desactivar o al salir. Si Discord falla o no está, el timer no se entera | Es la parte que protege el rendimiento: el único costo real sería reintentar en bucle cuando Discord no está abierto.                                                                       |
| Feedback de fallos           | **Línea de estado discreta en Settings** ("Conectado" / "Discord no detectado"). Sin toasts ni notificaciones                                                                                                                                         | El usuario entiende por qué no ve nada sin que la app moleste. Coherente con el criterio reciente de no tragarse errores en silencio.                                                       |
| Apariencia                   | **Imagen grande con la marca de Pomody.** Sin imagen pequeña ni botones. Textos en el idioma activo de la app (ES/EN)                                                                                                                                 | Es lo mínimo que se ve bien y evita assets por estado.                                                                                                                                      |
| Ubicación en Settings        | **`BehaviorPanel`**, debajo del detector de dispersión                                                                                                                                                                                                | Dos toggles y una línea de estado no justifican un panel nuevo. Reutiliza el patrón del detector.                                                                                           |
| Persistencia de ajustes      | `discordPresenceEnabled` y `discordPresenceShowTask`, junto al resto, en `local-settings-storage`                                                                                                                                                     | Mismo patrón que `distractionDetectorEnabled`.                                                                                                                                              |
| Documentación                | **Sólo `docs/features/discord-presence/`.** Sin `openspec/` ni `odd/`                                                                                                                                                                                 | Decisión del dueño, por ahora.                                                                                                                                                              |

### 3.1. Supuestos cerrados al redactar (confirmar)

Detalles que la sesión no preguntó y que este documento fija por defecto. Se corrigen acá si no gustan.

- **Qué tarea se muestra** (con "Mostrar tarea" activo): la tarea activa, la misma que muestra la _Task Pill_. Si no hay ninguna, se muestra "En foco" sin tarea.
- **Salida de la app:** la presencia se limpia al cerrar el hilo. Con la ventana oculta en la bandeja la presencia **continúa**, porque el timer vive en un Web Worker y no depende de la ventana.
- **Modo compacto (Mini-Player):** no afecta a la presencia.
- **Versionado:** el ítem sale como `feat(presence): ...`, y `release-please` se encarga del SemVer.

---

## 4. Alternativas descartadas

- **`tauri-plugin-drpc`**: GPL-3.0, sin mantenimiento desde abril de 2025, y agregaría una dependencia de plugin fuera de la familia fijada.
- **Named pipe propio**: el crate ya lo resuelve; reimplementarlo sólo agregaría superficie.
- **Mostrar tiempo transcurrido** en lugar de cuenta regresiva: no coincide con lo que el usuario ve en el timer.
- **Mostrar pausa como estado** (con texto "En pausa"): Discord no tiene estado de pausa, y el valor para terceros es nulo.
- **Tercer toggle para la cuenta regresiva**: ruido; no revela más que el estado ya aceptado.
- **Panel "Integraciones" nuevo**: prematuro con dos toggles.
- **Polling de estado desde el frontend**: Discord dibuja la cuenta regresiva solo; no hay nada que refrescar por segundo.

---

## 5. Riesgos y verificaciones pendientes

- **Rust sin compilar en local.** Por la regla 9 de `AGENTS.md`, el módulo `presence_bridge.rs` sólo lo compila `desktop-ci.yml`. Se mantiene chico y simple para que cualquier error aparezca en la CI y no se mezcle con la UI.
- **Dependencia de un solo mantenedor.** El crate depende de que Discord no cambie su IPC. El aislamiento detrás del puerto acota el daño.
- **Prerrequisitos fuera del código** (los hace el dueño del proyecto):
  1. Crear la aplicación "Pomody" en el Discord Developer Portal y obtener el Application ID.
  2. Subir el logo de la marca como asset de Rich Presence (clave en minúsculas).
     Sin esto el código puede escribirse, pero no probarse de punta a punta.
- **Rendimiento.** No se midió. El diseño evita el costo real (reintentos en bucle, polling). Se mide con el Administrador de tareas al terminar, con la presencia activada y desactivada.

### 5.1. Medición de la regla 8 (completada)

Medido sobre una copia desechable de `Cargo.toml` y `Cargo.lock` con `discord-rich-presence = "=1.1.0"`:

- **Paquetes nuevos:** 2 (`discord-rich-presence 1.1.0` y `uuid 0.8.2`).
- **Entradas existentes modificadas:** 0 versiones cambiadas; toda la familia Tauri permanece byte-idéntica (sólo se desambiguaron las referencias existentes a `uuid 1.27.0`).

### 5.2. Estrategia de pruebas

**Decisión deliberada del dueño del proyecto: no se escriben tests nuevos para esta feature.**

- Sí se actualizan los tests **existentes** que rompan por los ajustes nuevos (por ejemplo `local-settings-storage.test.ts` y `settings-storage.port.test.ts`).
- Antes de cada commit se corren `pnpm lint`, `pnpm check` y los tests afectados.
- El compilador de Rust es la CI de desktop.
- La verificación del hilo de Rust y de Discord es **manual**, con este checklist (Windows, Discord abierto):
  1. Con el toggle apagado: no aparece nada en el perfil de Discord.
  2. Activar el toggle e iniciar un bloque de foco: aparece "En foco" con cuenta regresiva.
  3. Pausar: la presencia desaparece. Reanudar: vuelve con el tiempo correcto.
  4. Pasar a descanso: cambia a "Descansando" con la nueva cuenta regresiva.
  5. Activar "Mostrar tarea": con una tarea activa aparece su título; sin tarea, "En foco".
  6. Cerrar Discord con la presencia activa: Settings muestra "Discord no detectado" y el timer sigue sin problemas.
  7. Abrir Discord de nuevo: se reconecta sola y la presencia vuelve.
  8. Desactivar el toggle: la presencia se limpia y el hilo se cierra.
  9. Cambiar el idioma de la app: los textos de la presencia siguen el cambio.
  10. Minimizar a la bandeja: la presencia continúa.
  11. En Web: la UI del toggle no aparece.

---

## 6. Plan de implementación

Slices chicas, cada una con su commit `feat(presence): ...`. La slice 2 es la de más riesgo (Rust sin compilar en local), por eso va antes de colgarle UI.

1. Puerto `IPresenceProvider`, modelo de actividad y `NoopPresenceProvider`.
2. `presence_bridge.rs` y el comando Tauri, con la medición de `Cargo.lock` primero (§5.1).
3. Adaptador Tauri y estado reactivo que escucha al timer.
4. Ajustes, UI en `BehaviorPanel` e i18n (ES/EN).
5. Este documento actualizado con lo que cambió, y el ítem marcado en el roadmap.

---

## 7. Deuda registrada

- **Sin tests nuevos** (§5.2): cualquier regresión de esta feature sólo la detecta la prueba manual.
- **Sin `spec.md`**: este documento hace de única fuente hasta que se escriba.
- **Íconos por estado** (descanso vs. foco): posible mejora futura, descartada por ahora.
- **Linux y macOS**: soportados por el crate, no habilitados.
