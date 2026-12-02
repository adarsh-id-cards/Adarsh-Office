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
