import * as React from "react";
import { cn } from "@/lib/utils";

const TableStickyContext = React.createContext<boolean>(false);

export interface TableProps extends React.HTMLAttributes<HTMLTableElement> {
  embedded?: boolean;
  stickyHeader?: boolean;
  wrapperClassName?: string;
  footer?: React.ReactNode;
}

export const Table = React.forwardRef<HTMLTableElement, TableProps>(
  (
    { className, embedded = false, stickyHeader = false, wrapperClassName, footer, ...props },
    ref,
  ) => (
    <TableStickyContext.Provider value={stickyHeader}>
      <div
        className={cn(
          "relative flex w-full flex-col bg-white",
          embedded
            ? ""
            : "rounded-[6px] border border-slate-200/90 shadow-[0_1px_2px_rgba(15,23,42,0.03)]",
          wrapperClassName,
          "overflow-hidden",
        )}
      >
        <div
          data-table-scroll-container="true"
          className="relative min-h-0 w-full flex-1 overflow-auto"
        >
          <table
            ref={ref}
            className={cn("w-full caption-bottom text-[0.8125rem]", className)}
            {...props}
          />
        </div>
        {footer ? (
          <div className="shrink-0" data-testid="table-sticky-footer">
            {footer}
          </div>
        ) : null}
      </div>
    </TableStickyContext.Provider>
  ),
);
Table.displayName = "Table";

export const TableHeader = React.forwardRef<
  HTMLTableSectionElement,
  React.HTMLAttributes<HTMLTableSectionElement>
>(({ className, ...props }, ref) => {
  const isSticky = React.useContext(TableStickyContext);
  return (
    <thead
      ref={ref}
      className={cn(
        "border-b border-slate-200/80 bg-slate-50/90",
        isSticky && "sticky top-0 z-10 backdrop-blur-sm",
        className,
      )}
      {...props}
    />
  );
});
TableHeader.displayName = "TableHeader";

export const TableBody = React.forwardRef<
  HTMLTableSectionElement,
  React.HTMLAttributes<HTMLTableSectionElement>
>(({ className, ...props }, ref) => (
  <tbody ref={ref} className={cn("[&_tr:last-child]:border-0", className)} {...props} />
));
TableBody.displayName = "TableBody";

export const TableRow = React.forwardRef<
  HTMLTableRowElement,
  React.HTMLAttributes<HTMLTableRowElement>
>(({ className, ...props }, ref) => (
  <tr
    ref={ref}
    className={cn("border-b border-slate-100 transition-colors hover:bg-slate-50/70", className)}
    {...props}
  />
));
TableRow.displayName = "TableRow";

export const TableHead = React.forwardRef<
  HTMLTableCellElement,
  React.ThHTMLAttributes<HTMLTableCellElement>
>(({ className, ...props }, ref) => (
  <th
    ref={ref}
    className={cn(
      "h-8 whitespace-nowrap px-2 xl:px-3 text-left align-middle text-[0.6875rem] font-semibold uppercase tracking-wider text-slate-500",
      className,
    )}
    {...props}
  />
));
TableHead.displayName = "TableHead";

export const TableCell = React.forwardRef<
  HTMLTableCellElement,
  React.TdHTMLAttributes<HTMLTableCellElement>
>(({ className, ...props }, ref) => (
  <td
    ref={ref}
    className={cn("px-2 py-1.5 align-middle text-[0.8125rem] leading-snug text-slate-700 xl:px-3", className)}
    {...props}
  />
));
TableCell.displayName = "TableCell";
