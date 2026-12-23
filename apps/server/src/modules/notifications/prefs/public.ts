export { prefsPlugin, type PrefsPluginOptions } from "./routes.ts";
export {
  createNotificationPrefsService,
  getEffectivePrefs,
  normalizeStoredPrefs,
  type NotificationPrefsService,
  type NotificationPrefsServiceDeps,
  type PutNotificationPrefsServiceInput,
} from "./service.ts";
