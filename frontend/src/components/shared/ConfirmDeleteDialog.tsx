import * as React from "react";
import { AlertCircle, AlertTriangle, Trash2 } from "lucide-react";
import { Dialog } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";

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
  isPending?: boolean;
  errorMessage?: string | null;
  onConfirm: () => void;
  testId?: string;
}

export function ConfirmDeleteDialog({
  open,
  onOpenChange,
  title,
  description,
  targetName,
  details,
  warningNote,
  confirmLabel = "Delete",
  pendingLabel = "Deleting...",
  isPending = false,
  errorMessage = null,
  onConfirm,
  testId = "confirm-delete-dialog",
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
      <div className="space-y-4" data-testid={testId}>
        <div className="flex items-start gap-3">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-red-100 text-red-600">
            <AlertTriangle className="h-4.5 w-4.5" />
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
          <div className="rounded-[6px] border border-slate-200 bg-slate-50/80 px-3 py-2.5 text-xs">
            <dl className="space-y-1.5">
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

        {warningNote ? (
          <div className="flex items-start gap-2 rounded-[5px] border border-amber-200 bg-amber-50/80 px-3 py-2 text-xs text-amber-900">
            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-600" />
            <span className="leading-relaxed">{warningNote}</span>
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
            variant="destructive"
            size="sm"
            onClick={onConfirm}
            disabled={isPending}
            data-testid="confirm-delete-submit-btn"
          >
            <Trash2 className="h-3.5 w-3.5" />
            {isPending ? pendingLabel : confirmLabel}
          </Button>
        </div>
      </div>
    </Dialog>
  );
}
