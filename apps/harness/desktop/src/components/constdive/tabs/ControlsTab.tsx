import { useEffect, useRef, useState } from "react";
import { ScrollArea } from "@const/ui";
import {
  Bluetooth,
  Check,
  ChevronDown,
  Coffee,
  ExternalLink,
  Headphones,
  Mic,
  MicOff,
  SlidersHorizontal,
  Sun,
  Volume1,
  Volume2,
  VolumeX,
  Wifi,
  WifiOff,
} from "lucide-react";
import type {
  BluetoothDeviceState,
  ConstDiveControlAction,
  SystemControlsState,
  WifiState,
} from "../../../../electron/constdive/types";
import { useTranslation } from "../../../lib/i18n";
import { StudioSlider } from "../StudioSlider";

function sendControl(
  action: ConstDiveControlAction,
  value?: number,
  target?: string,
) {
  void window.electron?.constdive?.controlCommand?.(action, value, target);
}

export function ControlsTab({
  controls,
  wifi,
  bluetoothDevices,
  dark,
}: {
  controls: SystemControlsState;
  wifi: WifiState;
  bluetoothDevices: BluetoothDeviceState[];
  dark: boolean;
}) {
  const { t } = useTranslation();
  const [showOutputs, setShowOutputs] = useState(false);

  const [localVolume, setLocalVolume] = useState(controls.volumePercent);
  const [localBrightness, setLocalBrightness] = useState(
    controls.brightnessPercent ?? 0,
  );
  const [dragAppVolumes, setDragAppVolumes] = useState<Record<number, number>>(
    {},
  );

  const volDraggingRef = useRef(false);
  const brightDraggingRef = useRef(false);
  const lastVolSentRef = useRef(0);
  const lastBrightSentRef = useRef(0);
  const lastAppSentRef = useRef<Record<number, number>>({});

  useEffect(() => {
    sendControl("refresh_controls");
  }, []);

  useEffect(() => {
    if (!volDraggingRef.current) {
      setLocalVolume(controls.volumePercent);
    }
  }, [controls.volumePercent]);

  useEffect(() => {
    if (!brightDraggingRef.current && controls.brightnessPercent !== undefined) {
      setLocalBrightness(controls.brightnessPercent);
    }
  }, [controls.brightnessPercent]);

  const cardBg = dark ? "bg-[#222222]" : "bg-[#f8f9fa]";
  const innerBg = dark ? "bg-[#2b2b2b]" : "bg-[#ececef]";
  const chipBg = dark
    ? "bg-[#2b2b2b] hover:bg-[#383838] text-[#d4d4d4]"
    : "bg-[#ececef] hover:bg-[#e1e1e6] text-[#161616]";
  const textPrimary = dark ? "text-white" : "text-[#161616]";
  const textMuted = dark ? "text-[#969696]" : "text-[#737373]";

  const connectedBt = bluetoothDevices.find((d) => d.connected);
  const wifiOn = controls.wifiEnabled ?? wifi.connected;
  const btOn = controls.bluetoothEnabled ?? Boolean(connectedBt);

  const defaultOutput =
    controls.outputDevices.find((d) => d.isDefault) || controls.outputDevices[0];

  const visibleToggles: Array<{
    key: string;
    active: boolean;
    label: string;
    icon: typeof Wifi;
    onClick: () => void;
    onSettings?: () => void;
  }> = [];

  if (controls.wifiAvailable) {
    visibleToggles.push({
      key: "wifi",
      active: Boolean(wifiOn),
      label:
        wifi.connected && wifi.ssid ? wifi.ssid : t("constDive.wifiLabel"),
      icon: wifiOn ? Wifi : WifiOff,
      onClick: () => sendControl("toggle_wifi"),
      onSettings: () =>
        void window.electron?.constdive?.openOsSettings?.("wifi"),
    });
  }

  if (controls.bluetoothAvailable) {
    visibleToggles.push({
      key: "bluetooth",
      active: Boolean(btOn),
      label: connectedBt ? connectedBt.name : t("constDive.bluetoothLabel"),
      icon: Bluetooth,
      onClick: () => sendControl("toggle_bluetooth"),
      onSettings: () =>
        void window.electron?.constdive?.openOsSettings?.("bluetooth"),
    });
  }

  if (controls.micMuteSupported) {
    visibleToggles.push({
      key: "mic",
      active: !controls.micMuted,
      label: controls.micMuted
        ? t("constDive.mutedLabel")
        : t("constDive.microphoneLabel"),
      icon: controls.micMuted ? MicOff : Mic,
      onClick: () => sendControl("toggle_mic_mute"),
    });
  }

  visibleToggles.push({
    key: "keep_awake",
    active: controls.keepAwake,
    label: t("constDive.keepAwakeLabel"),
    icon: Coffee,
    onClick: () => sendControl("toggle_keep_awake"),
  });

  const VolumeIcon =
    controls.muted || localVolume === 0
      ? VolumeX
      : localVolume < 45
        ? Volume1
        : Volume2;

  const handleVolumeChange = (nextPct: number, commit: boolean) => {
    volDraggingRef.current = !commit;
    setLocalVolume(nextPct);
    const now = performance.now();
    if (commit || now - lastVolSentRef.current >= 25) {
      lastVolSentRef.current = now;
      sendControl("set_volume", nextPct);
    }
  };

  const handleBrightnessChange = (nextPct: number, commit: boolean) => {
    brightDraggingRef.current = !commit;
    setLocalBrightness(nextPct);
    const now = performance.now();
    if (commit || now - lastBrightSentRef.current >= 25) {
      lastBrightSentRef.current = now;
      sendControl("set_brightness", nextPct);
    }
  };

  const handleAppVolumeChange = (
    pid: number,
    nextPct: number,
    commit: boolean,
  ) => {
    if (commit) {
      setDragAppVolumes((prev) => {
        const next = { ...prev };
        delete next[pid];
        return next;
      });
      lastAppSentRef.current[pid] = performance.now();
      sendControl("set_app_volume", nextPct, String(pid));
      return;
    }

    setDragAppVolumes((prev) => ({ ...prev, [pid]: nextPct }));
    const now = performance.now();
    if (now - (lastAppSentRef.current[pid] ?? 0) >= 25) {
      lastAppSentRef.current[pid] = now;
      sendControl("set_app_volume", nextPct, String(pid));
    }
  };

  return (
    <div className="h-full grid grid-cols-12 gap-2.5">
      {/* Left Column: Master Sliders & Adaptive Quick Toggles */}
      <div
        className={`col-span-7 rounded-2xl ${cardBg} p-2.5 flex flex-col justify-between gap-2 min-h-0`}
      >
        {showOutputs && controls.outputDevices.length > 1 ? (
          <div className="flex-1 min-h-0 flex flex-col gap-1.5">
            <div className="flex items-center justify-between gap-2 shrink-0">
              <span className={`text-xs font-medium ${textPrimary}`}>
                {t("constDive.audioOutputLabel")}
              </span>
              <button
                type="button"
                onClick={() => setShowOutputs(false)}
                className={`h-6 px-2 rounded-lg text-[11px] font-medium cursor-pointer outline-none ${chipBg}`}
              >
                {t("common.close")}
              </button>
            </div>
            <ScrollArea
              className="flex-1 min-h-0 w-full"
              thumbClassName={
                dark
                  ? "bg-white/20 hover:bg-white/30"
                  : "bg-black/15 hover:bg-black/25"
              }
            >
              <div className="flex flex-col gap-1 pr-2">
                {controls.outputDevices.map((dev) => (
                  <button
                    key={dev.id}
                    type="button"
                    onClick={() => {
                      sendControl("set_audio_output", undefined, dev.id);
                      setShowOutputs(false);
                    }}
                    className={`w-full px-2.5 py-1.5 rounded-xl text-xs flex items-center justify-between gap-2 text-left transition-colors cursor-pointer outline-none ${
                      dev.isDefault
                        ? "bg-[#0066ff]/15 text-[#0066ff] font-medium"
                        : dark
                          ? "hover:bg-[#2b2b2b] text-[#d4d4d4]"
                          : "hover:bg-[#ececef] text-[#161616]"
                    }`}
                  >
                    <span className="truncate">{dev.name}</span>
                    {dev.isDefault && <Check className="size-3.5 shrink-0" />}
                  </button>
                ))}
              </div>
            </ScrollArea>
          </div>
        ) : (
          <div className="flex-1 min-h-0 flex flex-col justify-center gap-2">
            {controls.volumeSupported && (
              <div className="flex flex-col gap-1">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <button
                      type="button"
                      onClick={() => sendControl("toggle_mute")}
                      aria-label={t("constDive.mutedLabel")}
                      className={`size-6 rounded-lg inline-flex items-center justify-center transition-colors cursor-pointer outline-none ${chipBg} ${
                        controls.muted ? textMuted : textPrimary
                      }`}
                    >
                      <VolumeIcon className="size-3.5" />
                    </button>
                    <span className={`text-xs font-medium ${textPrimary}`}>
                      {t("constDive.volumeLabel")}
                    </span>
                  </div>

                  <div className="flex items-center gap-1.5 min-w-0 shrink-0">
                    {controls.outputDevices.length > 1 && defaultOutput && (
                      <button
                        type="button"
                        onClick={() => setShowOutputs(true)}
                        className={`h-6 px-2 rounded-lg text-[11px] inline-flex items-center gap-1 max-w-[140px] transition-colors cursor-pointer outline-none ${chipBg}`}
                        title={defaultOutput.name}
                      >
                        <Headphones className="size-3 shrink-0" />
                        <span className="truncate">{defaultOutput.name}</span>
                        <ChevronDown className="size-3 shrink-0" />
                      </button>
                    )}
                    <span
                      className={`text-[11px] font-medium tabular-nums w-8 text-right ${textMuted}`}
                    >
                      {controls.muted ? t("constDive.mutedLabel") : `${localVolume}%`}
                    </span>
                  </div>
                </div>

                <StudioSlider
                  value={localVolume}
                  muted={controls.muted}
                  dark={dark}
                  ariaLabel={t("constDive.volumeLabel")}
                  onChange={handleVolumeChange}
                />
              </div>
            )}

            {controls.brightnessSupported && (
              <div className="flex flex-col gap-1">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span
                      className={`size-6 rounded-lg inline-flex items-center justify-center ${innerBg} ${textPrimary}`}
                    >
                      <Sun className="size-3.5" />
                    </span>
                    <span className={`text-xs font-medium ${textPrimary}`}>
                      {t("constDive.brightnessLabel")}
                    </span>
                  </div>
                  <span
                    className={`text-[11px] font-medium tabular-nums ${textMuted}`}
                  >
                    {localBrightness}%
                  </span>
                </div>

                <StudioSlider
                  value={localBrightness}
                  dark={dark}
                  ariaLabel={t("constDive.brightnessLabel")}
                  onChange={handleBrightnessChange}
                />
              </div>
            )}
          </div>
        )}

        {/* Adaptive Quick Toggles Row */}
        <div className="flex items-center gap-1.5 shrink-0">
          {visibleToggles.map((item) => {
            const Icon = item.icon;
            return (
              <div
                key={item.key}
                className={`flex-1 min-w-0 h-8 rounded-xl px-2 flex items-center justify-between gap-1 transition-colors ${
                  item.active
                    ? "bg-[#0066ff] text-white"
                    : `${innerBg} ${textPrimary}`
                }`}
              >
                <button
                  type="button"
                  onClick={item.onClick}
                  title={item.label}
                  className="flex-1 min-w-0 h-full flex items-center gap-1.5 text-left cursor-pointer outline-none"
                >
                  <Icon className="size-3.5 shrink-0" />
                  <span className="text-[11px] font-medium truncate">
                    {item.label}
                  </span>
                </button>
                {item.onSettings && (
                  <button
                    type="button"
                    onClick={item.onSettings}
                    aria-label={item.label}
                    className={`p-1 rounded-md shrink-0 cursor-pointer outline-none ${
                      item.active
                        ? "hover:bg-white/15 text-white/90"
                        : dark
                          ? "hover:bg-[#383838] text-[#969696]"
                          : "hover:bg-[#dcdce0] text-[#737373]"
                    }`}
                  >
                    <ExternalLink className="size-2.5" />
                  </button>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {/* Right Column: Per-App Audio Mixer Segments */}
      <div
        className={`col-span-5 rounded-2xl ${cardBg} p-2.5 flex flex-col gap-1.5 min-h-0`}
      >
        <div className="flex items-center justify-between gap-2 shrink-0 px-0.5">
          <div className="flex items-center gap-1.5 min-w-0">
            <SlidersHorizontal className={`size-3.5 shrink-0 ${textMuted}`} />
            <span className={`text-xs font-medium truncate ${textPrimary}`}>
              {t("constDive.appMixerTitle")}
            </span>
          </div>
          <span
            className={`text-[10px] font-medium tabular-nums px-1.5 py-0.5 rounded-md ${innerBg} ${textMuted}`}
          >
            {controls.appSessions.length}
          </span>
        </div>

        <ScrollArea
          className="flex-1 min-h-0 w-full"
          thumbClassName={
            dark
              ? "bg-white/20 hover:bg-white/30"
              : "bg-black/15 hover:bg-black/25"
          }
        >
          {controls.appSessions.length === 0 ? (
            <div className={`py-10 text-center text-[11px] ${textMuted}`}>
              {t("constDive.appMixerEmpty")}
            </div>
          ) : (
            <div className="flex flex-col gap-2 pr-2">
              {controls.appSessions.map((session) => {
                const effectiveVol =
                  dragAppVolumes[session.pid] ?? session.volumePercent;
                return (
                  <div
                    key={session.pid}
                    className={`rounded-xl px-2.5 py-1.5 flex flex-col gap-0.5 ${
                      dark ? "bg-[#2b2b2b]/55" : "bg-white"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <button
                        type="button"
                        onClick={() =>
                          sendControl(
                            "toggle_app_mute",
                            undefined,
                            String(session.pid),
                          )
                        }
                        className="flex items-center gap-1.5 min-w-0 text-left cursor-pointer outline-none"
                      >
                        {session.muted || effectiveVol === 0 ? (
                          <VolumeX className={`size-3 shrink-0 ${textMuted}`} />
                        ) : (
                          <Volume2 className={`size-3 shrink-0 ${textPrimary}`} />
                        )}
                        <span
                          className={`text-[11px] font-medium truncate ${
                            session.muted ? textMuted : textPrimary
                          }`}
                        >
                          {session.name}
                        </span>
                      </button>
                      <span
                        className={`text-[10px] tabular-nums shrink-0 ${textMuted}`}
                      >
                        {session.muted
                          ? t("constDive.mutedLabel")
                          : `${effectiveVol}%`}
                      </span>
                    </div>

                    <StudioSlider
                      size="sm"
                      value={effectiveVol}
                      muted={session.muted}
                      dark={dark}
                      ariaLabel={session.name}
                      onChange={(pct, commit) =>
                        handleAppVolumeChange(session.pid, pct, commit)
                      }
                    />
                  </div>
                );
              })}
            </div>
          )}
        </ScrollArea>
      </div>
    </div>
  );
}
