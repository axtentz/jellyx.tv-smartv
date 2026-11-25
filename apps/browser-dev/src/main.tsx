import { Show, createSignal } from 'solid-js';
import { render } from 'solid-js/web';
import type { BrowserPresetId } from '@jellyx/platform';
import { JellyxSmartTvApp, type AppRoute } from '@jellyx/ui';
import '../../../packages/ui/src/styles/theme.css';
import { bootstrapApp, type BootstrappedApp } from '../../shared/appBootstrap';
import { createDemoFetchFn, seedDemoServer } from './demoCatalog';

const PRESETS: ReadonlyArray<{ id: BrowserPresetId; label: string }> = [
  { id: 'default', label: 'Browser' },
  { id: 'samsung-hdr10', label: 'Samsung HDR10' },
  { id: 'lg-oled-dv', label: 'LG OLED DV' },
  { id: 'low-ram-sdr', label: 'Low RAM SDR' },
];

function readQueryFlag(name: string): string | null {
  if (typeof window === 'undefined') return null;
  const params = new URLSearchParams(window.location.search);
  return params.get(name);
}

function readInitialPreset(): BrowserPresetId {
  const raw = readQueryFlag('tvPreset');
  if (
    raw === 'samsung-hdr10' ||
    raw === 'lg-oled-dv' ||
    raw === 'low-ram-sdr' ||
    raw === 'default'
  ) {
    return raw;
  }
  return 'default';
}

function updateQueryParams(updates: Record<string, string | null>): void {
  if (typeof window === 'undefined') return;
  const url = new URL(window.location.href);
  Object.keys(updates).forEach((key) => {
    const val = updates[key];
    if (val === null || val === undefined) {
      url.searchParams.delete(key);
    } else {
      url.searchParams.set(key, val);
    }
  });
  window.location.assign(url.toString());
}

async function mountDevApp(): Promise<void> {
  const rootEl = document.getElementById('root');
  if (!rootEl) return;

  const activePreset = readInitialPreset();
  const demoMode = readQueryFlag('demo') === '1';

  const boot: BootstrappedApp = await bootstrapApp({
    platform: 'browser',
    preset: activePreset,
    fetchFn: demoMode ? createDemoFetchFn() : undefined,
    skipDefaultSeed: demoMode,
    initialRouteOverride: demoMode ? ({ name: 'home' } satisfies AppRoute) : undefined,
  });

  if (demoMode) {
    await seedDemoServer(boot.services.setup, boot.services.jellyfin);
  }

  const [barCollapsed, setBarCollapsed] = createSignal(false);

  render(
    () => (
      <div style={{ position: 'relative', width: '100%', height: '100%' }}>
        <JellyxSmartTvApp
          services={boot.services}
          initialRoute={boot.initialRoute}
          skipSplash={demoMode}
        />

        {/* Discrete dev-only preset & offline demo bar (skipped by D-Pad spatial nav) */}
        <div
          data-spatial-skip="true"
          style={{
            position: 'fixed',
            top: '8px',
            right: '10px',
            'z-index': '9999',
            display: 'flex',
            'align-items': 'center',
            'background-color': 'rgba(11, 14, 20, 0.92)',
            border: '1px solid #2B303B',
            'border-radius': '8px',
            padding: '4px 8px',
            'font-size': '11px',
            color: '#C3C6CF',
          }}
        >
          <Show when={!barCollapsed()}>
            <span style={{ 'margin-right': '8px', color: '#A4C9FE', 'font-weight': '700' }}>
              DEV
            </span>
            {PRESETS.map((p) => (
              <button
                type="button"
                tabIndex={-1}
                onClick={() =>
                  updateQueryParams({
                    tvPreset: p.id === 'default' ? null : p.id,
                  })
                }
                style={{
                  'margin-right': '4px',
                  padding: '2px 7px',
                  'border-radius': '5px',
                  border:
                    activePreset === p.id
                      ? '1px solid #A4C9FE'
                      : '1px solid #2B303B',
                  background:
                    activePreset === p.id ? '#1F4876' : 'transparent',
                  color: activePreset === p.id ? '#D3E3FF' : '#C3C6CF',
                  cursor: 'pointer',
                  'font-size': '11px',
                }}
              >
                {p.label}
              </button>
            ))}
            <button
              type="button"
              tabIndex={-1}
              onClick={() =>
                updateQueryParams({ demo: demoMode ? null : '1' })
              }
              style={{
                'margin-left': '4px',
                'margin-right': '6px',
                padding: '2px 8px',
                'border-radius': '5px',
                border: demoMode ? '1px solid #6DD58C' : '1px solid #2B303B',
                background: demoMode ? '#143D23' : 'transparent',
                color: demoMode ? '#B7F0C7' : '#C3C6CF',
                cursor: 'pointer',
                'font-size': '11px',
              }}
            >
              {demoMode ? 'Demo Offline: ON' : 'Demo Offline: OFF'}
            </button>
          </Show>
          <button
            type="button"
            tabIndex={-1}
            onClick={() => setBarCollapsed((v) => !v)}
            style={{
              padding: '2px 6px',
              'border-radius': '5px',
              border: '1px solid #2B303B',
              background: 'transparent',
              color: '#8D9199',
              cursor: 'pointer',
              'font-size': '11px',
            }}
          >
            {barCollapsed() ? 'DEV ▸' : '✕'}
          </button>
        </div>
      </div>
    ),
    rootEl,
  );
}

void mountDevApp();
