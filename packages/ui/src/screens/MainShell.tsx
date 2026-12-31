import { For, Show, type Component, type JSX } from 'solid-js';
import {
  IconGenres,
  IconHome,
  IconLibrary,
  IconSearch,
  IconTv,
  IconUser,
} from '../components/JellyxIcons';
import { JellyxLoadingLogo } from '../components/JellyxLoadingLogo';
import { JellyxLogoMark } from '../components/JellyxLogoMark';
import { useAppStore, type MainTabId } from '../state/appStore';
import { useSpatialFocusable } from '../spatial/useSpatialFocusable';
import { STREAMING_PLATFORM_SHORTCUTS } from '../utils/uiHelpers';

export interface MainShellProps {
  readonly children: JSX.Element;
}

interface TabDef {
  readonly id: MainTabId;
  readonly label: string;
  readonly renderIcon: () => JSX.Element;
}

const TABS: readonly TabDef[] = [
  { id: 'search', label: 'Buscar', renderIcon: () => <IconSearch size={18} /> },
  { id: 'home', label: 'Inicio', renderIcon: () => <IconHome size={18} /> },
  { id: 'libraries', label: 'Bibliotecas', renderIcon: () => <IconLibrary size={18} /> },
  { id: 'livetv', label: 'TV en Vivo', renderIcon: () => <IconTv size={18} /> },
  { id: 'genres', label: 'Géneros', renderIcon: () => <IconGenres size={18} /> },
];

export const MainShell: Component<MainShellProps> = (props) => {
  const store = useAppStore();

  const settingsBtn = useSpatialFocusable({
    id: 'topbar-settings-btn',
    group: 'topbar-tabs',
    onSelect: () => store.navigate({ name: 'settings' }),
  });

  const profileLabel = () => store.state.session.userName ?? 'Ajustes';

  return (
    <div class="jx-shell">
      <header class="jx-topbar">
        <div class="jx-brand">
          <JellyxLogoMark size={32} />
          <span class="jx-brand-title">
            JellyX<span style={{ color: 'var(--jx-primary)' }}>.tv</span>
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
                  <span style={{ display: 'inline-flex', 'margin-right': '7px' }}>
                    {tab.renderIcon()}
                  </span>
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
            class={`jx-profile-btn ${settingsBtn.isFocused() ? 'jx-profile-btn--focused' : ''}`}
            title={profileLabel()}
            aria-label={profileLabel()}
            onMouseEnter={settingsBtn.onMouseEnter}
            onClick={settingsBtn.onClick}
          >
            <IconUser size={18} />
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
