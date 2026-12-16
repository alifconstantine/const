import { Switch } from "@const/ui";
import { RefreshCw } from "lucide-react";
import type {
  ConstDiveConfig,
  NotchPosition,
  NotchShape,
  NotchSnapshot,
} from "../../../../electron/constdive/types";
import { useTranslation } from "../../../lib/i18n";
import {
  SettingsChoice,
  SettingsRow,
  SettingsSection,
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
                  config.enabled ? "bg-[#0066ff]" : "bg-neutral-400 dark:bg-[#5d5d5d]"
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
