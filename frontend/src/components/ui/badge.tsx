import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";

const badgeVariants = cva(
  "inline-flex h-[28px] min-h-[28px] items-center justify-center gap-1.5 rounded-[3px] px-2.5 py-0 text-[13px] font-medium leading-none whitespace-nowrap border",
  {
    variants: {
      variant: {
        default: "bg-[#eff6ff] text-[#1e3a8a] border-[#2563eb]",
        info: "bg-[#eff6ff] text-[#1e3a8a] border-[#2563eb]",
        neutral: "bg-[#f1f5f9] text-[#1e293b] border-[#475569]",
        success: "bg-[#d1fae5] text-[#065f46] border-[#059669]",
        warning: "bg-[#ffedd5] text-[#9a3412] border-[#d97706]",
        destructive: "bg-[#fee2e2] text-[#991b1b] border-[#dc2626]",
      },
    },
    defaultVariants: {
      variant: "neutral",
    },
  },
);

const dotColors: Record<NonNullable<VariantProps<typeof badgeVariants>["variant"]>, string> = {
  default: "bg-[#2563eb]",
  info: "bg-[#2563eb]",
  neutral: "bg-[#475569]",
  success: "bg-[#059669]",
  warning: "bg-[#d97706]",
  destructive: "bg-[#dc2626]",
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
