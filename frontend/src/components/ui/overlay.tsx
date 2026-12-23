import * as React from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";
import { cn } from "@/lib/utils";

export type OverlaySize = "sm" | "md" | "lg" | "xl" | "2xl";

export interface OverlaySurfaceProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: string;
  variant: "modal" | "drawer";
  size?: OverlaySize;
  preventClose?: boolean;
  closeLabel?: string;
  footer?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
}

const MODAL_WIDTH: Record<OverlaySize, string> = {
  sm: "max-w-md",
  md: "max-w-lg",
  lg: "max-w-2xl",
  xl: "max-w-4xl",
  "2xl": "max-w-5xl",
};

const DRAWER_WIDTH: Record<OverlaySize, string> = {
  sm: "sm:max-w-md",
  md: "sm:max-w-lg",
  lg: "sm:max-w-2xl",
  xl: "sm:max-w-3xl",
  "2xl": "sm:max-w-4xl",
};

let activeOverlayCount = 0;

/**
 * Shared accessible overlay shell supporting both centered confirmation modals
 * and right-hand slide-over drawers with top-most Escape handling, Tab focus
 * trapping, focus restoration, and nested scroll locking.
 */
export function OverlaySurface({
  open,
  onOpenChange,
  title,
  description,
  variant,
  size = "md",
  preventClose = false,
  closeLabel,
  footer,
  children,
  className,
}: OverlaySurfaceProps): React.ReactElement | null {
  const titleId = React.useId();
  const descriptionId = React.useId();
  const panelRef = React.useRef<HTMLDivElement>(null);
  const bodyRef = React.useRef<HTMLDivElement>(null);
  const previousFocusRef = React.useRef<HTMLElement | null>(null);
  const onOpenChangeRef = React.useRef(onOpenChange);
  const preventCloseRef = React.useRef(preventClose);

  React.useEffect(() => {
    onOpenChangeRef.current = onOpenChange;
    preventCloseRef.current = preventClose;
  }, [onOpenChange, preventClose]);

  React.useEffect(() => {
    if (!open) return;

    previousFocusRef.current = document.activeElement as HTMLElement | null;
    activeOverlayCount += 1;
    const prevOverflow = document.body.style.overflow;
    if (activeOverlayCount === 1) {
      document.body.style.overflow = "hidden";
    }

    const focusTimer = window.setTimeout(() => {
      if (panelRef.current && !panelRef.current.contains(document.activeElement)) {
        const focusSelector =
          'input:not([disabled]):not([type="hidden"]), select:not([disabled]):not([tabindex="-1"]), textarea:not([disabled]), button:not([disabled]), [tabindex]:not([tabindex="-1"])';
        const firstBodyFocusable = bodyRef.current?.querySelector<HTMLElement>(focusSelector);
        const firstPanelFocusable = panelRef.current.querySelector<HTMLElement>(focusSelector);
        (firstBodyFocusable || firstPanelFocusable || panelRef.current).focus();
      }
    }, 0);

    const handleKeyDown = (event: KeyboardEvent) => {
      const panel = panelRef.current;
      if (!panel) return;
      const allDialogs = document.querySelectorAll('[role="dialog"][aria-modal="true"]');
      const topDialog = allDialogs.length > 0 ? allDialogs[allDialogs.length - 1] : null;
      const isTopMost = !topDialog || topDialog.contains(panel) || topDialog === panel;
      if (!isTopMost) return;

      if (event.defaultPrevented) return;

      if (event.key === "Escape") {
        if (!preventCloseRef.current) {
          onOpenChangeRef.current(false);
        }
      } else if (event.key === "Tab") {
        const focusables = Array.from(
          panel.querySelectorAll<HTMLElement>(
            'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
          ),
        ).filter((el) => el.offsetParent !== null);
        if (focusables.length === 0) return;
        const first = focusables[0]!;
        const last = focusables[focusables.length - 1]!;
        if (event.shiftKey && document.activeElement === first) {
          event.preventDefault();
          last.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first.focus();
        }
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.clearTimeout(focusTimer);
      window.removeEventListener("keydown", handleKeyDown);
      activeOverlayCount = Math.max(0, activeOverlayCount - 1);
      if (activeOverlayCount === 0) {
        document.body.style.overflow = prevOverflow || "";
      }
      if (previousFocusRef.current && document.body.contains(previousFocusRef.current)) {
        previousFocusRef.current.focus();
      }
    };
  }, [open]);

  if (!open) {
    return null;
  }

  const isDrawer = variant === "drawer";

  const overlayNode = (
    <div
      className={cn(
        "animate-overlay-fade-in fixed inset-0 z-50 m-0 flex bg-slate-900/45 backdrop-blur-[1px]",
        isDrawer ? "justify-end" : "items-center justify-center p-2.5 sm:p-4",
      )}
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      aria-describedby={description ? descriptionId : undefined}
      onMouseDown={(event) => {
        if (!isDrawer && !preventClose && event.target === event.currentTarget) {
          onOpenChange(false);
        }
      }}
    >
      <div
        ref={panelRef}
        tabIndex={-1}
        className={cn(
          "relative flex w-full flex-col bg-white focus:outline-none",
          isDrawer
            ? cn(
                "animate-drawer-slide-in h-dvh max-h-dvh border-l border-slate-200 shadow-2xl",
                DRAWER_WIDTH[size],
              )
            : cn(
                "animate-modal-pop-in max-h-[92dvh] rounded-[6px] border border-slate-200 shadow-lg",
                MODAL_WIDTH[size],
              ),
          className,
        )}
      >
        <div className="flex shrink-0 items-start justify-between gap-3 border-b border-slate-200/80 px-4 py-3 sm:px-5 sm:py-3.5">
          <div className="min-w-0">
            <h2 id={titleId} className="text-[0.9375rem] font-semibold leading-snug text-slate-900">
              {title}
            </h2>
            {description ? (
              <p id={descriptionId} className="mt-0.5 text-[12px] leading-normal text-slate-600">
                {description}
              </p>
            ) : null}
          </div>
          <button
            type="button"
            disabled={preventClose}
            onClick={() => !preventClose && onOpenChange(false)}
            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-[5px] border border-slate-300 bg-slate-100 text-slate-700 shadow-2xs transition-colors hover:bg-slate-200 hover:text-slate-900 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-blue-600 disabled:pointer-events-none disabled:bg-slate-100 disabled:text-slate-400"
            aria-label={closeLabel || (isDrawer ? "Close drawer" : "Close dialog")}
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        <div ref={bodyRef} className="min-h-0 flex-1 overflow-y-auto p-3.5 sm:p-5">{children}</div>
        {footer ? (
          <div className="shrink-0 border-t border-slate-200/80 bg-slate-50/70 px-4 py-2.5 sm:px-5 sm:py-3">
            {footer}
          </div>
        ) : null}
      </div>
    </div>
  );

  if (typeof document === "undefined") {
    return overlayNode;
  }

  return createPortal(overlayNode, document.body);
}
