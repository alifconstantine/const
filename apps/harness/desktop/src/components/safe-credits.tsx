import React, { useEffect } from "react";
import { useConvexAuth, useQuery } from "convex/react";
import { api } from "@const/backend/_generated/api";
import { useAppAuth } from "./convex-provider";

interface SafeCreditBoundaryProps {
  children: React.ReactNode;
  fallback?: React.ReactNode;
  onError?: () => void;
}

interface SafeCreditBoundaryState {
  hasError: boolean;
}

export class SafeCreditBoundary extends React.Component<
  SafeCreditBoundaryProps,
  SafeCreditBoundaryState
> {
  state: SafeCreditBoundaryState = { hasError: false };

  static getDerivedStateFromError(): SafeCreditBoundaryState {
    return { hasError: true };
  }

  componentDidCatch(error: Error) {
    console.warn("[SafeCreditBoundary] Credits query failed:", error);
    this.props.onError?.();
  }

  render() {
    if (this.state.hasError) {
      return this.props.fallback ?? null;
    }
    return this.props.children;
  }
}

function WalletQueryObserver({
  enabled,
  onAvailableUsdChange,
}: {
  enabled: boolean;
  onAvailableUsdChange: (value: number | undefined) => void;
}) {
  const { isAuthenticated } = useConvexAuth();
  const user = useQuery(
    api.auth.queries.currentUser,
    enabled && isAuthenticated ? {} : "skip",
  );
  const wallet = useQuery(
    api.router.credits.getUserCredits,
    enabled && isAuthenticated && Boolean(user) ? {} : "skip",
  );

  const availableUsd =
    typeof wallet?.availableUsd === "number" ? wallet.availableUsd : undefined;

  useEffect(() => {
    onAvailableUsdChange(availableUsd);
  }, [availableUsd, onAvailableUsdChange]);

  return null;
}

export function SafeWalletObserver({
  enabled = true,
  onAvailableUsdChange,
}: {
  enabled?: boolean;
  onAvailableUsdChange: (value: number | undefined) => void;
}) {
  const { token } = useAppAuth();
  return (
    <SafeCreditBoundary
      key={token ?? "anon"}
      onError={() => onAvailableUsdChange(undefined)}
    >
      <WalletQueryObserver
        enabled={enabled}
        onAvailableUsdChange={onAvailableUsdChange}
      />
    </SafeCreditBoundary>
  );
}
