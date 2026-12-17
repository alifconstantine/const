import { Switch } from "@const/ui";
import { RefreshCw } from "lucide-react";
import type {
  ConstDiveConfig,
  LiveActivityKind,
  NotchSnapshot,
} from "../../../../electron/constdive/types";
import { useTranslation } from "../../../lib/i18n";
import {
  SettingsRow,
  SettingsSection,
  settingsButton,
} from "../settings-controls";

const ACTIVITY_ROWS: ReadonlyArray<{
  key: LiveActivityKind;
  titleKey: string;
  descKey: string;
}> = [
  {
    key: "songs",
    titleKey: "constDive.activitySongsTitle",
    descKey: "constDive.activitySongsDesc",
  },
  {
    key: "wifi",
    titleKey: "constDive.activityWifiTitle",
    descKey: "constDive.activityWifiDesc",
  },
  {
    key: "bluetooth",
    titleKey: "constDive.activityBluetoothTitle",
    descKey: "constDive.activityBluetoothDesc",
  },
  {
    key: "charging",
    titleKey: "constDive.activityChargingTitle",
    descKey: "constDive.activityChargingDesc",
  },
  {
    key: "reminders",
    titleKey: "constDive.activityRemindersTitle",
    descKey: "constDive.activityRemindersDesc",
  },
  {
    key: "downloads",
    titleKey: "constDive.activityDownloadsTitle",
    descKey: "constDive.activityDownloadsDesc",
  },
  {
    key: "calls",
    titleKey: "constDive.activityCallsTitle",
    descKey: "constDive.activityCallsDesc",
  },
  {
    key: "lock_keys",
    titleKey: "constDive.activityLockKeysTitle",
    descKey: "constDive.activityLockKeysDesc",
  },
  {
    key: "coding_agents",
    titleKey: "constDive.activityCodingAgentsTitle",
    descKey: "constDive.activityCodingAgentsDesc",
  },
];

export function ConstDiveActivitiesSettings({
  config,
  snapshot,
  onUpdate,
  onRefreshSensors,
}: {
  config: ConstDiveConfig;
  snapshot: NotchSnapshot | null;
  onUpdate: (patch: Partial<ConstDiveConfig>) => Promise<void>;
  onRefreshSensors: () => Promise<void>;
}) {
  const { t } = useTranslation();

  const sensorText = snapshot?.sensors.nativeHelperConnected
    ? t("constDive.sensorsConnected")
    : t("constDive.sensorsFallback");

  return (
    <div className="w-full min-w-0 space-y-6 pb-6">
      <SettingsSection title={t("constDive.liveActivitiesSectionTitle")}>
        {ACTIVITY_ROWS.map((row) => (
          <SettingsRow
            key={row.key}
            label={t(row.titleKey as any)}
            htmlFor={`constdive-activity-${row.key}`}
            hint={t(row.descKey as any)}
          >
            <Switch
              id={`constdive-activity-${row.key}`}
              checked={config.liveActivities[row.key] !== false}
              onCheckedChange={(checked) =>
                void onUpdate({
                  liveActivities: {
                    ...config.liveActivities,
                    [row.key]: checked,
                  },
                })
              }
            />
          </SettingsRow>
        ))}

        <SettingsRow
          label={t("constDive.activityExternalCliTitle")}
          htmlFor="constdive-activity-external-cli"
          hint={t("constDive.activityExternalCliDesc")}
        >
          <Switch
            id="constdive-activity-external-cli"
            checked={Boolean(config.detectExternalCodingAgents)}
            onCheckedChange={(checked) =>
              void onUpdate({ detectExternalCodingAgents: checked })
            }
          />
        </SettingsRow>
      </SettingsSection>

      <SettingsSection>
        <SettingsRow label={sensorText}>
          <button
            type="button"
            onClick={() => void onRefreshSensors()}
            className={settingsButton}
          >
            <RefreshCw className="size-3.5" />
            <span>{t("constDive.refreshSensors")}</span>
          </button>
        </SettingsRow>
      </SettingsSection>
    </div>
  );
}
