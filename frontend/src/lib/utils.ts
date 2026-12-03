import { type ClassValue, clsx } from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...inputs: ClassValue[]): string {
  return twMerge(clsx(inputs));
}

export function formatDateTimeIST(isoString: string | null | undefined): string {
  if (!isoString) {
    return "Never";
  }
  try {
    return new Intl.DateTimeFormat("en-IN", {
      dateStyle: "medium",
      timeStyle: "short",
      timeZone: "Asia/Kolkata",
    }).format(new Date(isoString));
  } catch {
    return isoString;
  }
}

export function formatShortDate(dateString: string | null | undefined): string {
  if (!dateString) {
    return "—";
  }
  try {
    // Handle pure YYYY-MM-DD cleanly without UTC day shifts
    const parts = dateString.split("-");
    if (parts.length === 3 && dateString.length === 10) {
      const year = Number(parts[0]);
      const month = Number(parts[1]);
      const day = Number(parts[2]);
      if (year && month && day) {
        return new Intl.DateTimeFormat("en-IN", {
          day: "numeric",
          month: "short",
          year: "numeric",
        }).format(new Date(year, month - 1, day));
      }
    }
    return new Intl.DateTimeFormat("en-IN", {
      day: "numeric",
      month: "short",
      year: "numeric",
      timeZone: "Asia/Kolkata",
    }).format(new Date(dateString));
  } catch {
    return dateString;
  }
}

export function formatCurrentBusinessDate(date: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-IN", {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "Asia/Kolkata",
  }).format(date);
}

export function formatElapsedDuration(
  startIso: string | null | undefined,
  endIso?: string | null,
): string {
  if (!startIso) return "—";
  const startMs = new Date(startIso).getTime();
  const endMs = endIso ? new Date(endIso).getTime() : Date.now();
  if (Number.isNaN(startMs) || Number.isNaN(endMs)) return "—";
  const diffMins = Math.max(0, Math.floor((endMs - startMs) / 60_000));
  if (diffMins < 1) return "Just now";
  if (diffMins < 60) return `${diffMins}m`;
  const hours = Math.floor(diffMins / 60);
  const mins = diffMins % 60;
  if (hours < 24) return mins > 0 ? `${hours}h ${mins}m` : `${hours}h`;
  const days = Math.floor(hours / 24);
  const remHours = hours % 24;
  return remHours > 0 ? `${days}d ${remHours}h` : `${days}d`;
}

export function getOrderStageBadgeVariant(
  stageKey: string | undefined,
  fallbackStatus?: string,
): "default" | "neutral" | "success" | "warning" | "destructive" {
  switch (stageKey) {
    case "completed":
    case "ready_to_dispatch":
      return "success";
    case "in_printing":
    case "in_making":
      return "default";
    case "partial_dispatch":
      return "warning";
    case "cancelled":
      return "destructive";
    case "in_queue":
    case "draft":
      return "neutral";
    default:
      if (fallbackStatus === "completed") return "success";
      if (fallbackStatus === "cancelled") return "destructive";
      if (fallbackStatus === "partially_completed") return "warning";
      if (fallbackStatus === "confirmed" || fallbackStatus === "in_progress") return "default";
      return "neutral";
  }
}
