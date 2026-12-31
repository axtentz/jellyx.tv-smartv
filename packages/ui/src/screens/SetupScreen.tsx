import { Show, createSignal, onCleanup, onMount, type Component } from 'solid-js';
import { JellyfinHttpError, type JellyfinClient, type SetupRepository } from '@jellyx/jellyfin';
import { JellyxLoadingLogo } from '../components/JellyxLoadingLogo';
import { IconRotateCcw } from '../components/JellyxIcons';
import { JellyxWelcomeBanner } from '../components/JellyxWelcomeBanner';
import { useAppStore } from '../state/appStore';
import { useSpatialFocusable } from '../spatial/useSpatialFocusable';
import { defaultSpatialNav } from '../spatial/spatialNav';

export interface SetupScreenProps {
  readonly jellyfin: JellyfinClient;
  readonly setup: SetupRepository;
  readonly onAuthenticated: () => void;
}

export const SetupScreen: Component<SetupScreenProps> = (props) => {
  const store = useAppStore();

  const [serverUrl, setServerUrl] = createSignal('');
  const [username, setUsername] = createSignal('');
  const [password, setPassword] = createSignal('');
  const [serverName, setServerName] = createSignal('Jellyx.tv');
  const [isOffline, setIsOffline] = createSignal(false);
  const [statusMessage, setStatusMessage] = createSignal<string | null>(null);
  const [errorMessage, setErrorMessage] = createSignal<string | null>(null);
  const [busy, setBusy] = createSignal(true);

  const [qcEnabled, setQcEnabled] = createSignal(false);
  const [qcCode, setQcCode] = createSignal<string | null>(null);
  const [qcSecret, setQcSecret] = createSignal<string | null>(null);

  const QUICK_CONNECT_POLL_INTERVAL_MS = 6000;
  const MAX_CONSECUTIVE_QC_NETWORK_ERRORS = 3;

  let serverInputEl: HTMLInputElement | undefined;
  let userInputEl: HTMLInputElement | undefined;
  let passInputEl: HTMLInputElement | undefined;
  let qcPollTimer: ReturnType<typeof setTimeout> | null = null;
  let qcPollGeneration = 0;
  let qcPollInFlight = false;
  let qcConsecutiveNetworkErrors = 0;

  const stopQuickConnectPolling = (): void => {
    qcPollGeneration += 1;
    if (qcPollTimer !== null) {
      clearTimeout(qcPollTimer);
      qcPollTimer = null;
    }
    qcPollInFlight = false;
    qcConsecutiveNetworkErrors = 0;
  };

  const startQuickConnect = async (): Promise<void> => {
    stopQuickConnectPolling();
    const generation = qcPollGeneration;
    try {
      const enabled = await props.jellyfin.isQuickConnectEnabled();
      if (generation !== qcPollGeneration) return;
      setQcEnabled(Boolean(enabled));
      if (!enabled) {
        setQcCode(null);
        setQcSecret(null);
        return;
      }
      const res = await props.jellyfin.initiateQuickConnect();
      if (generation !== qcPollGeneration) return;
      const secret = res.Secret;
      setQcCode(res.Code);
      setQcSecret(secret);

      const scheduleNextPoll = (): void => {
        if (generation !== qcPollGeneration) return;
        qcPollTimer = setTimeout(() => {
          qcPollTimer = null;
          void pollQuickConnect(generation, secret);
        }, QUICK_CONNECT_POLL_INTERVAL_MS);
      };

      const pollQuickConnect = async (gen: number, activeSecret: string): Promise<void> => {
        if (gen !== qcPollGeneration || qcPollInFlight) return;
        qcPollInFlight = true;
        try {
          const check = await props.jellyfin.getQuickConnectState(activeSecret);
          if (gen !== qcPollGeneration) return;
          qcConsecutiveNetworkErrors = 0;
          if (check.Authenticated) {
            stopQuickConnectPolling();
            const record = await props.setup.loginWithQuickConnect(activeSecret);
            store.setSession(record, false);
            props.onAuthenticated();
            return;
          }
          scheduleNextPoll();
        } catch (err) {
          if (gen !== qcPollGeneration) return;
          const status =
            err instanceof JellyfinHttpError
              ? err.status
              : typeof (err as { status?: unknown })?.status === 'number'
                ? (err as { status: number }).status
                : undefined;
          if (status === 429 || status === 401 || status === 404) {
            stopQuickConnectPolling();
            return;
          }
          qcConsecutiveNetworkErrors += 1;
          if (qcConsecutiveNetworkErrors >= MAX_CONSECUTIVE_QC_NETWORK_ERRORS) {
            stopQuickConnectPolling();
            return;
          }
          scheduleNextPoll();
        } finally {
          if (gen === qcPollGeneration) {
            qcPollInFlight = false;
          }
        }
      };

      scheduleNextPoll();
    } catch {
      if (generation !== qcPollGeneration) return;
      setQcEnabled(false);
    }
  };

  const runBootstrap = async (): Promise<void> => {
    setBusy(true);
    setErrorMessage(null);
    setStatusMessage('Conectando con servidor Jellyfin...');
    try {
      await props.setup.seedDefaultServer();
      let current = await props.setup.getCurrentServer();
      if (current) {
        setServerName(current.name);
        setServerUrl(current.activeAddress);
        try {
          current = await props.setup.connectWithFailover(current.serverId);
          setServerName(current.name);
          setServerUrl(current.activeAddress);
          setIsOffline(current.isOfflinePlaceholder);
          store.setSession(current, current.isOfflinePlaceholder);
          if (current.user?.accessToken) {
            props.onAuthenticated();
            return;
          }
          await startQuickConnect();
        } catch {
          setIsOffline(true);
          store.setSession(current, true);
        }
      }
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'No se pudo inicializar el servidor.',
      );
    } finally {
      setBusy(false);
      setStatusMessage(null);
    }
  };

  const handleConnectServer = async (): Promise<void> => {
    const url = serverUrl().trim();
    if (!url) {
      setErrorMessage('Ingresa la URL del servidor Jellyfin.');
      return;
    }
    setBusy(true);
    setErrorMessage(null);
    try {
      const added = await props.setup.addServer(url);
      setServerName(added.name);
      setServerUrl(added.activeAddress);
      setIsOffline(false);
      store.setSession(added, false);
      await startQuickConnect();
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'No se pudo conectar con el servidor.',
      );
    } finally {
      setBusy(false);
    }
  };

  const handleManualLogin = async (): Promise<void> => {
    stopQuickConnectPolling();
    const user = username().trim();
    if (!user) {
      setErrorMessage('Ingresa tu usuario.');
      return;
    }
    setBusy(true);
    setErrorMessage(null);
    try {
      if (serverUrl().trim() && !props.jellyfin.getBaseUrl()) {
        await props.setup.addServer(serverUrl().trim());
      }
      const record = await props.setup.login(user, password());
      store.setSession(record, false);
      props.onAuthenticated();
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Credenciales inválidas o servidor inaccesible.',
      );
    } finally {
      setBusy(false);
    }
  };

  const serverField = useSpatialFocusable({
    id: 'setup-server-url',
    group: 'setup-form',
    onSelect: () => serverInputEl?.focus(),
  });
  const connectBtn = useSpatialFocusable({
    id: 'setup-connect-btn',
    group: 'setup-form',
    onSelect: () => void handleConnectServer(),
  });
  const userField = useSpatialFocusable({
    id: 'setup-username',
    group: 'setup-form',
    onSelect: () => userInputEl?.focus(),
  });
  const passField = useSpatialFocusable({
    id: 'setup-password',
    group: 'setup-form',
    onSelect: () => passInputEl?.focus(),
  });
  const loginBtn = useSpatialFocusable({
    id: 'setup-login-btn',
    group: 'setup-form',
    onSelect: () => void handleManualLogin(),
  });
  const qcRefreshBtn = useSpatialFocusable({
    id: 'setup-qc-refresh',
    group: 'setup-qc',
    onSelect: () => void startQuickConnect(),
  });

  onMount(() => {
    void runBootstrap();
    setTimeout(() => {
      defaultSpatialNav.focusById('setup-username');
    }, 80);
    onCleanup(() => {
      stopQuickConnectPolling();
    });
  });

  const formattedCode = () => {
    const raw = qcCode() ?? '------';
    return raw.length === 6 ? `${raw.slice(0, 3)} ${raw.slice(3)}` : raw;
  };

  return (
    <div class="jx-screen-body" style={{ padding: '32px 48px' }}>
      <div class="jx-setup-card">
        <div
          style={{
            display: 'flex',
            'align-items': 'center',
            'justify-content': 'space-between',
            'margin-bottom': '18px',
          }}
        >
          <JellyxWelcomeBanner serverName={serverName()} />
          <Show when={busy()}>
            <JellyxLoadingLogo size={36} label={statusMessage() ?? undefined} />
          </Show>
        </div>

        <Show when={isOffline()}>
          <div class="jx-offline-banner" role="status">
            Modo sin conexión / failover: no se pudo alcanzar el servidor configurado.
            Verifica la red de tu Smart TV o ingresa otra dirección.
          </div>
        </Show>

        <Show when={errorMessage()}>
          {(msg) => (
            <div
              style={{
                padding: '10px 14px',
                'margin-bottom': '14px',
                'border-radius': '10px',
                'background-color': 'rgba(239, 68, 68, 0.16)',
                border: '1px solid var(--jx-error)',
                color: 'var(--jx-error)',
                'font-weight': '600',
              }}
            >
              {msg()}
            </div>
          )}
        </Show>

        <div style={{ display: 'flex', 'align-items': 'stretch' }}>
          {/* Left: Quick Connect 6-digit */}
          <div
            style={{
              flex: 1,
              padding: '22px',
              'margin-right': '20px',
              'border-radius': '14px',
              'background-color': 'var(--jx-surface-container-low)',
              border: '1px solid var(--jx-outline-variant)',
              display: 'flex',
              'flex-direction': 'column',
              'justify-content': 'space-between',
            }}
          >
            <div>
              <div
                style={{
                  'font-size': '13px',
                  'font-weight': '800',
                  color: 'var(--jx-primary)',
                  'letter-spacing': '0.06em',
                }}
              >
                QUICK CONNECT · 6 DÍGITOS
              </div>
              <h2 style={{ margin: '6px 0 8px 0', 'font-size': '20px' }}>
                Inicia sesión desde tu móvil o PC
              </h2>
              <p style={{ margin: 0, 'font-size': '14px', color: 'var(--jx-on-surface-variant)' }}>
                Abre Jellyfin en tu dispositivo, ve a Perfil → Quick Connect e introduce este código:
              </p>

              <Show
                when={qcEnabled() && qcCode()}
                fallback={
                  <div
                    class="jx-quick-connect-code"
                    style={{ 'font-size': '26px', color: 'var(--jx-on-surface-variant)' }}
                  >
                    No disponible
                  </div>
                }
              >
                <div class="jx-quick-connect-code" aria-label="Código Quick Connect">
                  {formattedCode()}
                </div>
              </Show>
            </div>

            <button
              ref={qcRefreshBtn.setRef}
              type="button"
              class={`jx-btn ${qcRefreshBtn.isFocused() ? 'jx-btn--focused' : ''}`}
              onMouseEnter={qcRefreshBtn.onMouseEnter}
              onClick={qcRefreshBtn.onClick}
            >
              <span class="jx-icon-inline">
                <IconRotateCcw size={16} />
                Generar nuevo código
              </span>
            </button>
          </div>

          {/* Right: Server & Manual Credentials */}
          <div style={{ flex: 1.15 }}>
            <div style={{ 'margin-bottom': '12px' }}>
              <label
                style={{
                  display: 'block',
                  'font-size': '13px',
                  'font-weight': '700',
                  'margin-bottom': '6px',
                  color: 'var(--jx-on-surface-variant)',
                }}
              >
                URL del servidor Jellyfin
              </label>
              <div style={{ display: 'flex' }}>
                <input
                  ref={(el) => {
                    serverInputEl = el;
                    serverField.setRef(el);
                  }}
                  type="url"
                  class={`jx-input ${serverField.isFocused() ? 'jx-input--focused' : ''}`}
                  placeholder="https://tv.tudominio.com"
                  value={serverUrl()}
                  onInput={(e) => setServerUrl(e.currentTarget.value)}
                  onMouseEnter={serverField.onMouseEnter}
                />
                <button
                  ref={connectBtn.setRef}
                  type="button"
                  class={`jx-btn ${connectBtn.isFocused() ? 'jx-btn--focused' : ''}`}
                  style={{ 'margin-left': '10px', 'white-space': 'nowrap' }}
                  onMouseEnter={connectBtn.onMouseEnter}
                  onClick={connectBtn.onClick}
                >
                  Probar
                </button>
              </div>
            </div>

            <div style={{ 'margin-bottom': '12px' }}>
              <label
                style={{
                  display: 'block',
                  'font-size': '13px',
                  'font-weight': '700',
                  'margin-bottom': '6px',
                  color: 'var(--jx-on-surface-variant)',
                }}
              >
                Usuario
              </label>
              <input
                ref={(el) => {
                  userInputEl = el;
                  userField.setRef(el);
                }}
                type="text"
                class={`jx-input ${userField.isFocused() ? 'jx-input--focused' : ''}`}
                placeholder="Usuario Jellyfin"
                value={username()}
                onInput={(e) => setUsername(e.currentTarget.value)}
                onMouseEnter={userField.onMouseEnter}
              />
            </div>

            <div style={{ 'margin-bottom': '18px' }}>
              <label
                style={{
                  display: 'block',
                  'font-size': '13px',
                  'font-weight': '700',
                  'margin-bottom': '6px',
                  color: 'var(--jx-on-surface-variant)',
                }}
              >
                Contraseña
              </label>
              <input
                ref={(el) => {
                  passInputEl = el;
                  passField.setRef(el);
                }}
                type="password"
                class={`jx-input ${passField.isFocused() ? 'jx-input--focused' : ''}`}
                placeholder="••••••••"
                value={password()}
                onInput={(e) => setPassword(e.currentTarget.value)}
                onMouseEnter={passField.onMouseEnter}
              />
            </div>

            <button
              ref={loginBtn.setRef}
              type="button"
              class={`jx-btn jx-btn--primary ${loginBtn.isFocused() ? 'jx-btn--focused' : ''}`}
              style={{ width: '100%' }}
              onMouseEnter={loginBtn.onMouseEnter}
              onClick={loginBtn.onClick}
            >
              Iniciar sesión
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
