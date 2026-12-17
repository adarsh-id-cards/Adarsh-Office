import * as React from "react";
import { createPortal } from "react-dom";
import { MoreHorizontal, X } from "lucide-react";
import { cn } from "@/lib/utils";

interface OverflowChipsPopoverProps {
  remainingCount: number;
  title: string;
  triggerLabel?: string;
  testId?: string;
  children: (close: () => void) => React.ReactNode;
}

/**
 * Compact `... (+N)` trigger rendered after the first 3 chips in table cells.
 * Opens a floating portal menu so remaining items never clip inside scrollable tables.
 */
export function OverflowChipsPopover({
  remainingCount,
  title,
  triggerLabel,
  testId,
  children,
}: OverflowChipsPopoverProps): React.ReactElement {
  const [isOpen, setIsOpen] = React.useState(false);
  const triggerRef = React.useRef<HTMLButtonElement>(null);
  const menuRef = React.useRef<HTMLDivElement>(null);
  const [coords, setCoords] = React.useState<{ top: number; left: number }>({ top: 0, left: 0 });

  const computePositionFromEl = React.useCallback((el: HTMLElement | null): { top: number; left: number } | null => {
    if (!el) return null;
    const rect = el.getBoundingClientRect();
    const menuWidth = 280;
    const left = Math.min(Math.max(12, rect.left), window.innerWidth - menuWidth - 12);
    const estHeight = 220;
    const top =
      rect.bottom + estHeight > window.innerHeight - 16
        ? Math.max(12, rect.top - Math.min(estHeight, rect.top - 12))
        : rect.bottom + 6;
    return { top, left };
  }, []);

  const updatePosition = React.useCallback(() => {
    const next = computePositionFromEl(triggerRef.current);
    if (next) setCoords(next);
  }, [computePositionFromEl]);

  React.useLayoutEffect(() => {
    if (!isOpen) return;
    updatePosition();
    const onDocDown = (event: MouseEvent) => {
      const target = event.target as Node;
      if (
        menuRef.current &&
        !menuRef.current.contains(target) &&
        triggerRef.current &&
        !triggerRef.current.contains(target)
      ) {
        setIsOpen(false);
      }
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setIsOpen(false);
    };
    const onViewportChange = () => updatePosition();
    document.addEventListener("mousedown", onDocDown);
    document.addEventListener("keydown", onKey);
    window.addEventListener("scroll", onViewportChange, true);
    window.addEventListener("resize", onViewportChange);
    return () => {
      document.removeEventListener("mousedown", onDocDown);
      document.removeEventListener("keydown", onKey);
      window.removeEventListener("scroll", onViewportChange, true);
      window.removeEventListener("resize", onViewportChange);
    };
  }, [isOpen, updatePosition]);

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          const nextCoords = computePositionFromEl(e.currentTarget);
          if (nextCoords) setCoords(nextCoords);
          setIsOpen((prev) => !prev);
        }}
        title={triggerLabel || `View ${remainingCount} more`}
        aria-label={triggerLabel || `View ${remainingCount} more`}
        aria-expanded={isOpen}
        data-testid={testId}
        className={cn(
          "inline-flex h-6 items-center gap-1 rounded-[4px] border border-slate-200 bg-slate-50 px-1.5 text-[11px] font-semibold text-slate-600 transition-colors hover:border-slate-300 hover:bg-slate-100 hover:text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600",
          isOpen && "border-blue-300 bg-blue-50 text-blue-700",
        )}
      >
        <MoreHorizontal className="h-3.5 w-3.5" />
        <span className="tabular-nums">+{remainingCount}</span>
      </button>

      {isOpen
        ? createPortal(
            <div
              ref={menuRef}
              role="dialog"
              aria-label={title}
              onClick={(e) => e.stopPropagation()}
              style={{ top: coords.top, left: coords.left }}
              className="fixed z-50 w-[280px] max-w-[calc(100vw-24px)] rounded-[6px] border border-slate-200 bg-white p-2.5 shadow-xl"
            >
              <div className="mb-2 flex items-center justify-between border-b border-slate-100 pb-1.5">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                  {title}
                </span>
                <button
                  type="button"
                  onClick={() => setIsOpen(false)}
                  className="rounded-[4px] p-0.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                  aria-label="Close popup"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
              <div className="flex max-h-56 flex-col gap-1.5 overflow-y-auto">
                {children(() => setIsOpen(false))}
              </div>
            </div>,
            document.body,
          )
        : null}
    </>
  );
}
