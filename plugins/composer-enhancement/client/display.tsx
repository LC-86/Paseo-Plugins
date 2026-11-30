import {
  defineTranslations,
  useSettings,
  useTranslation,
  type PluginSurfaceProps,
} from "@getpaseo/plugin/client";
import { SettingsCard, SettingsSection, SettingsSwitch } from "@getpaseo/plugin/client/ui";
import { Text } from "react-native";
import { displayPreferences } from "../shared/display";

export const messages = defineTranslations({
  resources: {
    en: {
      display: "Composer display",
      skills: "Inline skills",
      images: "Inline images",
      agents: "Inline Agent references",
      unavailable: "Composer Enhancement requires the macOS trial.",
    },
    "zh-CN": {
      display: "输入框显示",
      skills: "行内技能",
      images: "行内图片",
      agents: "行内智能体引用",
      unavailable: "请在 macOS 试用版中使用输入框增强。",
    },
  },
});

export function DisplaySettings({ theme }: PluginSurfaceProps) {
  const { t } = useTranslation(messages);
  const settings = useSettings(displayPreferences);
  if (settings.status === "loading") return null;
  if (settings.status !== "ready") {
    return <Text style={{ color: theme.colors.foreground }}>{settings.error}</Text>;
  }

  return (
    <SettingsSection title={t("display")}>
      <SettingsCard>
        <SettingsSwitch
          label={t("skills")}
          testID="composer-enhancement-inline-skills"
          value={settings.values.inlineSkills}
          disabled={settings.saving}
          onValueChange={(inlineSkills) => {
            void settings.save({ ...settings.values, inlineSkills }, settings.revision);
          }}
        />
        <SettingsSwitch
          label={t("images")}
          testID="composer-enhancement-inline-images"
          value={settings.values.inlineImages}
          disabled={settings.saving}
          onValueChange={(inlineImages) => {
            void settings.save({ ...settings.values, inlineImages }, settings.revision);
          }}
        />
        <SettingsSwitch
          label={t("agents")}
          testID="composer-enhancement-inline-agents"
          value={settings.values.inlineAgents}
          disabled={settings.saving}
          onValueChange={(inlineAgents) => {
            void settings.save({ ...settings.values, inlineAgents }, settings.revision);
          }}
        />
      </SettingsCard>
      {settings.saveError && (
        <Text style={{ color: theme.colors.foreground }}>{settings.saveError}</Text>
      )}
    </SettingsSection>
  );
}

export function UnavailableSettings({ theme }: PluginSurfaceProps) {
  const { t } = useTranslation(messages);
  return <Text style={{ color: theme.colors.foreground }}>{t("unavailable")}</Text>;
}
