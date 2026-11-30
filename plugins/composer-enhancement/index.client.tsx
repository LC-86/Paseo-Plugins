import type { PluginClientContext } from "@getpaseo/plugin/client";
import { DisplaySettings, UnavailableSettings, messages } from "./client/display";
import { displayPreferences } from "./shared/display";

export default function contribute(client: PluginClientContext) {
  const removeEnhancement = client.addComposerEnhancement?.(displayPreferences);
  const removeSettings = client.addSettingsScreen({
    id: "display",
    title: messages.message("display"),
    icon: "Settings",
    Component: removeEnhancement ? DisplaySettings : UnavailableSettings,
  });
  return () => {
    removeSettings();
    removeEnhancement?.();
  };
}
