import { render } from 'solid-js/web';
import { JellyxSmartTvApp } from '@jellyx/ui';
import '../../../packages/ui/src/styles/theme.css';
import { bootstrapApp } from '../../shared/appBootstrap';

function ensureAvPlayContainer(): HTMLElement {
  const existing = document.getElementById('av-player');
  if (existing) return existing;

  const obj = document.createElement('object');
  obj.id = 'av-player';
  obj.setAttribute('type', 'application/avplayer');
  obj.style.position = 'fixed';
  obj.style.top = '0';
  obj.style.left = '0';
  obj.style.width = '100%';
  obj.style.height = '100%';
  obj.style.zIndex = '0';
  obj.style.pointerEvents = 'none';
  document.body.insertBefore(obj, document.body.firstChild);
  return obj;
}

async function mountTizenApp(): Promise<void> {
  ensureAvPlayContainer();
  const rootEl = document.getElementById('root');
  if (!rootEl) return;

  const boot = await bootstrapApp({
    platform: 'tizen',
  });

  render(
    () => (
      <JellyxSmartTvApp
        services={boot.services}
        initialRoute={boot.initialRoute}
      />
    ),
    rootEl,
  );
}

void mountTizenApp();
