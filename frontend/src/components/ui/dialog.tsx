import * as React from "react";
import { OverlaySurface } from "@/components/ui/overlay";

interface DialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: string;
  size?: "sm" | "md" | "lg";
  preventClose?: boolean;
  children: React.ReactNode;
  className?: string;
}

export function Dialog({
  open,
  onOpenChange,
  title,
  description,
  size = "md",
  preventClose = false,
  children,
  className,
}: DialogProps): React.ReactElement | null {
  return (
    <OverlaySurface
      open={open}
      onOpenChange={onOpenChange}
      title={title}
      description={description}
      variant="modal"
      size={size}
      preventClose={preventClose}
      closeLabel="Close dialog"
      className={className}
    >
      {children}
    </OverlaySurface>
  );
}
