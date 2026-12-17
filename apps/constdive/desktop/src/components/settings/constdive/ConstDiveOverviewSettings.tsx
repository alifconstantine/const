import { Switch } from "@const/ui";
import { RefreshCw } from "lucide-react";
import type {
  ConstDiveConfig,
  ConstDiveLanguage,
  ConstDiveThemeMode,
  NotchPosition,
  NotchShape,
  NotchSnapshot,
} from "../../../../electron/constdive/types";
import { useTranslation } from "../../../lib/i18n";
import {
  SettingsChoice,
  SettingsRow,
  SettingsSection,
  SettingsSelect,
  settingsButton,
} from "../settings-controls";
import { NotchPreview } from "./NotchPreview";

export function ConstDiveOverviewSettings({
  config,
  snapshot,
  onUpdate,
  onNavigate,
  onRefreshSensors,
}: {
  config: ConstDiveConfig;
  snapshot: NotchSnapshot | null;
  onUpdate: (patch: Partial<ConstDiveConfig>) => Promise<void>;
  onNavigate: (tab: "constdive-notch" | "constdive-activities" | "constdive-modules") => void;
  onRefreshSensors: () => Promise<void>;
}) {
  const { t } = useTranslation();

  const sensorText = !config.enabled
    ? t("constDive.sensorsIdle")
    : snapshot?.sensors.nativeHelperConnected
      ? t("constDive.sensorsConnected")
      : t("constDive.sensorsFallback");

  return (
    <div className="w-full min-w-0 space-y-6 pb-6">
      <NotchPreview
        enabled={config.enabled}
        shape={config.shape}
        position={config.position}
        use24hClock={config.use24hClock}
        showClockInCollapsed={config.showClockInCollapsed}
      />

      <SettingsSection>
        <SettingsRow
          label={t("constDive.masterTitle")}
          htmlFor="constdive-master-toggle"
          hint={t("constDive.masterDesc")}
        >
          <div className="flex items-center gap-3">
            <span className="inline-flex items-center gap-1.5 text-xs text-neutral-500 dark:text-[#969696]">
              <span
                className={`size-2 rounded-full ${
                  config.enabled ? "bg-emerald-500" : "bg-neutral-400 dark:bg-[#5d5d5d]"
                }`}
              />
              <span>
                {config.enabled
                  ? t("constDive.statusActive")
                  : t("constDive.statusInactive")}
              </span>
            </span>
            <Switch
              id="constdive-master-toggle"
              checked={config.enabled}
              onCheckedChange={(checked) => void onUpdate({ enabled: checked })}
            />
          </div>
        </SettingsRow>

        <SettingsRow label={sensorText}>
          {config.enabled && (
            <button
              type="button"
              onClick={() => void onRefreshSensors()}
              className={settingsButton}
            >
              <RefreshCw className="size-3.5" />
              <span>{t("constDive.refreshSensors")}</span>
            </button>
          )}
        </SettingsRow>
      </SettingsSection>

      {config.enabled && (
        <>
          <SettingsSection title={t("constDive.quickSetupTitle")}>
            <SettingsRow label={t("constDive.shapeLabel")}>
              <SettingsChoice<NotchShape>
                label={t("constDive.shapeLabel")}
                value={config.shape}
                onChange={(shape) => void onUpdate({ shape })}
                options={[
                  { value: "notch", label: t("constDive.shapeNotch") },
                  { value: "pill", label: t("constDive.shapePill") },
                ]}
              />
            </SettingsRow>
            <SettingsRow label={t("constDive.positionLabel")}>
              <SettingsChoice<NotchPosition>
                label={t("constDive.positionLabel")}
                value={config.position}
                onChange={(position) => void onUpdate({ position })}
                options={[
                  { value: "top_left", label: t("constDive.posLeft") },
                  { value: "top_center", label: t("constDive.posCenter") },
                  { value: "top_right", label: t("constDive.posRight") },
                ]}
              />
            </SettingsRow>
          </SettingsSection>

          <SettingsSection title={t("constDive.appPrefsTitle")}>
            <SettingsRow label={t("constDive.themeLabel")}>
              <SettingsChoice<ConstDiveThemeMode>
                label={t("constDive.themeLabel")}
                value={config.themeMode || "system"}
                onChange={(themeMode) => void onUpdate({ themeMode })}
                options={[
                  { value: "system", label: t("constDive.themeSystem") },
                  { value: "dark", label: t("constDive.themeDark") },
                  { value: "light", label: t("constDive.themeLight") },
                ]}
              />
            </SettingsRow>
            <SettingsRow label={t("constDive.languageLabel")}>
              <SettingsSelect
                label={t("constDive.languageLabel")}
                value={config.language || "en"}
                onChange={(val) => void onUpdate({ language: val as ConstDiveLanguage })}
                options={[
                  { value: "en", label: "English" },
                  { value: "id", label: "Bahasa Indonesia" },
                  { value: "ja", label: "日本語" },
                  { value: "zh", label: "中文" },
                  { value: "es", label: "Español" },
                ]}
              />
            </SettingsRow>
            <SettingsRow
              label={t("constDive.launchAtLoginLabel")}
              htmlFor="constdive-launch-login"
              hint={t("constDive.launchAtLoginHint")}
            >
              <Switch
                id="constdive-launch-login"
                checked={Boolean(config.launchAtLogin)}
                onCheckedChange={(checked) => void onUpdate({ launchAtLogin: checked })}
              />
            </SettingsRow>
          </SettingsSection>

          <SettingsSection title={t("constDive.configureSectionsTitle")}>
            <SettingsRow
              label={t("constDive.navAppearance")}
              hint={t("constDive.summaryAppearanceDesc")}
            >
              <button
                type="button"
                className={settingsButton}
                onClick={() => onNavigate("constdive-notch")}
              >
                {t("constDive.configureButton")}
              </button>
            </SettingsRow>
            <SettingsRow
              label={t("constDive.navActivities")}
              hint={t("constDive.summaryActivitiesDesc")}
            >
              <button
                type="button"
                className={settingsButton}
                onClick={() => onNavigate("constdive-activities")}
              >
                {t("constDive.configureButton")}
              </button>
            </SettingsRow>
            <SettingsRow
              label={t("constDive.navModules")}
              hint={t("constDive.summaryModulesDesc")}
            >
              <button
                type="button"
                className={settingsButton}
                onClick={() => onNavigate("constdive-modules")}
              >
                {t("constDive.configureButton")}
              </button>
            </SettingsRow>
          </SettingsSection>
        </>
      )}
    </div>
  );
}
