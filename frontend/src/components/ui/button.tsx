import * as React from "react";
import { Loader2 } from "lucide-react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";

const buttonVariants = cva(
  "inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-[3px] font-medium transition-colors focus-visible:outline-none disabled:pointer-events-none",
  {
    variants: {
      variant: {
        default:
          "bg-blue-700 text-white hover:bg-blue-800 disabled:border disabled:border-slate-300 disabled:bg-slate-200 disabled:text-slate-700",
        secondary:
          "border border-slate-200 bg-slate-100 text-slate-900 hover:bg-slate-200 disabled:border-slate-300 disabled:bg-slate-100 disabled:text-slate-600",
        outline:
          "border border-slate-300 bg-white text-slate-800 hover:bg-slate-50 hover:text-slate-900 disabled:border-slate-300 disabled:bg-slate-100 disabled:text-slate-600",
        ghost: "text-slate-700 hover:bg-slate-100 hover:text-slate-900 disabled:text-slate-500",
        destructive:
          "bg-red-600 text-white hover:bg-red-700 disabled:border disabled:border-slate-300 disabled:bg-slate-200 disabled:text-slate-700",
      },
      size: {
        default: "h-[32px] px-3 text-[13px]",
        sm: "h-[32px] px-2.5 text-[12.5px]",
        lg: "h-[36px] px-4 text-[13.5px]",
        icon: "h-[32px] w-[32px] p-0",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  },
);

export interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {
  isLoading?: boolean;
}

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant, size, type = "button", isLoading, disabled, children, ...props }, ref) => {
    return (
      <button
        type={type}
        disabled={disabled || isLoading}
        className={cn(buttonVariants({ variant, size, className }))}
        ref={ref}
        {...props}
      >
        {isLoading ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
        {children}
      </button>
    );
  },
);
Button.displayName = "Button";
