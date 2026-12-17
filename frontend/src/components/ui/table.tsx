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
        data-table-scroll-container="true"
        className={cn(
          "relative w-full overflow-x-auto bg-white",
          embedded
            ? ""
            : "rounded-[6px] border border-slate-200/90 shadow-[0_1px_2px_rgba(15,23,42,0.03)]",
          wrapperClassName,
        )}
      >
        <table ref={ref} className={cn("w-full caption-bottom text-[0.8125rem]", className)} {...props} />
        {footer}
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
      "h-9 whitespace-nowrap px-3 xl:px-4 text-left align-middle text-[0.6875rem] font-semibold uppercase tracking-wider text-slate-500",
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
    className={cn("px-3 py-2.5 align-middle text-[0.8125rem] leading-snug text-slate-700 xl:px-4", className)}
    {...props}
  />
));
TableCell.displayName = "TableCell";
