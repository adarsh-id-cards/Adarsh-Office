/**
 * Minimal Zustand store for transient UI notifications (toasts) and mobile sidebar state.
 * Note: All server and authentication data is managed via TanStack Query — never stored in localStorage.
 */
import { create } from "zustand";

export type ToastVariant = "default" | "success" | "warning" | "error";

export interface ToastMessage {
  id: string;
  title: string;
  description?: string;
  variant: ToastVariant;
}

interface UiShellState {
  isMobileSidebarOpen: boolean;
  setMobileSidebarOpen: (open: boolean) => void;
  toggleMobileSidebar: () => void;
  isSidebarCollapsed: boolean;
  toggleSidebarCollapsed: () => void;
  toasts: ToastMessage[];
  addToast: (toast: Omit<ToastMessage, "id">) => void;
  dismissToast: (id: string) => void;
}

const toastTimers = new Map<string, number>();

export const useUiShellStore = create<UiShellState>((set) => ({
  isMobileSidebarOpen: false,
  setMobileSidebarOpen: (open: boolean) => set({ isMobileSidebarOpen: open }),
  toggleMobileSidebar: () =>
    set((state) => ({ isMobileSidebarOpen: !state.isMobileSidebarOpen })),
  isSidebarCollapsed:
    typeof window !== "undefined" &&
    typeof window.localStorage?.getItem === "function" &&
    window.localStorage.getItem("officeSidebarCollapsed") === "true",
  toggleSidebarCollapsed: () =>
    set((state) => {
      const next = !state.isSidebarCollapsed;
      try {
        window.localStorage.setItem("officeSidebarCollapsed", String(next));
      } catch {
        // ignore storage errors
      }
      return { isSidebarCollapsed: next };
    }),
  toasts: [],
  addToast: (toast) => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    set((state) => ({
      toasts: [...state.toasts.slice(-2), { ...toast, id }],
    }));
    const duration = toast.variant === "error" ? 6000 : 3500;
    const timerId = window.setTimeout(() => {
      toastTimers.delete(id);
      set((state) => ({
        toasts: state.toasts.filter((item) => item.id !== id),
      }));
    }, duration);
    toastTimers.set(id, timerId);
  },
  dismissToast: (id: string) => {
    const existingTimer = toastTimers.get(id);
    if (existingTimer !== undefined) {
      window.clearTimeout(existingTimer);
      toastTimers.delete(id);
    }
    set((state) => ({
      toasts: state.toasts.filter((item) => item.id !== id),
    }));
  },
}));
