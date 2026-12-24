import * as React from "react";
import { AlertCircle, AlertTriangle, CheckCircle2, KeyRound, RotateCcw, Save, Trash2 } from "lucide-react";
import { Dialog } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export interface ConfirmDeleteDetail {
  label: string;
  value: React.ReactNode;
}

export interface ConfirmDeleteDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description: string;
  targetName?: string;
  details?: ConfirmDeleteDetail[];
  warningNote?: string;
  confirmLabel?: string;
  pendingLabel?: string;
  requirePin?: boolean;
  icon?: "delete" | "undo" | "save";
  actionTone?: "destructive" | "warning" | "primary";
  isPending?: boolean;
  confirmDisabled?: boolean;
  errorMessage?: string | null;
  children?: React.ReactNode;
  onConfirm: () => void;
  testId?: string;
}

function generateSixDigitPin(): string {
  return String(Math.floor(100000 + Math.random() * 900000));
}

function ConfirmDeleteBody({
  onOpenChange,
  description,
  targetName,
  details,
  warningNote,
  confirmLabel = "Delete",
  pendingLabel = "Deleting...",
  requirePin = true,
  icon = "delete",
  actionTone = "destructive",
  isPending = false,
  confirmDisabled = false,
  errorMessage = null,
  children,
  onConfirm,
  testId = "confirm-delete-dialog",
}: Omit<ConfirmDeleteDialogProps, "open" | "title">): React.ReactElement {
  const [expectedPin] = React.useState<string>(() => generateSixDigitPin());
  const [pinDigits, setPinDigits] = React.useState<string[]>(["", "", "", "", "", ""]);
  const inputRefs = React.useRef<Array<HTMLInputElement | null>>([]);

  const enteredPin = pinDigits.join("");
  const isComplete = enteredPin.length === 6;
  const isPinMatched = !requirePin || (isComplete && enteredPin === expectedPin);
  const isPinMismatch = requirePin && isComplete && enteredPin !== expectedPin;

  const handleDigitChange = (index: number, rawValue: string) => {
    const cleaned = rawValue.replace(/\D/g, "");
    if (!cleaned) {
      setPinDigits((prev) => {
        const next = [...prev];
        next[index] = "";
        return next;
      });
      return;
    }

    if (cleaned.length > 1) {
      const next = [...pinDigits];
      for (let offset = 0; offset < cleaned.length && index + offset < 6; offset += 1) {
        next[index + offset] = cleaned[offset] ?? "";
      }
      setPinDigits(next);
      const nextFocus = Math.min(5, index + cleaned.length);
      inputRefs.current[nextFocus]?.focus();
      return;
    }

    setPinDigits((prev) => {
      const next = [...prev];
      next[index] = cleaned;
      return next;
    });
    if (index < 5) {
      inputRefs.current[index + 1]?.focus();
    }
  };

  const handleDigitKeyDown = (index: number, e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Backspace") {
      if (pinDigits[index]) {
        e.preventDefault();
        setPinDigits((prev) => {
          const next = [...prev];
          next[index] = "";
          return next;
        });
      } else if (index > 0) {
        e.preventDefault();
        setPinDigits((prev) => {
          const next = [...prev];
          next[index - 1] = "";
          return next;
        });
        inputRefs.current[index - 1]?.focus();
      }
    } else if (e.key === "ArrowLeft" && index > 0) {
      e.preventDefault();
      inputRefs.current[index - 1]?.focus();
    } else if (e.key === "ArrowRight" && index < 5) {
      e.preventDefault();
      inputRefs.current[index + 1]?.focus();
    } else if (e.key === "Enter" && isPinMatched && !isPending) {
      e.preventDefault();
      onConfirm();
    }
  };

  const handlePaste = (index: number, e: React.ClipboardEvent<HTMLInputElement>) => {
    const pasted = e.clipboardData.getData("text").replace(/\D/g, "");
    if (!pasted) return;
    e.preventDefault();
    const next = [...pinDigits];
    for (let offset = 0; offset < pasted.length && index + offset < 6; offset += 1) {
      next[index + offset] = pasted[offset] ?? "";
    }
    setPinDigits(next);
    const focusIdx = Math.min(5, index + pasted.length - 1);
    inputRefs.current[focusIdx]?.focus();
  };

  const effectiveWarning =
    warningNote || "This action cannot be undone without re-entering data. Please verify before confirming.";

  const headerToneClass =
    actionTone === "warning"
      ? "bg-amber-100 text-amber-700"
      : actionTone === "primary"
        ? "bg-blue-100 text-blue-700"
        : "bg-red-100 text-red-600";

  return (
    <div className="space-y-3.5" data-testid={testId}>
      <div className="flex items-start gap-3">
        <div className={cn("flex h-9 w-9 shrink-0 items-center justify-center rounded-full", headerToneClass)}>
          {icon === "undo" ? (
            <RotateCcw className="h-4.5 w-4.5" />
          ) : icon === "save" ? (
            <Save className="h-4.5 w-4.5" />
          ) : (
            <AlertTriangle className="h-4.5 w-4.5" />
          )}
        </div>
        <div className="min-w-0 flex-1 space-y-1">
          <p className="text-[0.8125rem] leading-relaxed text-slate-700">{description}</p>
          {targetName ? (
            <p className="text-[0.8125rem] font-semibold text-slate-900 break-words">
              {targetName}
            </p>
          ) : null}
        </div>
      </div>

      {details && details.length > 0 ? (
        <div className="rounded-[6px] border border-slate-200 bg-slate-50/80 px-3 py-2 text-xs">
          <dl className="space-y-1">
            {details.map((row) => (
              <div key={row.label} className="flex items-start justify-between gap-3">
                <dt className="shrink-0 font-medium text-slate-500">{row.label}</dt>
                <dd className="min-w-0 text-right font-semibold text-slate-800 break-words">
                  {row.value}
                </dd>
              </div>
            ))}
          </dl>
        </div>
      ) : null}

      <div
        className={cn(
          "flex items-start gap-2 rounded-[5px] border px-3 py-2 text-xs",
          actionTone === "primary"
            ? "border-blue-200 bg-blue-50/85 text-blue-900"
            : "border-amber-200 bg-amber-50/85 text-amber-900",
        )}
      >
        <AlertTriangle
          className={cn(
            "mt-0.5 h-3.5 w-3.5 shrink-0",
            actionTone === "primary" ? "text-blue-600" : "text-amber-600",
          )}
        />
        <span className="leading-relaxed">{effectiveWarning}</span>
      </div>

      {children}

      {requirePin ? (
        <div className="rounded-[6px] border border-slate-200 bg-slate-50/70 px-3 py-3 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 text-[11.5px] font-semibold text-slate-700">
              <KeyRound className="h-3.5 w-3.5 text-red-600" />
              Enter 6-digit PIN to confirm
            </span>
            <span
              data-testid="confirm-delete-pin-display"
              aria-label={`Security PIN ${expectedPin}`}
              className="inline-flex items-center gap-1 select-all"
            >
              {expectedPin.split("").map((digit, i) => (
                <span
                  key={i}
                  className="inline-flex h-6 w-6 items-center justify-center rounded-[4px] border border-red-200 bg-white font-mono text-xs font-bold text-red-700 shadow-2xs tabular-nums"
                >
                  {digit}
                </span>
              ))}
            </span>
          </div>

          <div
            className="flex items-center justify-between gap-1.5 pt-0.5"
            role="group"
            aria-label="Enter 6-digit confirmation PIN"
          >
            {pinDigits.map((val, idx) => (
              <input
                key={idx}
                ref={(el) => {
                  inputRefs.current[idx] = el;
                }}
                type="text"
                inputMode="numeric"
                pattern="[0-9]*"
                maxLength={1}
                autoComplete="off"
                value={val}
                disabled={isPending}
                onChange={(e) => handleDigitChange(idx, e.target.value)}
                onKeyDown={(e) => handleDigitKeyDown(idx, e)}
                onPaste={(e) => handlePaste(idx, e)}
                aria-label={`PIN digit ${idx + 1}`}
                data-testid={`confirm-delete-pin-box-${idx}`}
                className={cn(
                  "h-10 w-full min-w-0 rounded-[5px] border bg-white text-center font-mono text-base font-bold text-slate-900 shadow-2xs transition-colors focus:outline-none focus:ring-2",
                  isPinMatched
                    ? "border-emerald-400 bg-emerald-50/40 text-emerald-800 focus:ring-emerald-500"
                    : isPinMismatch
                      ? "border-red-300 bg-red-50/40 text-red-700 focus:ring-red-500"
                      : "border-slate-300 focus:border-blue-500 focus:ring-blue-500/30",
                )}
              />
            ))}
          </div>

          {isPinMatched ? (
            <p className="flex items-center gap-1 text-[11px] font-medium text-emerald-700">
              <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
              PIN verified. Ready to continue.
            </p>
          ) : isPinMismatch ? (
            <p className="text-[11px] font-medium text-red-600">
              PIN does not match. Enter the 6 digits shown above.
            </p>
          ) : (
            <p className="text-[11px] text-slate-500">
              Type the 6 digits above into the boxes to enable {confirmLabel}.
            </p>
          )}
        </div>
      ) : null}

      {errorMessage ? (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-[5px] border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700"
        >
          <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-red-600" />
          <span className="leading-relaxed">{errorMessage}</span>
        </div>
      ) : null}

      <div className="flex items-center justify-end gap-2 border-t border-slate-100 pt-3">
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => onOpenChange(false)}
          disabled={isPending}
          data-testid="confirm-delete-cancel-btn"
        >
          Cancel
        </Button>
        <Button
          type="button"
          variant={actionTone === "destructive" ? "destructive" : "default"}
          size="sm"
          onClick={onConfirm}
          disabled={isPending || !isPinMatched || confirmDisabled}
          data-testid="confirm-delete-submit-btn"
          className={cn(
            actionTone === "warning" &&
              "bg-amber-600 text-white hover:bg-amber-700 focus-visible:ring-amber-600",
          )}
        >
          {icon === "undo" ? (
            <RotateCcw className="h-3.5 w-3.5" />
          ) : icon === "save" ? (
            <Save className="h-3.5 w-3.5" />
          ) : (
            <Trash2 className="h-3.5 w-3.5" />
          )}
          {isPending ? pendingLabel : confirmLabel}
        </Button>
      </div>
    </div>
  );
}

export function ConfirmDeleteDialog({
  open,
  onOpenChange,
  title,
  isPending = false,
  ...bodyProps
}: ConfirmDeleteDialogProps): React.ReactElement | null {
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!isPending) onOpenChange(next);
      }}
      title={title}
      size="sm"
      preventClose={isPending}
    >
      {open ? (
        <ConfirmDeleteBody
          onOpenChange={onOpenChange}
          isPending={isPending}
          {...bodyProps}
        />
      ) : null}
    </Dialog>
  );
}
