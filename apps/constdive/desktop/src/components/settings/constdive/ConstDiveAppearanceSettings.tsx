import { Switch } from "@const/ui";
import { RotateCcw } from "lucide-react";
import {
  createDefaultConstDiveConfig,
  type ConstDiveConfig,
  type NotchPosition,
  type NotchShape,
} from "../../../../electron/constdive/types";
import { useTranslation } from "../../../lib/i18n";
import {
  SettingsChoice,
  SettingsRow,
  SettingsSection,
  settingsButton,
} from "../settings-controls";
import { NotchPreview } from "./NotchPreview";

export function ConstDiveAppearanceSettings({
  config,
  onUpdate,
}: {
  config: ConstDiveConfig;
  onUpdate: (patch: Partial<ConstDiveConfig>) => Promise<void>;
}) {
  const { t } = useTranslation();

  const handleReset = () => {
    const defaults = createDefaultConstDiveConfig();
    void onUpdate({
      ...defaults,
      enabled: config.enabled,
    });
  };

  return (
    <div className="w-full min-w-0 space-y-6 pb-6">
      <NotchPreview
        enabled={config.enabled}
        shape={config.shape}
        position={config.position}
        use24hClock={config.use24hClock}
        showClockInCollapsed={config.showClockInCollapsed}
      />

      <SettingsSection title={t("constDive.geometrySectionTitle")}>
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

      <SettingsSection title={t("constDive.behaviorSectionTitle")}>
        <SettingsRow label={t("constDive.expandTriggerLabel")}>
          <SettingsChoice<"click" | "hover">
            label={t("constDive.expandTriggerLabel")}
            value={config.expandOnHover ? "hover" : "click"}
            onChange={(mode) =>
              void onUpdate({ expandOnHover: mode === "hover" })
            }
            options={[
              { value: "click", label: t("constDive.triggerClick") },
              { value: "hover", label: t("constDive.triggerHover") },
            ]}
          />
        </SettingsRow>

        <SettingsRow
          label={t("constDive.autoHideLabel")}
          htmlFor="constdive-auto-hide"
          hint={t("constDive.autoHideHint")}
        >
          <Switch
            id="constdive-auto-hide"
            checked={config.autoHide}
            onCheckedChange={(autoHide) => void onUpdate({ autoHide })}
          />
        </SettingsRow>

        <SettingsRow
          label={t("constDive.fullscreenAutoHideLabel")}
          htmlFor="constdive-fullscreen-hide"
          hint={t("constDive.fullscreenAutoHideHint")}
        >
          <Switch
            id="constdive-fullscreen-hide"
            checked={config.fullscreenAutoHide}
            onCheckedChange={(fullscreenAutoHide) =>
              void onUpdate({ fullscreenAutoHide })
            }
          />
        </SettingsRow>

        <SettingsRow
          label={t("constDive.minimizeToTrayLabel")}
          htmlFor="constdive-tray-close"
          hint={t("constDive.minimizeToTrayHint")}
        >
          <Switch
            id="constdive-tray-close"
            checked={config.minimizeToTrayOnClose}
            onCheckedChange={(minimizeToTrayOnClose) =>
              void onUpdate({ minimizeToTrayOnClose })
            }
          />
        </SettingsRow>

        <SettingsRow
          label={t("constDive.use24hClockLabel")}
          htmlFor="constdive-24h"
        >
          <Switch
            id="constdive-24h"
            checked={config.use24hClock}
            onCheckedChange={(use24hClock) => void onUpdate({ use24hClock })}
          />
        </SettingsRow>

        <SettingsRow
          label={t("constDive.showClockInCollapsedLabel")}
          htmlFor="constdive-collapsed-clock"
        >
          <Switch
            id="constdive-collapsed-clock"
            checked={config.showClockInCollapsed}
            onCheckedChange={(showClockInCollapsed) =>
              void onUpdate({ showClockInCollapsed })
            }
          />
        </SettingsRow>

        <SettingsRow
          label={t("constDive.reduceMotionLabel")}
          htmlFor="constdive-reduce-motion"
        >
          <Switch
            id="constdive-reduce-motion"
            checked={config.reduceMotion}
            onCheckedChange={(reduceMotion) => void onUpdate({ reduceMotion })}
          />
        </SettingsRow>
      </SettingsSection>

      <div className="flex justify-end">
        <button type="button" onClick={handleReset} className={settingsButton}>
          <RotateCcw className="size-3.5" />
          <span>{t("constDive.resetDefaults")}</span>
        </button>
      </div>
    </div>
  );
}
