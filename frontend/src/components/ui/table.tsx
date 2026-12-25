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
            : "rounded-[3px] border border-[#CBD5E1] shadow-none",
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
            className={cn(
              "w-full caption-bottom border-collapse text-[0.8125rem]",
              embedded &&
                "[&_th:first-child]:border-l-0 [&_td:first-child]:border-l-0 [&_th:last-child]:border-r-0 [&_td:last-child]:border-r-0 [&_thead_tr:first-child_th]:border-t-0 [&_tbody_tr:last-child_td]:border-b-0",
              className,
            )}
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
        "border-b border-slate-800 bg-[#111827] text-white [&_tr]:border-slate-800 [&_tr]:hover:bg-transparent",
        isSticky && "sticky top-0 z-10",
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
  <tbody ref={ref} className={cn("[&_tr]:h-[44px] [&_tr]:min-h-[44px] [&_tr:last-child]:border-0", className)} {...props} />
));
TableBody.displayName = "TableBody";

export const TableRow = React.forwardRef<
  HTMLTableRowElement,
  React.HTMLAttributes<HTMLTableRowElement>
>(({ className, ...props }, ref) => (
  <tr
    ref={ref}
    className={cn("border-b border-slate-300 transition-colors hover:bg-slate-100", className)}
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
        "h-[36px] min-h-[36px] whitespace-nowrap border-r border-slate-700/70 last:border-r-0 px-2.5 xl:px-3 text-left align-middle text-[13px] font-semibold uppercase tracking-[0.03em] text-white",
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
    className={cn("border-r border-slate-200 last:border-r-0 px-2.5 py-1 align-middle text-[14.5px] font-normal leading-snug text-slate-800 xl:px-3", className)}
    {...props}
  />
));
TableCell.displayName = "TableCell";
