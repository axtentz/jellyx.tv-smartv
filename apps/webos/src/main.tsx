import { render } from 'solid-js/web';
import { JellyxSmartTvApp } from '@jellyx/ui';
import '../../../packages/ui/src/styles/theme.css';
import { bootstrapApp } from '../../shared/appBootstrap';

async function mountWebOsApp(): Promise<void> {
  const rootEl = document.getElementById('root');
  if (!rootEl) return;

  const boot = await bootstrapApp({
    platform: 'webos',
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

void mountWebOsApp();
