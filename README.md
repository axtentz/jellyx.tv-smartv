# Jellyx Smart TV (`jellyx-smarttv`)

Port 1:1 de **Jellyx.tv v0.1.7** para Smart TVs (**Samsung Tizen**, **LG webOS**, **Hisense VIDAA**) y desarrollo en navegador.

## Arquitectura del Monorepo

- `packages/core` (`@jellyx/core`): Lógica de dominio pura en TypeScript (`ES2017`, sin dependencias del DOM ni APIs de TV).
- `packages/platform` (`@jellyx/platform`): Adaptadores de plataforma y capacidades de hardware (Tizen AVPlay, webOS Luna/HTML5, VIDAA, Browser).
- `packages/jellyfin` (`@jellyx/jellyfin`): Cliente REST/WebSocket de Jellyfin, sesión, EPG y caché local.
- `packages/player` (`@jellyx/player`): Orquestación de reproducción, watchdog, segmentos, subtítulos ASS/SSA (JASSUB) y Next Episode.
- `packages/ui` (`@jellyx/ui`): Componentes SolidJS con navegación espacial D-Pad 10-foot UI.
- `apps/tizen` (`@jellyx/app-tizen`): Empaquetado Samsung Tizen (`.wgt`).
- `apps/webos` (`@jellyx/app-webos`): Empaquetado LG webOS (`.ipk`).
- `apps/browser-dev` (`@jellyx/app-browser-dev`): Shell de desarrollo y depuración en navegador.
- `spec/`: Fuente de verdad compartida (`constants.json`, `update-manifest.schema.json`, `parity-matrix.md`, `fixtures/`).

## Scripts

```bash
npm install
npm run typecheck
npm test
npm run build
```

## Licencia

GNU General Public License v3.0 — ver [LICENSE](./LICENSE).

