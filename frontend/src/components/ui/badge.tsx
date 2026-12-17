import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";

const badgeVariants = cva(
  "inline-flex items-center gap-1.5 rounded-[4px] px-2 py-0.5 text-[0.71875rem] font-medium leading-tight whitespace-nowrap ring-1 ring-inset",
  {
    variants: {
      variant: {
        default: "bg-blue-50/90 text-blue-700 ring-blue-600/20",
        info: "bg-blue-50/90 text-blue-700 ring-blue-600/20",
        neutral: "bg-slate-100 text-slate-600 ring-slate-500/15",
        success: "bg-emerald-50/90 text-emerald-700 ring-emerald-600/20",
        warning: "bg-amber-50/90 text-amber-800 ring-amber-600/20",
        destructive: "bg-red-50/90 text-red-700 ring-red-600/20",
      },
    },
    defaultVariants: {
      variant: "neutral",
    },
  },
);

const dotColors: Record<NonNullable<VariantProps<typeof badgeVariants>["variant"]>, string> = {
  default: "bg-blue-600",
  info: "bg-blue-600",
  neutral: "bg-slate-400",
  success: "bg-emerald-500",
  warning: "bg-amber-500",
  destructive: "bg-red-500",
};

export interface BadgeProps
  extends React.HTMLAttributes<HTMLSpanElement>,
    VariantProps<typeof badgeVariants> {
  dot?: boolean;
}

export function Badge({
  className,
  variant = "neutral",
  dot = false,
  children,
  ...props
}: BadgeProps): React.ReactElement {
  const safeVariant = variant ?? "neutral";
  return (
    <span className={cn(badgeVariants({ variant: safeVariant }), className)} {...props}>
      {dot ? (
        <span
          className={cn("h-1.5 w-1.5 shrink-0 rounded-[2px]", dotColors[safeVariant])}
          aria-hidden="true"
        />
      ) : null}
      {children}
    </span>
  );
}
