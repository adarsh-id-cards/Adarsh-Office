import * as React from "react";
import { OverlaySurface, type OverlaySize } from "@/components/ui/overlay";

interface DrawerProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: string;
  size?: OverlaySize;
  preventClose?: boolean;
  footer?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
}

/**
 * Right-hand slide-over Drawer for organized forms, split assignments,
 * dispatch updates, and step detail workspaces.
 */
export function Drawer({
  open,
  onOpenChange,
  title,
  description,
  size = "md",
  preventClose = false,
  footer,
  children,
  className,
}: DrawerProps): React.ReactElement | null {
  return (
    <OverlaySurface
      open={open}
      onOpenChange={onOpenChange}
      title={title}
      description={description}
      variant="drawer"
      size={size}
      preventClose={preventClose}
      closeLabel="Close drawer"
      footer={footer}
      className={className}
    >
      {children}
    </OverlaySurface>
  );
}
