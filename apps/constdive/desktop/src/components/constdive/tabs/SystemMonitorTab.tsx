import { useEffect } from "react";
import { Activity, Battery, Cpu, HardDrive, MemoryStick, Wifi } from "lucide-react";
import type {
  PowerState,
  SystemTelemetryState,
} from "../../../../electron/constdive/types";
import { useTranslation } from "../../../lib/i18n";

function formatUptime(secs: number): string {
  const d = Math.floor(secs / 86400);
  const h = Math.floor((secs % 86400) / 3600);
  const m = Math.floor((secs % 3600) / 60);
  if (d > 0) return `${d}d ${h}h`;
  if (h > 0) return `${h}h ${m}m`;
  return `${Math.max(1, m)}m`;
}

function formatKbps(kbps: number): string {
  if (kbps >= 1024) return `${(kbps / 1024).toFixed(1)} MB/s`;
  return `${Math.round(kbps)} KB/s`;
}

function Sparkline({
  values,
  stroke,
}: {
  values: number[];
  stroke: string;
}) {
  const safe = values.length >= 2 ? values : [0, 0];
  const w = 120;
  const h = 24;
  const pts = safe
    .map((v, i) => {
      const x = (i / Math.max(1, safe.length - 1)) * w;
      const y = h - (Math.max(0, Math.min(100, v)) / 100) * (h - 4) - 2;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(" ");

  return (
    <svg viewBox={`0 0 ${w} ${h}`} className="w-full h-4 overflow-visible">
      <polyline
        fill="none"
        stroke={stroke}
        strokeWidth="1.75"
        strokeLinecap="round"
        strokeLinejoin="round"
        points={pts}
      />
    </svg>
  );
}

export function SystemMonitorTab({
  system,
  power,
  dark,
}: {
  system: SystemTelemetryState;
  power: PowerState;
  dark: boolean;
}) {
  const { t } = useTranslation();

  // Only enable background telemetry sampling while the System tab is actively mounted.
  useEffect(() => {
    void window.electron?.constdive?.setSystemMonitor?.(true);
    return () => {
      void window.electron?.constdive?.setSystemMonitor?.(false);
    };
  }, []);

  const tileBg = dark ? "bg-[#222222]" : "bg-[#f8f9fa]";
  const textPrimary = dark ? "text-white" : "text-[#161616]";
  const textMuted = dark ? "text-[#969696]" : "text-[#737373]";

  const memGbUsed = (system.memUsedMb / 1024).toFixed(1);
  const memGbTotal = (system.memTotalMb / 1024).toFixed(1);

  return (
    <div className="h-full grid grid-cols-3 grid-rows-2 gap-2">
      {/* CPU */}
      <div className={`rounded-2xl ${tileBg} p-2.5 flex flex-col justify-between`}>
        <div className="flex items-center justify-between">
          <span className={`text-xs ${textMuted}`}>{t("constDive.cpuLabel")}</span>
          <Cpu className={`size-3.5 ${textMuted}`} />
        </div>
        <div className={`text-base font-medium tabular-nums ${textPrimary}`}>
          {Math.round(system.cpuPercent)}%
        </div>
        <Sparkline values={system.cpuHistory} stroke="#0066ff" />
      </div>

      {/* Memory */}
      <div className={`rounded-2xl ${tileBg} p-2.5 flex flex-col justify-between`}>
        <div className="flex items-center justify-between">
          <span className={`text-xs ${textMuted}`}>{t("constDive.memoryLabel")}</span>
          <MemoryStick className={`size-3.5 ${textMuted}`} />
        </div>
        <div>
          <div className={`text-base font-medium tabular-nums ${textPrimary}`}>
            {Math.round(system.memPercent)}%
          </div>
          <div className={`text-[10px] tabular-nums ${textMuted}`}>
            {memGbUsed} / {memGbTotal} GB
          </div>
        </div>
        <Sparkline
          values={system.memHistory}
          stroke={dark ? "#d4d4d4" : "#525252"}
        />
      </div>

      {/* Battery */}
      <div className={`rounded-2xl ${tileBg} p-2.5 flex flex-col justify-between`}>
        <div className="flex items-center justify-between">
          <span className={`text-xs ${textMuted}`}>{t("constDive.batteryLabel")}</span>
          <Battery className={`size-3.5 ${textMuted}`} />
        </div>
        <div className={`text-base font-medium tabular-nums ${textPrimary}`}>
          {power.present ? `${power.percent}%` : t("constDive.desktopPower")}
        </div>
        <div className={`text-[10px] ${textMuted}`}>
          {power.present
            ? power.charging
              ? t("constDive.chargingStatus")
              : power.remainingSecs
                ? `${Math.round(power.remainingSecs / 60)}m`
                : `${power.percent}%`
            : t("constDive.desktopPower")}
        </div>
      </div>

      {/* Disk */}
      <div className={`rounded-2xl ${tileBg} p-2.5 flex flex-col justify-between`}>
        <div className="flex items-center justify-between">
          <span className={`text-xs ${textMuted}`}>{t("constDive.diskLabel")}</span>
          <HardDrive className={`size-3.5 ${textMuted}`} />
        </div>
        <div className={`text-base font-medium tabular-nums ${textPrimary}`}>
          {Math.round(system.diskUsedPercent)}%
        </div>
        <div
          className={`h-1.5 rounded-full overflow-hidden ${
            dark ? "bg-[#2b2b2b]" : "bg-[#e5e5e8]"
          }`}
        >
          <div
            className="h-full bg-[#0066ff] rounded-full"
            style={{ width: `${Math.min(100, Math.round(system.diskUsedPercent))}%` }}
          />
        </div>
      </div>

      {/* Network */}
      <div className={`rounded-2xl ${tileBg} p-2.5 flex flex-col justify-between`}>
        <div className="flex items-center justify-between">
          <span className={`text-xs ${textMuted}`}>{t("constDive.networkLabel")}</span>
          <Wifi className={`size-3.5 ${textMuted}`} />
        </div>
        <div className={`text-[11px] tabular-nums ${textPrimary}`}>
          <div>↓ {formatKbps(system.netRxKbps)}</div>
          <div className={textMuted}>↑ {formatKbps(system.netTxKbps)}</div>
        </div>
        <Sparkline values={system.netHistory} stroke="#0066ff" />
      </div>

      {/* Uptime */}
      <div className={`rounded-2xl ${tileBg} p-2.5 flex flex-col justify-between`}>
        <div className="flex items-center justify-between">
          <span className={`text-xs ${textMuted}`}>{t("constDive.uptimeLabel")}</span>
          <Activity className={`size-3.5 ${textMuted}`} />
        </div>
        <div className={`text-base font-medium tabular-nums ${textPrimary}`}>
          {formatUptime(system.uptimeSecs)}
        </div>
        <div className={`text-[10px] ${textMuted}`}>Const Studio</div>
      </div>
    </div>
  );
}
