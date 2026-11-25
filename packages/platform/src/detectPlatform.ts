import { createBrowserAdapter } from './adapters/browser';
import { createTizenAdapter, isTizenEnvironment } from './adapters/tizen';
import {
  createVidaaAdapter,
  isTitanEnvironment,
  isVidaaEnvironment,
} from './adapters/vidaa';
import { createWebOsAdapter, isWebOsEnvironment } from './adapters/webos';
import type {
  PlatformAdapter,
  PlatformFactoryOptions,
  TvPlatformId,
} from './types';

/**
 * Detects the active Smart TV or browser platform from host globals and userAgent.
 */
export function detectPlatformId(
  globalObj?: Record<string, unknown>,
): TvPlatformId {
  if (isTizenEnvironment(globalObj)) {
    return 'tizen';
  }
  if (isWebOsEnvironment(globalObj)) {
    return 'webos';
  }
  if (isVidaaEnvironment(globalObj)) {
    return 'vidaa';
  }
  if (isTitanEnvironment(globalObj)) {
    return 'titan';
  }
  return 'browser';
}

/**
 * Creates the appropriate PlatformAdapter for the detected or explicitly requested platform.
 */
export function createPlatformAdapter(
  options?: PlatformFactoryOptions,
): PlatformAdapter {
  const platformId =
    options && options.platform
      ? options.platform
      : detectPlatformId(options ? options.globalObj : undefined);

  switch (platformId) {
    case 'tizen':
      return createTizenAdapter({
        globalObj: options ? options.globalObj : undefined,
        dbName: options ? options.dbName : undefined,
        capabilitiesOverride: options ? options.capabilitiesOverride : undefined,
      });
    case 'webos':
      return createWebOsAdapter({
        globalObj: options ? options.globalObj : undefined,
        dbName: options ? options.dbName : undefined,
        capabilitiesOverride: options ? options.capabilitiesOverride : undefined,
      });
    case 'vidaa':
    case 'titan':
      return createVidaaAdapter({
        platformId,
        globalObj: options ? options.globalObj : undefined,
        dbName: options ? options.dbName : undefined,
        capabilitiesOverride: options ? options.capabilitiesOverride : undefined,
      });
    case 'browser':
      return createBrowserAdapter({
        preset: options ? options.preset : undefined,
        globalObj: options ? options.globalObj : undefined,
        dbName: options ? options.dbName : undefined,
        capabilitiesOverride: options ? options.capabilitiesOverride : undefined,
      });
  }
}
