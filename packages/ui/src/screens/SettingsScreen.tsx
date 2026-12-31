import { For, Show, createSignal, onCleanup, onMount, type Component } from 'solid-js';
import { ACCENT_PALETTES, type AccentColorId } from '@jellyx/core';
import type {
  JellyfinClient,
  ServerRecord,
  SessionEventManager,
  SetupRepository,
} from '@jellyx/jellyfin';
import type {
  UiTelemetryService,
  UiTelemetryStatus,
  UiUpdaterService,
  UserPreferences,
} from '../serviceContracts';
import {
  IconArrowLeft,
  IconCheck,
  IconGauge,
  IconMoon,
  IconRotateCcw,
  IconSun,
  IconUser,
  IconX,
} from '../components/JellyxIcons';
import { performManualLogout } from '../state/appSessionActions';
import { useAppStore } from '../state/appStore';
import { defaultSpatialNav } from '../spatial/spatialNav';
import { useSpatialFocusable } from '../spatial/useSpatialFocusable';

export interface SettingsScreenProps {
  readonly setup: SetupRepository;
  readonly jellyfin?: JellyfinClient;
  readonly session?: SessionEventManager;
  readonly updater?: UiUpdaterService;
  readonly telemetry?: UiTelemetryService;
  readonly onLogout?: () => void | Promise<void>;
}

const ACCENT_LIST = Object.values(ACCENT_PALETTES);

const AUDIO_LANG_OPTIONS: ReadonlyArray<{ readonly value: string; readonly label: string }> = [
  { value: 'es', label: 'Español (es)' },
  { value: 'en', label: 'Inglés (en)' },
  { value: 'ja', label: 'Japonés (ja)' },
  { value: 'original', label: 'Original' },
];

const SUBTITLE_LANG_OPTIONS: ReadonlyArray<{ readonly value: string; readonly label: string }> = [
  { value: 'es', label: 'Español (es)' },
  { value: 'en', label: 'Inglés (en)' },
  { value: 'off', label: 'Desactivados (off)' },
];

type HomeRowPrefKey =
  | 'homeShowContinueWatching'
  | 'homeShowNextUp'
  | 'homeShowFavorites'
  | 'homeShowLatest'
  | 'homeShowLiveTv';

const HOME_ROW_TOGGLES: ReadonlyArray<{ readonly key: HomeRowPrefKey; readonly label: string }> = [
  { key: 'homeShowContinueWatching', label: 'Continuar viendo' },
  { key: 'homeShowNextUp', label: 'Siguiente episodio' },
  { key: 'homeShowFavorites', label: 'Favoritos' },
  { key: 'homeShowLatest', label: 'Últimos añadidos' },
  { key: 'homeShowLiveTv', label: 'TV en Vivo' },
];

const SEEK_INCREMENT_OPTIONS = [5, 10, 15, 30] as const;

export const SettingsScreen: Component<SettingsScreenProps> = (props) => {
  const store = useAppStore();

  const [checkingOta, setCheckingOta] = createSignal(false);
  const [otaStatus, setOtaStatus] = createSignal<string | null>(null);
  const [telemetryStatus, setTelemetryStatus] = createSignal<UiTelemetryStatus | null>(null);
  const [sendingDebugReport, setSendingDebugReport] = createSignal(false);
  const [debugReportResult, setDebugReportResult] = createSignal<{
    readonly ok: boolean;
    readonly message: string;
  } | null>(null);
  const [servers, setServers] = createSignal<ServerRecord[]>([]);
  const [currentServerId, setCurrentServerId] = createSignal<string | null>(null);
  const [newServerUrl, setNewServerUrl] = createSignal('');
  const [serverBusy, setServerBusy] = createSignal(false);
  const [serverStatus, setServerStatus] = createSignal<string | null>(null);
  const [serverError, setServerError] = createSignal<string | null>(null);

  let newServerInputEl: HTMLInputElement | undefined;

  const loadServers = async (): Promise<void> => {
    const [list, currentId] = await Promise.all([
      props.setup.getServers().catch(() => [] as ServerRecord[]),
      props.setup.getCurrentServerId().catch(() => null),
    ]);
    setServers(Array.isArray(list) ? list : []);
    setCurrentServerId(currentId ?? null);
  };

  const syncServerRuntime = (server: ServerRecord): void => {
    props.jellyfin?.setBaseUrl(server.activeAddress);
    props.jellyfin?.setAuth(server.user?.accessToken, server.user?.id);
    if (props.session) {
      props.session.stop();
      if (server.user?.accessToken) {
        props.session.setCredentials(server.activeAddress, server.user.accessToken);
        props.session.start();
      } else {
        props.session.setCredentials(server.activeAddress, undefined);
      }
    }
    store.setSession(server, Boolean(server.isOfflinePlaceholder));
  };

  const handleUseServer = async (target: ServerRecord): Promise<void> => {
    if (serverBusy()) return;
    setServerBusy(true);
    setServerError(null);
    setServerStatus(`Conectando con ${target.name}...`);
    try {
      const selected = await props.setup.setCurrentServer(target.serverId);
      let resolved: ServerRecord | null = selected;
      try {
        resolved = await props.setup.connectWithFailover(target.serverId);
      } catch (err) {
        if (!resolved) {
          throw err;
        }
        setServerError(
          err instanceof Error
            ? `No se pudo verificar la conexión: ${err.message}`
            : 'No se pudo verificar la conexión con el servidor.',
        );
      }

      if (!resolved) {
        setServerError('No se encontró el servidor seleccionado.');
        setServerStatus(null);
        return;
      }

      syncServerRuntime(resolved);
      await loadServers();

      if (resolved.user?.accessToken) {
        void props.jellyfin?.postCapabilities().catch(() => undefined);
        setServerStatus(`Servidor activo: ${resolved.name}`);
      } else {
        setServerStatus(null);
        store.navigate({ name: 'setup' }, { replace: true });
      }
    } catch (err) {
      setServerStatus(null);
      setServerError(
        err instanceof Error ? err.message : 'No se pudo cambiar de servidor.',
      );
    } finally {
      setServerBusy(false);
    }
  };

  const handleRemoveServer = async (serverId: string): Promise<void> => {
    if (serverBusy()) return;
    setServerBusy(true);
    setServerError(null);
    setServerStatus(null);
    try {
      const wasCurrent = currentServerId() === serverId;
      await props.setup.removeServer(serverId);
      await loadServers();
      if (wasCurrent) {
        const next = await props.setup.getCurrentServer().catch(() => null);
        if (next) {
          syncServerRuntime(next);
          if (next.user?.accessToken) {
            setServerStatus(`Servidor activo: ${next.name}`);
          } else {
            store.navigate({ name: 'setup' }, { replace: true });
          }
        } else {
          props.session?.stop();
          props.jellyfin?.setAuth(undefined);
          store.clearSession();
        }
      } else {
        setServerStatus('Servidor eliminado.');
      }
    } catch (err) {
      setServerError(
        err instanceof Error ? err.message : 'No se pudo eliminar el servidor.',
      );
    } finally {
      setServerBusy(false);
    }
  };

  const handleAddServer = async (): Promise<void> => {
    if (serverBusy()) return;
    const url = newServerUrl().trim();
    if (!url) {
      setServerError('Ingresa la URL del servidor Jellyfin.');
      return;
    }
    setServerBusy(true);
    setServerError(null);
    setServerStatus('Añadiendo servidor...');
    try {
      const previousServer = await props.setup.getCurrentServer().catch(() => null);
      const added = await props.setup.addServer(url);
      setNewServerUrl('');
      if (
        !added.user?.accessToken &&
        previousServer &&
        previousServer.serverId !== added.serverId &&
        previousServer.user?.accessToken
      ) {
        await props.setup.setCurrentServer(previousServer.serverId).catch(() => null);
        syncServerRuntime(previousServer);
      } else {
        syncServerRuntime(added);
      }
      await loadServers();
      setServerStatus(
        added.user?.accessToken
          ? `Servidor añadido: ${added.name}`
          : `Servidor añadido (${added.name}). Pulsa "Usar" para iniciar sesión.`,
      );
    } catch (err) {
      setServerStatus(null);
      setServerError(
        err instanceof Error ? err.message : 'No se pudo conectar con el servidor.',
      );
    } finally {
      setServerBusy(false);
    }
  };

  const newServerField = useSpatialFocusable({
    id: 'settings-server-add-input',
    group: 'settings-servers-add',
    onSelect: () => newServerInputEl?.focus(),
  });

  const addServerBtn = useSpatialFocusable({
    id: 'settings-server-add-btn',
    group: 'settings-servers-add',
    disabled: () => serverBusy(),
    onSelect: () => void handleAddServer(),
  });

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
      const info = await props.updater.checkForUpdate({ force: true });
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

  const handleSendDebugReport = async (): Promise<void> => {
    if (!props.telemetry || sendingDebugReport()) return;
    setSendingDebugReport(true);
    setDebugReportResult(null);
    try {
      const result = await props.telemetry.sendManualReport();
      setDebugReportResult({ ok: result.ok, message: result.message });
      const nextStatus = await props.telemetry.getStatus().catch(() => null);
      if (nextStatus) setTelemetryStatus(nextStatus);
    } catch (err) {
      setDebugReportResult({
        ok: false,
        message:
          err instanceof Error
            ? err.message
            : 'No se pudo enviar el reporte debug.',
      });
    } finally {
      setSendingDebugReport(false);
    }
  };

  const debugReportBtn = useSpatialFocusable({
    id: 'settings-send-debug-report',
    group: 'settings-telemetry',
    disabled: () => sendingDebugReport(),
    onSelect: () => void handleSendDebugReport(),
  });

  const switchAccountBtn = useSpatialFocusable({
    id: 'settings-switch-account',
    group: 'settings-actions',
    onSelect: async () => {
      props.session?.stop();
      props.jellyfin?.setAuth(undefined);
      await props.setup.clearUserCredentials?.().catch(() => undefined);
      await props.onLogout?.();
      store.clearSession();
    },
  });

  const autoSkipIntroBtn = useSpatialFocusable({
    id: 'settings-autoskip-intro',
    group: 'settings-playback',
    onSelect: () =>
      store.setPreference('autoSkipIntro', !store.state.preferences.autoSkipIntro),
  });

  const autoSkipOutroBtn = useSpatialFocusable({
    id: 'settings-autoskip-outro',
    group: 'settings-playback',
    onSelect: () =>
      store.setPreference('autoSkipOutro', !store.state.preferences.autoSkipOutro),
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

  const hydrateSessionIfMissing = async (): Promise<void> => {
    if (store.state.session.userName) return;
    const server = await props.setup.getCurrentServer().catch(() => null);
    if (!server) return;

    store.setSession(server, Boolean(server.isOfflinePlaceholder));

    if (
      server.user?.accessToken &&
      (!server.user.name || server.user.name.trim().length === 0)
    ) {
      let resolvedName: string | null = null;
      const client = props.jellyfin as
        | (JellyfinClient & { getCurrentUser?: () => Promise<{ Name?: string } | null> })
        | undefined;
      if (client && typeof client.getCurrentUser === 'function') {
        const me = await client.getCurrentUser().catch(() => null);
        if (me?.Name && me.Name.trim().length > 0) {
          resolvedName = me.Name.trim();
        }
      } else if (typeof fetch === 'function' && server.activeAddress) {
        try {
          const normalized = server.activeAddress.replace(/\/+$/, '');
          const res = await fetch(`${normalized}/Users/Me`, {
            headers: {
              'X-Emby-Token': server.user.accessToken,
              Accept: 'application/json',
            },
          });
          if (res.ok) {
            const data = (await res.json()) as { Name?: unknown };
            if (typeof data.Name === 'string' && data.Name.trim().length > 0) {
              resolvedName = data.Name.trim();
            }
          }
        } catch {
          // ignore network errors
        }
      }

      if (resolvedName) {
        store.setSession(
          {
            ...server,
            user: {
              ...server.user,
              name: resolvedName,
            },
          },
          Boolean(server.isOfflinePlaceholder),
        );
      }
    }
  };

  onMount(() => {
    void hydrateSessionIfMissing();
    void loadServers();
    if (props.telemetry?.isEnabled()) {
      void props.telemetry
        .getStatus()
        .then((status) => setTelemetryStatus(status))
        .catch(() => undefined);
    }
    defaultSpatialNav.focusById('settings-theme-dark', { syncDom: true });
    const timer = setTimeout(() => {
      if (!defaultSpatialNav.getFocusedId()) {
        defaultSpatialNav.focusById('settings-theme-dark', { syncDom: true });
      }
    }, 60);
    onCleanup(() => clearTimeout(timer));
  });

  const prefs = (): UserPreferences => store.state.preferences;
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
            <span class="jx-icon-inline">
              <IconArrowLeft size={16} />
              Volver
            </span>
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
              class={`jx-platform-chip ${store.state.themeMode === 'dark' ? 'jx-platform-chip--active' : ''
                } ${themeDarkBtn.isFocused() ? 'jx-platform-chip--focused' : ''}`}
              onMouseEnter={themeDarkBtn.onMouseEnter}
              onClick={themeDarkBtn.onClick}
            >
              <span class="jx-icon-inline">
                <IconMoon size={16} />
                Oscuro OLED (#05070A)
              </span>
            </button>
            <button
              ref={themeLightBtn.setRef}
              type="button"
              class={`jx-platform-chip ${store.state.themeMode === 'light' ? 'jx-platform-chip--active' : ''
                } ${themeLightBtn.isFocused() ? 'jx-platform-chip--focused' : ''}`}
              onMouseEnter={themeLightBtn.onMouseEnter}
              onClick={themeLightBtn.onClick}
            >
              <span class="jx-icon-inline">
                <IconSun size={16} />
                Claro Alto Contraste
              </span>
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
                    class={`jx-platform-chip ${isSelected() ? 'jx-platform-chip--active' : ''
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
              class={`jx-platform-chip ${store.state.subtitleAssMode === 'auto' ? 'jx-platform-chip--active' : ''
                } ${assAutoBtn.isFocused() ? 'jx-platform-chip--focused' : ''}`}
              onMouseEnter={assAutoBtn.onMouseEnter}
              onClick={assAutoBtn.onClick}
            >
              <span class="jx-icon-inline">
                <IconGauge size={16} />
                Automático (JASSUB / Perfil RAM)
              </span>
            </button>
            <button
              ref={assLiteBtn.setRef}
              type="button"
              class={`jx-platform-chip ${store.state.subtitleAssMode === 'vtt_lite' ? 'jx-platform-chip--active' : ''
                } ${assLiteBtn.isFocused() ? 'jx-platform-chip--focused' : ''}`}
              onMouseEnter={assLiteBtn.onMouseEnter}
              onClick={assLiteBtn.onClick}
            >
              VTT Lite (Máxima fluidez)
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

        {/* Preferred Audio & Subtitle Languages */}
        <section
          style={{
            padding: '20px',
            'border-radius': '14px',
            'background-color': 'var(--jx-surface-container)',
            border: '1px solid var(--jx-outline-variant)',
          }}
        >
          <h2 style={{ margin: '0 0 12px 0', 'font-size': '18px' }}>
            Idioma de Audio y Subtítulos
          </h2>
          <div
            style={{
              'font-size': '13px',
              'font-weight': '700',
              color: 'var(--jx-on-surface-variant)',
              'margin-bottom': '8px',
            }}
          >
            Audio preferido
          </div>
          <div style={{ display: 'flex', 'flex-wrap': 'wrap', 'margin-bottom': '12px' }}>
            <For each={AUDIO_LANG_OPTIONS}>
              {(opt) => {
                const audioChip = useSpatialFocusable({
                  id: `settings-audio-${opt.value}`,
                  group: 'settings-audio-lang',
                  onSelect: () =>
                    store.setPreference('preferredAudioLanguage', opt.value),
                });
                const isSelected = () =>
                  prefs().preferredAudioLanguage === opt.value ||
                  (opt.value === 'original' && !prefs().preferredAudioLanguage);
                return (
                  <button
                    ref={audioChip.setRef}
                    type="button"
                    class={`jx-platform-chip ${isSelected() ? 'jx-platform-chip--active' : ''
                      } ${audioChip.isFocused() ? 'jx-platform-chip--focused' : ''}`}
                    style={{ 'margin-bottom': '8px' }}
                    onMouseEnter={audioChip.onMouseEnter}
                    onClick={audioChip.onClick}
                  >
                    {opt.label}
                  </button>
                );
              }}
            </For>
          </div>

          <div
            style={{
              'font-size': '13px',
              'font-weight': '700',
              color: 'var(--jx-on-surface-variant)',
              'margin-bottom': '8px',
            }}
          >
            Subtítulos preferidos
          </div>
          <div style={{ display: 'flex', 'flex-wrap': 'wrap' }}>
            <For each={SUBTITLE_LANG_OPTIONS}>
              {(opt) => {
                const subChip = useSpatialFocusable({
                  id: `settings-sub-${opt.value}`,
                  group: 'settings-sub-lang',
                  onSelect: () =>
                    store.setPreference('preferredSubtitleLanguage', opt.value),
                });
                const isSelected = () =>
                  prefs().preferredSubtitleLanguage === opt.value ||
                  (opt.value === 'off' && !prefs().preferredSubtitleLanguage);
                return (
                  <button
                    ref={subChip.setRef}
                    type="button"
                    class={`jx-platform-chip ${isSelected() ? 'jx-platform-chip--active' : ''
                      } ${subChip.isFocused() ? 'jx-platform-chip--focused' : ''}`}
                    style={{ 'margin-bottom': '8px' }}
                    onMouseEnter={subChip.onMouseEnter}
                    onClick={subChip.onClick}
                  >
                    {opt.label}
                  </button>
                );
              }}
            </For>
          </div>
        </section>

        {/* Playback Seek & Auto-Skip */}
        <section
          style={{
            padding: '20px',
            'border-radius': '14px',
            'background-color': 'var(--jx-surface-container)',
            border: '1px solid var(--jx-outline-variant)',
          }}
        >
          <h2 style={{ margin: '0 0 12px 0', 'font-size': '18px' }}>
            Reproducción y Salto Automático
          </h2>
          <div
            style={{
              'font-size': '13px',
              'font-weight': '700',
              color: 'var(--jx-on-surface-variant)',
              'margin-bottom': '8px',
            }}
          >
            Incremento de avance / retroceso
          </div>
          <div style={{ display: 'flex', 'flex-wrap': 'wrap', 'margin-bottom': '12px' }}>
            <For each={SEEK_INCREMENT_OPTIONS}>
              {(sec) => {
                const seekChip = useSpatialFocusable({
                  id: `settings-seek-${sec}`,
                  group: 'settings-playback',
                  onSelect: () => store.setPreference('seekIncrementSec', sec),
                });
                const isSelected = () => prefs().seekIncrementSec === sec;
                return (
                  <button
                    ref={seekChip.setRef}
                    type="button"
                    class={`jx-platform-chip ${isSelected() ? 'jx-platform-chip--active' : ''
                      } ${seekChip.isFocused() ? 'jx-platform-chip--focused' : ''}`}
                    style={{ 'margin-bottom': '8px' }}
                    onMouseEnter={seekChip.onMouseEnter}
                    onClick={seekChip.onClick}
                  >
                    {sec}s
                  </button>
                );
              }}
            </For>
          </div>

          <div
            style={{
              'font-size': '13px',
              'font-weight': '700',
              color: 'var(--jx-on-surface-variant)',
              'margin-bottom': '8px',
            }}
          >
            Salto automático de capítulos
          </div>
          <div style={{ display: 'flex', 'flex-wrap': 'wrap' }}>
            <button
              ref={autoSkipIntroBtn.setRef}
              type="button"
              class={`jx-platform-chip ${prefs().autoSkipIntro ? 'jx-platform-chip--active' : ''
                } ${autoSkipIntroBtn.isFocused() ? 'jx-platform-chip--focused' : ''}`}
              style={{ 'margin-bottom': '8px' }}
              onMouseEnter={autoSkipIntroBtn.onMouseEnter}
              onClick={autoSkipIntroBtn.onClick}
            >
              Saltar Intro: {prefs().autoSkipIntro ? 'Sí' : 'No'}
            </button>
            <button
              ref={autoSkipOutroBtn.setRef}
              type="button"
              class={`jx-platform-chip ${prefs().autoSkipOutro ? 'jx-platform-chip--active' : ''
                } ${autoSkipOutroBtn.isFocused() ? 'jx-platform-chip--focused' : ''}`}
              style={{ 'margin-bottom': '8px' }}
              onMouseEnter={autoSkipOutroBtn.onMouseEnter}
              onClick={autoSkipOutroBtn.onClick}
            >
              Saltar Outro / Créditos: {prefs().autoSkipOutro ? 'Sí' : 'No'}
            </button>
          </div>
        </section>

        {/* Home Screen Rows */}
        <section
          style={{
            padding: '20px',
            'border-radius': '14px',
            'background-color': 'var(--jx-surface-container)',
            border: '1px solid var(--jx-outline-variant)',
          }}
        >
          <h2 style={{ margin: '0 0 12px 0', 'font-size': '18px' }}>
            Filas visibles en Inicio
          </h2>
          <p
            style={{
              margin: '0 0 12px 0',
              'font-size': '13px',
              color: 'var(--jx-on-surface-variant)',
            }}
          >
            Activa o desactiva las secciones que aparecen en la pantalla principal.
          </p>
          <div style={{ display: 'flex', 'flex-wrap': 'wrap' }}>
            <For each={HOME_ROW_TOGGLES}>
              {(row) => {
                const rowToggle = useSpatialFocusable({
                  id: `settings-home-row-${row.key}`,
                  group: 'settings-home-rows',
                  onSelect: () => store.setPreference(row.key, !prefs()[row.key]),
                });
                const isEnabled = () => prefs()[row.key];
                return (
                  <button
                    ref={rowToggle.setRef}
                    type="button"
                    class={`jx-platform-chip ${isEnabled() ? 'jx-platform-chip--active' : ''
                      } ${rowToggle.isFocused() ? 'jx-platform-chip--focused' : ''}`}
                    style={{ 'margin-bottom': '8px' }}
                    onMouseEnter={rowToggle.onMouseEnter}
                    onClick={rowToggle.onClick}
                  >
                    <span class="jx-icon-inline">
                      {isEnabled() ? <IconCheck size={14} /> : <IconX size={14} />}
                      {row.label}
                    </span>
                  </button>
                );
              }}
            </For>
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

        {/* Saved Servers */}
        <section
          style={{
            padding: '20px',
            'border-radius': '14px',
            'background-color': 'var(--jx-surface-container)',
            border: '1px solid var(--jx-outline-variant)',
            'grid-column': '1 / -1',
          }}
        >
          <h2 style={{ margin: '0 0 12px 0', 'font-size': '18px' }}>
            Servidores guardados
          </h2>

          <Show
            when={servers().length > 0}
            fallback={
              <div
                style={{
                  'font-size': '13px',
                  color: 'var(--jx-on-surface-variant)',
                  'margin-bottom': '14px',
                }}
              >
                No hay servidores guardados todavía.
              </div>
            }
          >
            <div style={{ 'margin-bottom': '14px' }}>
              <For each={servers()}>
                {(srv) => {
                  const isActive = () => srv.serverId === currentServerId();
                  const useBtn = useSpatialFocusable({
                    id: `settings-server-use-${srv.serverId}`,
                    group: 'settings-servers',
                    disabled: () => serverBusy(),
                    onSelect: () => void handleUseServer(srv),
                  });
                  const removeBtn = useSpatialFocusable({
                    id: `settings-server-remove-${srv.serverId}`,
                    group: 'settings-servers',
                    disabled: () => serverBusy(),
                    onSelect: () => void handleRemoveServer(srv.serverId),
                  });
                  return (
                    <div
                      style={{
                        display: 'flex',
                        'align-items': 'center',
                        'justify-content': 'space-between',
                        'flex-wrap': 'wrap',
                        padding: '12px 14px',
                        'margin-bottom': '8px',
                        'border-radius': '10px',
                        'background-color': 'var(--jx-surface-container-low)',
                        border: isActive()
                          ? '1px solid var(--jx-primary)'
                          : '1px solid var(--jx-outline-variant)',
                      }}
                    >
                      <div style={{ 'margin-right': '14px', 'min-width': '220px', flex: 1 }}>
                        <div style={{ display: 'flex', 'align-items': 'center', 'margin-bottom': '4px' }}>
                          <strong style={{ 'font-size': '15px', 'margin-right': '10px' }}>
                            {srv.name}
                          </strong>
                          <Show when={isActive()}>
                            <span
                              class="jx-icon-inline"
                              style={{
                                padding: '2px 8px',
                                'border-radius': '999px',
                                'font-size': '11px',
                                'font-weight': '700',
                                'background-color': 'var(--jx-primary-container)',
                                color: 'var(--jx-on-primary-container)',
                              }}
                            >
                              <IconCheck size={12} />
                              Activo
                            </span>
                          </Show>
                        </div>
                        <div
                          style={{
                            'font-size': '13px',
                            color: 'var(--jx-on-surface-variant)',
                            'word-break': 'break-all',
                          }}
                        >
                          {srv.activeAddress}
                        </div>
                        <Show when={srv.user?.name}>
                          {(userName) => (
                            <div
                              class="jx-icon-inline"
                              style={{
                                'margin-top': '4px',
                                'font-size': '12px',
                                color: 'var(--jx-on-surface-variant)',
                              }}
                            >
                              <IconUser size={13} />
                              <span>{userName()}</span>
                            </div>
                          )}
                        </Show>
                      </div>

                      <div style={{ display: 'flex', 'align-items': 'center', 'margin-top': '6px' }}>
                        <button
                          ref={useBtn.setRef}
                          type="button"
                          class={`jx-platform-chip ${
                            isActive() ? 'jx-platform-chip--active' : ''
                          } ${useBtn.isFocused() ? 'jx-platform-chip--focused' : ''}`}
                          onMouseEnter={useBtn.onMouseEnter}
                          onClick={useBtn.onClick}
                        >
                          <span class="jx-icon-inline">
                            {isActive() ? <IconRotateCcw size={14} /> : <IconCheck size={14} />}
                            Usar
                          </span>
                        </button>
                        <button
                          ref={removeBtn.setRef}
                          type="button"
                          class={`jx-platform-chip ${
                            removeBtn.isFocused() ? 'jx-platform-chip--focused' : ''
                          }`}
                          style={{ 'margin-right': 0 }}
                          onMouseEnter={removeBtn.onMouseEnter}
                          onClick={removeBtn.onClick}
                        >
                          <span class="jx-icon-inline">
                            <IconX size={14} />
                            Eliminar
                          </span>
                        </button>
                      </div>
                    </div>
                  );
                }}
              </For>
            </div>
          </Show>

          <div style={{ display: 'flex', 'align-items': 'center', 'flex-wrap': 'wrap' }}>
            <input
              ref={(el) => {
                newServerInputEl = el;
                newServerField.setRef(el);
              }}
              type="url"
              class={`jx-input ${newServerField.isFocused() ? 'jx-input--focused' : ''}`}
              style={{ flex: 1, 'min-width': '240px', 'margin-right': '10px', 'margin-bottom': '6px' }}
              placeholder="https://otro-servidor.tudominio.com"
              value={newServerUrl()}
              onInput={(e) => setNewServerUrl(e.currentTarget.value)}
              onMouseEnter={newServerField.onMouseEnter}
            />
            <button
              ref={addServerBtn.setRef}
              type="button"
              class={`jx-btn ${addServerBtn.isFocused() ? 'jx-btn--focused' : ''}`}
              style={{ 'margin-bottom': '6px', 'white-space': 'nowrap' }}
              onMouseEnter={addServerBtn.onMouseEnter}
              onClick={addServerBtn.onClick}
            >
              Añadir
            </button>
          </div>

          <Show when={serverError()}>
            {(msg) => (
              <div
                style={{
                  'margin-top': '8px',
                  'font-size': '13px',
                  color: 'var(--jx-error)',
                  'font-weight': '600',
                }}
              >
                {msg()}
              </div>
            )}
          </Show>
          <Show when={serverStatus()}>
            {(msg) => (
              <div
                style={{
                  'margin-top': '8px',
                  'font-size': '13px',
                  color: 'var(--jx-primary)',
                  'font-weight': '600',
                }}
              >
                {msg()}
              </div>
            )}
          </Show>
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

        {/* OCI Debug Telemetry Diagnostics */}
        <Show when={props.telemetry?.isEnabled()}>
          <section
            style={{
              padding: '20px',
              'border-radius': '14px',
              'background-color': 'var(--jx-surface-container)',
              border: '1px solid var(--jx-outline-variant)',
            }}
          >
            <h2 style={{ margin: '0 0 10px 0', 'font-size': '18px' }}>
              Diagnóstico Debug (OCI)
            </h2>
            <div
              style={{
                'font-size': '13px',
                'line-height': '1.6',
                color: 'var(--jx-on-surface-variant)',
                'margin-bottom': '14px',
              }}
            >
              <div>
                Estado:{' '}
                <strong style={{ color: 'var(--jx-on-surface)' }}>
                  {telemetryStatus()
                    ? telemetryStatus()!.enabled
                      ? 'Activo'
                      : 'Inactivo'
                    : 'Comprobando...'}
                </strong>
              </div>
              <Show when={telemetryStatus()?.endpoint}>
                {(endpoint) => (
                  <div style={{ 'word-break': 'break-all' }}>
                    Endpoint: <strong style={{ color: 'var(--jx-on-surface)' }}>{endpoint()}</strong>
                  </div>
                )}
              </Show>
              <Show when={telemetryStatus()?.lastSentAt}>
                {(lastSentAt) => (
                  <div>
                    Último envío: <strong style={{ color: 'var(--jx-on-surface)' }}>{lastSentAt()}</strong>
                  </div>
                )}
              </Show>
              <Show when={telemetryStatus()?.lastError}>
                {(lastErr) => (
                  <div style={{ color: 'var(--jx-error)' }}>
                    Último error: {lastErr()}
                  </div>
                )}
              </Show>
            </div>
            <div style={{ display: 'flex', 'align-items': 'center', 'flex-wrap': 'wrap' }}>
              <button
                ref={debugReportBtn.setRef}
                type="button"
                data-testid="settings-send-debug-report"
                class={`jx-btn ${debugReportBtn.isFocused() ? 'jx-btn--focused' : ''}`}
                disabled={sendingDebugReport()}
                onMouseEnter={debugReportBtn.onMouseEnter}
                onClick={debugReportBtn.onClick}
              >
                {sendingDebugReport() ? 'Enviando reporte...' : 'Enviar reporte debug'}
              </button>
              <Show when={debugReportResult()}>
                {(res) => (
                  <span
                    data-testid="settings-debug-report-result"
                    style={{
                      'margin-left': '14px',
                      'margin-top': '6px',
                      'font-size': '13px',
                      'font-weight': '600',
                      color: res().ok ? 'var(--jx-primary)' : 'var(--jx-error)',
                      'word-break': 'break-word',
                    }}
                  >
                    {res().message}
                  </span>
                )}
              </Show>
            </div>
          </section>
        </Show>
      </div>

      {/* OTA & Session Actions */}
      <div
        style={{
          display: 'flex',
          'align-items': 'center',
          'flex-wrap': 'wrap',
          'margin-top': '22px',
        }}
      >
        <button
          ref={otaCheckBtn.setRef}
          type="button"
          class={`jx-btn jx-btn--primary ${otaCheckBtn.isFocused() ? 'jx-btn--focused' : ''}`}
          style={{ 'margin-right': '14px', 'margin-bottom': '10px' }}
          onMouseEnter={otaCheckBtn.onMouseEnter}
          onClick={otaCheckBtn.onClick}
        >
          <span class="jx-icon-inline">
            <IconRotateCcw size={15} />
            {checkingOta() ? 'Comprobando...' : 'Buscar actualizaciones OTA'}
          </span>
        </button>

        <button
          ref={switchAccountBtn.setRef}
          type="button"
          class={`jx-btn ${switchAccountBtn.isFocused() ? 'jx-btn--focused' : ''}`}
          style={{ 'margin-right': '14px', 'margin-bottom': '10px' }}
          onMouseEnter={switchAccountBtn.onMouseEnter}
          onClick={switchAccountBtn.onClick}
        >
          Cambiar usuario / servidor
        </button>

        <button
          ref={logoutBtn.setRef}
          type="button"
          class={`jx-btn ${logoutBtn.isFocused() ? 'jx-btn--focused' : ''}`}
          style={{ 'margin-bottom': '10px' }}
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
                'margin-bottom': '10px',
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
