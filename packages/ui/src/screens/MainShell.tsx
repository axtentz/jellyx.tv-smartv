import { For, Show, type Component, type JSX } from 'solid-js';
import { JellyxLoadingLogo } from '../components/JellyxLoadingLogo';
import { useAppStore, type MainTabId } from '../state/appStore';
import { useSpatialFocusable } from '../spatial/useSpatialFocusable';
import { STREAMING_PLATFORM_SHORTCUTS } from '../utils/uiHelpers';

export interface MainShellProps {
  readonly children: JSX.Element;
}

interface TabDef {
  readonly id: MainTabId;
  readonly label: string;
  readonly icon: string;
}

const TABS: readonly TabDef[] = [
  { id: 'search', label: 'Buscar', icon: '🔍' },
  { id: 'home', label: 'Inicio', icon: '🏠' },
  { id: 'libraries', label: 'Bibliotecas', icon: '📚' },
  { id: 'livetv', label: 'TV en Vivo', icon: '📺' },
  { id: 'genres', label: 'Géneros', icon: '🎭' },
];

export const MainShell: Component<MainShellProps> = (props) => {
  const store = useAppStore();

  const settingsBtn = useSpatialFocusable({
    id: 'topbar-settings-btn',
    group: 'topbar-tabs',
    onSelect: () => store.navigate({ name: 'settings' }),
  });

  return (
    <div class="jx-shell">
      <header class="jx-topbar">
        <div class="jx-brand">
          <svg width="30" height="30" viewBox="0 0 64 64" fill="none">
            <rect width="64" height="64" rx="14" fill="var(--jx-primary-container)" />
            <polygon points="24,18 48,32 24,46" fill="var(--jx-primary)" />
          </svg>
          <span class="jx-brand-title">
            JELLYX<span style={{ color: 'var(--jx-primary)' }}>.TV</span>
          </span>
        </div>

        <nav class="jx-tabs" aria-label="Navegación principal">
          <For each={TABS}>
            {(tab) => {
              const tabFocus = useSpatialFocusable({
                id: `tab-${tab.id}`,
                group: 'topbar-tabs',
                onSelect: () => store.selectTab(tab.id),
              });
              const isActive = () => store.state.activeTab === tab.id;
              return (
                <button
                  ref={tabFocus.setRef}
                  type="button"
                  class={`jx-tab-pill ${isActive() ? 'jx-tab-pill--active' : ''} ${
                    tabFocus.isFocused() ? 'jx-tab-pill--focused' : ''
                  }`}
                  onMouseEnter={tabFocus.onMouseEnter}
                  onClick={tabFocus.onClick}
                >
                  <span style={{ 'margin-right': '7px' }}>{tab.icon}</span>
                  <span>{tab.label}</span>
                </button>
              );
            }}
          </For>
        </nav>

        <div class="jx-topbar-actions">
          <Show when={store.state.isLoading}>
            <JellyxLoadingLogo size={26} />
          </Show>
          <button
            ref={settingsBtn.setRef}
            type="button"
            class={`jx-btn ${settingsBtn.isFocused() ? 'jx-btn--focused' : ''}`}
            style={{ padding: '8px 16px', 'font-size': '14px' }}
            onMouseEnter={settingsBtn.onMouseEnter}
            onClick={settingsBtn.onClick}
          >
            ⚙ {store.state.session.userName ?? 'Ajustes'}
          </button>
        </div>
      </header>

      <Show when={store.state.activeTab !== 'search'}>
        <div class="jx-platform-bar" aria-label="Atajos de plataformas">
          <For each={STREAMING_PLATFORM_SHORTCUTS}>
            {(platform) => {
              const chipFocus = useSpatialFocusable({
                id: `shell-platform-${platform.id}`,
                group: 'platform-shortcuts',
                onSelect: () => store.openPlatformShortcut(platform.id),
              });
              return (
                <button
                  ref={chipFocus.setRef}
                  type="button"
                  class={`jx-platform-chip ${
                    chipFocus.isFocused() ? 'jx-platform-chip--focused' : ''
                  }`}
                  onMouseEnter={chipFocus.onMouseEnter}
                  onClick={chipFocus.onClick}
                >
                  <span
                    class="jx-platform-badge"
                    style={{ 'background-color': platform.brandColor }}
                  >
                    {platform.shortBadge}
                  </span>
                  <span>{platform.label}</span>
                </button>
              );
            }}
          </For>
        </div>
      </Show>

      <main class="jx-screen-body">{props.children}</main>
    </div>
  );
};
