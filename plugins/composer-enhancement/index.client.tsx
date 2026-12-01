import type { PluginClientContext } from "@getpaseo/plugin/client";
import { DisplaySettings, UnavailableSettings, messages } from "./client/display";
import { addPassageComments } from "./client/passage-comments";
import { displayPreferences } from "./shared/display";

export default function contribute(client: PluginClientContext) {
  const removeEnhancement = client.addComposerEnhancement?.(displayPreferences);
  const removeSettings = client.addSettingsScreen({
    id: "display",
    title: messages.message("display"),
    icon: "Settings",
    Component: removeEnhancement ? DisplaySettings : UnavailableSettings,
  });
  const removePassageComments = addPassageComments(client);
  return () => {
    removePassageComments();
    removeSettings();
    removeEnhancement?.();
  };
}
