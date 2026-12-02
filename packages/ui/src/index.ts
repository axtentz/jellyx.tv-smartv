export const UI_PACKAGE_VERSION = '0.1.7' as const;

export * from './playerContracts';
export * from './serviceContracts';
export * from './spatial/spatialNav';
export * from './spatial/useSpatialFocusable';
export * from './state/appStore';
export * from './state/appSessionActions';
export * from './utils/uiHelpers';

export { JellyxLoadingLogo, type JellyxLoadingLogoProps } from './components/JellyxLoadingLogo';
export {
  JellyxStartupSplash,
  playStartupChimeSafely,
  type JellyxStartupSplashProps,
} from './components/JellyxStartupSplash';
export { RatingsRow, type RatingsRowProps } from './components/RatingsRow';
export {
  VirtualRow,
  computeVirtualRowWindow,
  getRowOverscanForTier,
  type VirtualRowProps,
  type VirtualRowWindow,
} from './components/VirtualRow';
export {
  VirtualGrid,
  computeVirtualGridWindow,
  getGridRowOverscanForTier,
  type VirtualGridProps,
  type VirtualGridWindow,
} from './components/VirtualGrid';
export { ItemCard, type ItemCardProps } from './components/ItemCard';
export {
  ConcurrentScreenAlertModal,
  type ConcurrentScreenAlertModalProps,
} from './components/ConcurrentScreenAlertModal';
export { AppUpdateModal, type AppUpdateModalProps } from './components/AppUpdateModal';

export { SetupScreen, type SetupScreenProps } from './screens/SetupScreen';
export { MainShell, type MainShellProps } from './screens/MainShell';
export { HomeScreen, type HomeScreenProps } from './screens/HomeScreen';
export { SearchScreen, type SearchScreenProps } from './screens/SearchScreen';
export { LibrariesScreen, type LibrariesScreenProps } from './screens/LibrariesScreen';
export { GenresScreen, type GenresScreenProps } from './screens/GenresScreen';
export { ItemDetailScreen, type ItemDetailScreenProps } from './screens/ItemDetailScreen';
export { LiveTvScreen, type LiveTvScreenProps } from './screens/LiveTvScreen';
export { SettingsScreen, type SettingsScreenProps } from './screens/SettingsScreen';
export { PlayerScreen, type PlayerScreenProps } from './screens/PlayerScreen';

export { JellyxSmartTvApp, type JellyxSmartTvAppProps } from './App';
