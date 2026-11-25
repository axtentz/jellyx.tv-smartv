# Matriz de Paridad: Jellyx.tv v0.1.7 -> `jellyx-smarttv`

Estado inicial de certificación 1:1 por fase (`⬜ Pendiente` -> `✅ Certificado`).

| Fase | Módulo / Capacidad | Referencia Jellyx v0.1.7 | Target `jellyx-smarttv` | Criterio de Paridad & Golden Test | Estado |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **Fase 1** | Fundaciones, Spec y Dominio Puro | `SmartSourceSelector.kt`, `PlayerEngineSelector.kt`, `SegmentResolver.kt`, `SessionEventManager.kt`, `StreamingPlatformFilter.kt`, `LatestReleasesRanker.kt`, `AppUpdateModels.kt` | `spec/`, `packages/core` | `constants.json`, `update-manifest.schema.json`, 8 fixtures golden, lógica pura ES2017 sin DOM (12 suites / 102 tests pasando, 0 refs DOM/TV) | ✅ Certificado |
| **Fase 2** | Capa Plataforma & Hardware TV | `DeviceCapabilityInspector`, `NetworkBandwidthEstimator`, almacenamiento seguro y perfiles RAM | `packages/platform` | Detección RAM (`LOW`/`MEDIUM`/`HIGH`), capacidades HDR/DV, keymaps y adaptadores Tizen/webOS/VIDAA/Browser (8 suites / 29 tests pasando) | ✅ Certificado |
| **Fase 3** | Cliente Jellyfin, Sesiones, Ratings y EPG | `JellyfinRepositoryImpl`, `RatingsRepository`, `SegmentResolver`, `SessionEventManager`, `LiveTv` | `packages/jellyfin` | Cliente REST, DeviceProfiles, WebSocket sesiones/SyncPlay, Setup failover, Ratings 7d TTL, Bandwidth probe 350ms, EPG 12h + orden canales (6 suites / 25 tests pasando) | ✅ Certificado |
| **Fase 4** | Motor de Reproducción, Watchdog y ASS/SSA | `PlayerViewModel`, `ExoPlayer`/`libmpv`, Watchdog Live/VOD | `packages/player` | AVPlay (Tizen), HTML5/MSE (webOS/VIDAA/Browser), watchdog stalls (`8s`/`18s`/`26s`) y reconexión Live (`800ms`), Next Episode (`30s`), JASSUB con límites RAM | ⬜ Pendiente |
| **Fase 5** | UI 10-Foot SolidJS & Navegación D-Pad | Compose TV (`:app:tv`, `:modes:film`, `:setup`, `:settings`) | `packages/ui` | Navegación espacial D-Pad, Home/Hero/LatestReleases, Search + 6 plataformas streaming, Detalle/Ratings, Live TV + EPG, OSD Player + modal bloqueo concurrente | ⬜ Pendiente |
| **Fase 6** | Apps Smart TV & Auto-Update | `:app:tv`, `AppUpdateRepository` | `apps/tizen`, `apps/webos`, `apps/browser-dev` | Empaquetado `.wgt` (Tizen), `.ipk` (webOS), dev server navegador, verificación manifest multiplataforma + SHA-256 | ⬜ Pendiente |
| **Fase 7** | Certificación ES2017 / Chromium 68+ & QA E2E | Suite completa Jellyx v0.1.7 | Todo el monorepo | 100% golden tests verdes, build ES2017 compatible con Chromium 68+, verificación en emuladores/TVs reales y presupuestos de memoria | ⬜ Pendiente |

