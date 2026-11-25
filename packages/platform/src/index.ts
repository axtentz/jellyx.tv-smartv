export const PLATFORM_PACKAGE_VERSION = '0.1.7' as const;

export * from './types';
export * from './keyMap';
export * from './storage';
export * from './lifecycle';
export * from './adapters/tizen';
export * from './adapters/webos';
export * from './adapters/vidaa';
export * from './adapters/browser';
export * from './detectPlatform';
export { classifyRamTier, normalizeDeepLinkIntent } from './internal/utils';
