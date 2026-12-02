import { For, Show, createSignal, type Component } from 'solid-js';
import { ACCENT_PALETTES, type AccentColorId } from '@jellyx/core';
import type {
  JellyfinClient,
  SessionEventManager,
  SetupRepository,
} from '@jellyx/jellyfin';
import type { UiUpdaterService } from '../serviceContracts';
import { performManualLogout } from '../state/appSessionActions';
import { useAppStore } from '../state/appStore';
import { useSpatialFocusable } from '../spatial/useSpatialFocusable';

export interface SettingsScreenProps {
  readonly setup: SetupRepository;
  readonly jellyfin?: JellyfinClient;
  readonly session?: SessionEventManager;
  readonly updater?: UiUpdaterService;
  readonly onLogout?: () => void | Promise<void>;
}

const ACCENT_LIST = Object.values(ACCENT_PALETTES);

export const SettingsScreen: Component<SettingsScreenProps> = (props) => {
  const store = useAppStore();

  const [checkingOta, setCheckingOta] = createSignal(false);
  const [otaStatus, setOtaStatus] = createSignal<string | null>(null);

  const backBtn = useSpatialFocusable({
    id: 'settings-back-btn',
    group: 'settings-header',
    onSelect: () => store.goBack(),
  });

  const themeDarkBtn = useSpatialFocusable({
    id: 'settings-theme-dark',
    group: 'settings-theme',
    onSelect: () => store.setThemeMode('dark'),
  });

  const themeLightBtn = useSpatialFocusable({
    id: 'settings-theme-light',
    group: 'settings-theme',
    onSelect: () => store.setThemeMode('light'),
  });

  const assAutoBtn = useSpatialFocusable({
    id: 'settings-ass-auto',
    group: 'settings-subtitles',
    onSelect: () => store.setSubtitleAssMode('auto'),
  });

  const assLiteBtn = useSpatialFocusable({
    id: 'settings-ass-lite',
    group: 'settings-subtitles',
    onSelect: () => store.setSubtitleAssMode('vtt_lite'),
  });

  const handleCheckOta = async (): Promise<void> => {
    if (!props.updater) {
      setOtaStatus('Servicio OTA no configurado en esta plataforma.');
      return;
    }
    setCheckingOta(true);
    setOtaStatus('Buscando actualizaciones...');
    try {
      const info = await props.updater.checkForUpdate();
      if (info) {
        store.setUpdateInfo(info);
        setOtaStatus(`Nueva versión disponible: v${info.versionName}`);
      } else {
        setOtaStatus(
          `Tu aplicación está actualizada (v${props.updater.currentVersionName}).`,
        );
      }
    } catch (err) {
      setOtaStatus(
        err instanceof Error ? err.message : 'Error comprobando actualizaciones OTA.',
      );
    } finally {
      setCheckingOta(false);
    }
  };

  const otaCheckBtn = useSpatialFocusable({
    id: 'settings-ota-check',
    group: 'settings-actions',
    disabled: () => checkingOta(),
    onSelect: () => void handleCheckOta(),
  });

  const logoutBtn = useSpatialFocusable({
    id: 'settings-logout',
    group: 'settings-actions',
    onSelect: async () => {
      await performManualLogout({
        setup: props.setup,
        jellyfin: props.jellyfin,
        session: props.session,
        store,
        onLogout: props.onLogout,
      });
    },
  });

  const plat = () => store.state.platformState;

  return (
    <div class="jx-screen-body" style={{ padding: '28px 44px' }}>
      <div
        style={{
          display: 'flex',
          'align-items': 'center',
          'justify-content': 'space-between',
          'margin-bottom': '22px',
        }}
      >
        <div style={{ display: 'flex', 'align-items': 'center' }}>
          <button
            ref={backBtn.setRef}
            type="button"
            class={`jx-btn ${backBtn.isFocused() ? 'jx-btn--focused' : ''}`}
            style={{ 'margin-right': '16px' }}
            onMouseEnter={backBtn.onMouseEnter}
            onClick={backBtn.onClick}
          >
            ← Volver
          </button>
          <h1 style={{ margin: 0, 'font-size': '30px', 'font-weight': '900' }}>
            Ajustes de Jellyx.tv
          </h1>
        </div>
        <div style={{ 'font-size': '14px', color: 'var(--jx-on-surface-variant)' }}>
          Usuario: <strong>{store.state.session.userName ?? 'Invitado'}</strong>
        </div>
      </div>

      <div class="jx-settings-grid">
        {/* Theme & Accents */}
        <section
          style={{
            padding: '20px',
            'border-radius': '14px',
            'background-color': 'var(--jx-surface-container)',
            border: '1px solid var(--jx-outline-variant)',
          }}
        >
          <h2 style={{ margin: '0 0 12px 0', 'font-size': '18px' }}>
            Tema y Paleta de Color
          </h2>
          <div style={{ display: 'flex', 'margin-bottom': '16px' }}>
            <button
              ref={themeDarkBtn.setRef}
              type="button"
              class={`jx-platform-chip ${
                store.state.themeMode === 'dark' ? 'jx-platform-chip--active' : ''
              } ${themeDarkBtn.isFocused() ? 'jx-platform-chip--focused' : ''}`}
              onMouseEnter={themeDarkBtn.onMouseEnter}
              onClick={themeDarkBtn.onClick}
            >
              🌙 Oscuro OLED (#05070A)
            </button>
            <button
              ref={themeLightBtn.setRef}
              type="button"
              class={`jx-platform-chip ${
                store.state.themeMode === 'light' ? 'jx-platform-chip--active' : ''
              } ${themeLightBtn.isFocused() ? 'jx-platform-chip--focused' : ''}`}
              onMouseEnter={themeLightBtn.onMouseEnter}
              onClick={themeLightBtn.onClick}
            >
              ☀ Claro Alto Contraste
            </button>
          </div>

          <div
            style={{
              'font-size': '13px',
              'font-weight': '700',
              color: 'var(--jx-on-surface-variant)',
              'margin-bottom': '8px',
            }}
          >
            Color de acento (5 paletas)
          </div>
          <div style={{ display: 'flex', 'flex-wrap': 'wrap' }}>
            <For each={ACCENT_LIST}>
              {(spec) => {
                const swatch = useSpatialFocusable({
                  id: `settings-accent-${spec.id}`,
                  group: 'settings-accents',
                  onSelect: () => store.setAccent(spec.id as AccentColorId),
                });
                const isSelected = () => store.state.accent === spec.id;
                return (
                  <button
                    ref={swatch.setRef}
                    type="button"
                    class={`jx-platform-chip ${
                      isSelected() ? 'jx-platform-chip--active' : ''
                    } ${swatch.isFocused() ? 'jx-platform-chip--focused' : ''}`}
                    style={{ 'margin-bottom': '8px' }}
                    onMouseEnter={swatch.onMouseEnter}
                    onClick={swatch.onClick}
                  >
                    <span
                      style={{
                        width: '14px',
                        height: '14px',
                        'border-radius': '50%',
                        'background-color': spec.primaryDark,
                        'margin-right': '8px',
                        display: 'inline-block',
                      }}
                    />
                    <span>{spec.label}</span>
                  </button>
                );
              }}
            </For>
          </div>
        </section>

        {/* Subtitles ASS/SSA */}
        <section
          style={{
            padding: '20px',
            'border-radius': '14px',
            'background-color': 'var(--jx-surface-container)',
            border: '1px solid var(--jx-outline-variant)',
          }}
        >
          <h2 style={{ margin: '0 0 12px 0', 'font-size': '18px' }}>
            Subtítulos ASS / SSA y HDR
          </h2>
          <p
            style={{
              margin: '0 0 12px 0',
              'font-size': '14px',
              color: 'var(--jx-on-surface-variant)',
            }}
          >
            El modo automático usa JASSUB WebAssembly en TVs con ≥2 GB RAM y cambia a VTT Lite en dispositivos LOW RAM.
          </p>
          <div style={{ display: 'flex', 'flex-wrap': 'wrap', 'margin-bottom': '12px' }}>
            <button
              ref={assAutoBtn.setRef}
              type="button"
              class={`jx-platform-chip ${
                store.state.subtitleAssMode === 'auto' ? 'jx-platform-chip--active' : ''
              } ${assAutoBtn.isFocused() ? 'jx-platform-chip--focused' : ''}`}
              onMouseEnter={assAutoBtn.onMouseEnter}
              onClick={assAutoBtn.onClick}
            >
              ⚡ Automático (JASSUB / Perfil RAM)
            </button>
            <button
              ref={assLiteBtn.setRef}
              type="button"
              class={`jx-platform-chip ${
                store.state.subtitleAssMode === 'vtt_lite' ? 'jx-platform-chip--active' : ''
              } ${assLiteBtn.isFocused() ? 'jx-platform-chip--focused' : ''}`}
              onMouseEnter={assLiteBtn.onMouseEnter}
              onClick={assLiteBtn.onClick}
            >
              🪶 VTT Lite (Máxima fluidez)
            </button>
          </div>
          <div style={{ 'font-size': '13px', color: 'var(--jx-on-surface-variant)' }}>
            Color de subtítulo activo:{' '}
            <strong style={{ color: 'var(--jx-subtitle-color)' }}>
              {store.resolvedTheme().subtitleColor}{' '}
              {store.state.isHdrActive ? '(Atenuación OLED HDR)' : '(Estándar)'}
            </strong>
          </div>
        </section>

        {/* Autorun Last App Guide */}
        <section
          style={{
            padding: '20px',
            'border-radius': '14px',
            'background-color': 'var(--jx-surface-container)',
            border: '1px solid var(--jx-outline-variant)',
          }}
        >
          <h2 style={{ margin: '0 0 10px 0', 'font-size': '18px' }}>
            Autorun Last App (Samsung / LG)
          </h2>
          <p
            style={{
              margin: '0 0 8px 0',
              'font-size': '14px',
              color: 'var(--jx-on-surface-variant)',
            }}
          >
            Para iniciar Jellyx.tv automáticamente al encender tu Smart TV:
          </p>
          <ul
            style={{
              margin: 0,
              'padding-left': '20px',
              'font-size': '13px',
              color: 'var(--jx-on-surface)',
              'line-height': '1.55',
            }}
          >
            <li>
              <strong>Samsung Tizen:</strong> Ajustes → General → Funciones inteligentes →
              Activar <em>Ejecutar automáticamente la última aplicación</em>.
            </li>
            <li>
              <strong>LG webOS:</strong> Ajustes → General → Sistema → Ajustes adicionales →
              Pantalla de inicio → Activar <em>Inicio automático / Última entrada</em>.
            </li>
          </ul>
        </section>

        {/* HW / RAM / HDR Diagnostics */}
        <section
          style={{
            padding: '20px',
            'border-radius': '14px',
            'background-color': 'var(--jx-surface-container)',
            border: '1px solid var(--jx-outline-variant)',
          }}
        >
          <h2 style={{ margin: '0 0 10px 0', 'font-size': '18px' }}>
            Diagnóstico Hardware / RAM / HDR
          </h2>
          <div style={{ 'font-size': '13px', 'line-height': '1.65' }}>
            <div>
              Plataforma: <strong>{plat().displayName}</strong> ({plat().platformId})
            </div>
            <div>
              Perfil RAM: <strong>{plat().ramTier}</strong> ({plat().capabilities.totalRamMb} MB)
              · Póster WebP {plat().performanceBudget.posterWidth}px (q={plat().performanceBudget.posterQuality})
            </div>
            <div>
              Buffer MSE máx: {plat().performanceBudget.mseMaxBufferMb} MB /{' '}
              {plat().performanceBudget.mseMaxBufferSec} s · JASSUB {plat().performanceBudget.jassubCanvasHeight}p
            </div>
            <div>
              HDR:{' '}
              {[
                plat().capabilities.supportsDolbyVision ? 'Dolby Vision' : null,
                plat().capabilities.supportsHdr10Plus ? 'HDR10+' : null,
                plat().capabilities.supportsHdr10 ? 'HDR10' : null,
              ]
                .filter(Boolean)
                .join(', ') || 'SDR'}
              {' · '}HEVC 4K HW: {plat().capabilities.supports4kHevcHw ? 'Sí' : 'No'}
            </div>
          </div>
        </section>
      </div>

      {/* OTA & Session Actions */}
      <div style={{ display: 'flex', 'align-items': 'center', 'margin-top': '22px' }}>
        <button
          ref={otaCheckBtn.setRef}
          type="button"
          class={`jx-btn jx-btn--primary ${otaCheckBtn.isFocused() ? 'jx-btn--focused' : ''}`}
          onMouseEnter={otaCheckBtn.onMouseEnter}
          onClick={otaCheckBtn.onClick}
        >
          {checkingOta() ? 'Comprobando...' : '↻ Buscar actualizaciones OTA'}
        </button>

        <button
          ref={logoutBtn.setRef}
          type="button"
          class={`jx-btn ${logoutBtn.isFocused() ? 'jx-btn--focused' : ''}`}
          style={{ 'margin-left': '14px' }}
          onMouseEnter={logoutBtn.onMouseEnter}
          onClick={logoutBtn.onClick}
        >
          Cerrar sesión
        </button>

        <Show when={otaStatus()}>
          {(msg) => (
            <span
              style={{
                'margin-left': '18px',
                'font-size': '14px',
                color: 'var(--jx-primary)',
                'font-weight': '600',
              }}
            >
              {msg()}
            </span>
          )}
        </Show>
      </div>
    </div>
  );
};
