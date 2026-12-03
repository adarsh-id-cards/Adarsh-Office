import * as React from "react";
import { Spinner } from "@/components/ui/spinner";
import type { PaginatedResponse } from "@/types/api";

export function getNextPaginatedPage<T>(
  lastPage: PaginatedResponse<T> | undefined,
  allPages: Array<PaginatedResponse<T> | undefined>,
): number | undefined {
  if (!lastPage) return undefined;
  if (lastPage.next) return allPages.length + 1;
  const loaded = allPages.reduce((sum, p) => sum + (p?.results?.length ?? 0), 0);
  return loaded < (lastPage.count ?? 0) ? allPages.length + 1 : undefined;
}

interface InfiniteScrollSentinelProps {
  hasNextPage: boolean;
  isFetchingNextPage: boolean;
  onLoadMore: () => void;
  totalCount?: number;
  loadedCount?: number;
}

export function InfiniteScrollSentinel({
  hasNextPage,
  isFetchingNextPage,
  onLoadMore,
  totalCount,
  loadedCount,
}: InfiniteScrollSentinelProps): React.ReactElement | null {
  const sentinelRef = React.useRef<HTMLDivElement | null>(null);

  React.useEffect(() => {
    const el = sentinelRef.current;
    if (!el || !hasNextPage || isFetchingNextPage) return;
    if (typeof IntersectionObserver === "undefined") return;

    const scrollParent = el.closest("[data-table-scroll-container='true']") ?? null;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          onLoadMore();
        }
      },
      {
        root: scrollParent,
        rootMargin: "120px",
      },
    );

    observer.observe(el);
    return () => observer.disconnect();
  }, [hasNextPage, isFetchingNextPage, onLoadMore]);

  if (!hasNextPage && !isFetchingNextPage) {
    if (totalCount !== undefined && loadedCount !== undefined && totalCount > 0) {
      return (
        <div className="border-t border-slate-100 bg-slate-50/40 px-4 py-2 text-center text-[11.5px] text-slate-400 tabular-nums">
          Showing all {loadedCount.toLocaleString("en-IN")}
        </div>
      );
    }
    return null;
  }

  return (
    <div
      ref={sentinelRef}
      className="flex items-center justify-center border-t border-slate-100 bg-slate-50/40 px-4 py-2.5 text-xs text-slate-500"
    >
      {isFetchingNextPage ? (
        <Spinner label="Loading more..." />
      ) : (
        <button
          type="button"
          onClick={onLoadMore}
          className="font-medium text-blue-600 hover:underline"
        >
          Load more
          {totalCount !== undefined && loadedCount !== undefined
            ? ` (${loadedCount.toLocaleString("en-IN")} of ${totalCount.toLocaleString("en-IN")})`
            : ""}
        </button>
      )}
    </div>
  );
}
