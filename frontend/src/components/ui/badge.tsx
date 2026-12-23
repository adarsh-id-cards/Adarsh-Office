import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";

const badgeVariants = cva(
  "inline-flex items-center gap-1.5 rounded-[4px] px-2 py-0.5 text-[0.71875rem] font-semibold leading-tight whitespace-nowrap ring-1 ring-inset",
  {
    variants: {
      variant: {
        default: "bg-blue-600 text-white ring-blue-700",
        info: "bg-blue-600 text-white ring-blue-700",
        neutral: "bg-slate-700 text-white ring-slate-800",
        success: "bg-emerald-600 text-white ring-emerald-700",
        warning: "bg-amber-600 text-white ring-amber-700",
        destructive: "bg-red-600 text-white ring-red-700",
      },
    },
    defaultVariants: {
      variant: "neutral",
    },
  },
);

const dotColors: Record<NonNullable<VariantProps<typeof badgeVariants>["variant"]>, string> = {
  default: "bg-blue-100",
  info: "bg-blue-100",
  neutral: "bg-slate-200",
  success: "bg-emerald-100",
  warning: "bg-amber-100",
  destructive: "bg-red-100",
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
