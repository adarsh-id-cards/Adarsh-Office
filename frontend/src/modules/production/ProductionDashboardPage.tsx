import * as React from "react";
import { Link } from "react-router-dom";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import {
  CheckCircle2,
  CreditCard,
  Layers,
  PackageCheck,
  Printer,
  Ribbon,
  RotateCcw,
  Wrench,
} from "lucide-react";
import { useDebouncedValue } from "@/hooks/useDebouncedValue";
import { productionService } from "@/services/productionService";
import { catalogService } from "@/services/catalogService";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { DatePicker } from "@/components/ui/date-picker";
import { SearchInput } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  InfiniteScrollSentinel,
  getNextPaginatedPage,
} from "@/components/shared/InfiniteScrollSentinel";
import { PageHeader } from "@/components/shared/PageHeader";
import { formatShortDate } from "@/lib/utils";
import type { ItemCategory } from "@/types/orders";
import type {
  AssemblyStatus,
  DesignStatus,
  PrintingStatus,
  ProductionOverviewCounts,
} from "@/types/production";

export function getDesignBadgeVariant(
  status: DesignStatus,
): "default" | "neutral" | "success" | "warning" {
  switch (status) {
    case "completed":
    case "approved":
      return "success";
    case "review_required":
      return "warning";
    case "in_progress":
      return "default";
    default:
      return "neutral";
  }
}

export function getPrintingBadgeVariant(
  status: PrintingStatus,
): "default" | "neutral" | "success" | "warning" {
  switch (status) {
    case "completed":
      return "success";
    case "partially_printed":
      return "warning";
    case "in_progress":
      return "default";
    default:
      return "neutral";
  }
}

export function getAssemblyBadgeVariant(
  status: AssemblyStatus,
): "default" | "neutral" | "success" | "warning" {
  switch (status) {
    case "completed":
      return "success";
    case "ready_for_assembly":
    case "in_progress":
      return "default";
    case "partially_completed":
      return "warning";
    default:
      return "neutral";
  }
}

interface OverviewBucketCard {
  key: string;
  label: string;
  countKey: keyof ProductionOverviewCounts;
  icon: React.ComponentType<{ className?: string }>;
}

const OVERVIEW_BUCKETS: OverviewBucketCard[] = [
  {
    key: "awaiting_printing",
    label: "Awaiting Printing",
    countKey: "awaiting_printing",
    icon: Printer,
  },
  {
    key: "currently_printing",
    label: "Currently Printing",
    countKey: "currently_printing",
    icon: Printer,
  },
  {
    key: "in_making",
    label: "In Making",
    countKey: "in_making",
    icon: Wrench,
  },
  {
    key: "incomplete_production",
    label: "Incomplete Production",
    countKey: "incomplete_production",
    icon: Layers,
  },
  {
    key: "ready_for_dispatch",
    label: "Ready for Dispatch",
    countKey: "ready_for_dispatch",
    icon: PackageCheck,
  },
];

export function ProductionDashboardPage(): React.ReactElement {
  const [search, setSearch] = React.useState("");
  const debouncedSearch = useDebouncedValue(search, 220);
  const [categoryFilter, setCategoryFilter] = React.useState<ItemCategory | "">("");
  const [lanyardSizeFilter, setLanyardSizeFilter] = React.useState("");
  const [stageFilter, setStageFilter] = React.useState("");
  const [activeBucket, setActiveBucket] = React.useState("");
  const [dateFrom, setDateFrom] = React.useState("");
  const [dateTo, setDateTo] = React.useState("");

  const hasFilters = Boolean(
    search.trim() || categoryFilter || lanyardSizeFilter || stageFilter || activeBucket || dateFrom || dateTo,
  );

  const clearAllFilters = () => {
    setSearch("");
    setCategoryFilter("");
    setLanyardSizeFilter("");
    setStageFilter("");
    setActiveBucket("");
    setDateFrom("");
    setDateTo("");
  };

  const { data: overview, isError: isOverviewError } = useQuery({
    queryKey: ["production", "overview"],
    queryFn: () => productionService.getOverview(),
  });

  const { data: catalog } = useQuery({
    queryKey: ["catalog", "overview"],
    queryFn: () => catalogService.getCatalogOverview(),
  });

  const {
    data: queueData,
    isLoading,
    isError,
    refetch,
    hasNextPage,
    isFetchingNextPage,
    fetchNextPage,
  } = useInfiniteQuery({
    queryKey: [
      "production",
      "queue",
      {
        search: debouncedSearch,
        categoryFilter,
        lanyardSizeFilter,
        stageFilter,
        activeBucket,
        dateFrom,
        dateTo,
      },
    ],
    initialPageParam: 1,
    queryFn: ({ pageParam }) =>
      productionService.listQueue({
        search: debouncedSearch.trim() || undefined,
        category: categoryFilter || undefined,
        lanyard_size: lanyardSizeFilter || undefined,
        stage: stageFilter || undefined,
        bucket: activeBucket || undefined,
        date_from: dateFrom || undefined,
        date_to: dateTo || undefined,
        page: pageParam,
        page_size: 25,
      }),
    getNextPageParam: getNextPaginatedPage,
  });

  const jobs = React.useMemo(
    () => queueData?.pages.flatMap((p) => p?.results ?? []) ?? [],
    [queueData],
  );
  const totalJobsCount = queueData?.pages[0]?.count ?? jobs.length;

  const handleBucketToggle = (bucketKey: string) => {
    setActiveBucket((prev) => (prev === bucketKey ? "" : bucketKey));
  };

  return (
    <div className="flex flex-col space-y-4 lg:h-[calc(100dvh-6rem-2px)] lg:overflow-hidden">
      <PageHeader
        title="Production Management"
        subtitle="Printing, making (office / labour), and dispatch readiness."
        actions={
          hasFilters ? (
            <Button variant="outline" size="sm" onClick={clearAllFilters}>
              <RotateCcw className="h-3.5 w-3.5" />
              Clear Filters
            </Button>
          ) : undefined
        }
      />

      {/* Production Overview Buckets */}
      {isOverviewError ? (
        <div className="rounded-[4px] border border-red-200 bg-red-50 px-3.5 py-2 text-xs text-red-700">
          Unable to load live production summary counters.
        </div>
      ) : null}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
        {OVERVIEW_BUCKETS.map((b) => {
          const Icon = b.icon;
          const isSelected = activeBucket === b.key;
          const countVal = overview ? (overview[b.countKey] ?? 0) : 0;

          return (
            <button
              key={b.key}
              type="button"
              onClick={() => handleBucketToggle(b.key)}
              className={`flex flex-col justify-between rounded-[6px] border p-3.5 text-left transition-all shadow-[0_1px_2px_rgba(15,23,42,0.03)] ${
                isSelected
                  ? "border-blue-600 bg-blue-50/60 ring-1 ring-blue-600"
                  : "border-slate-200/80 bg-white hover:border-slate-300 hover:bg-slate-50/50"
              }`}
            >
              <div className="flex items-start justify-between gap-2">
                <span className="text-[11.5px] font-medium leading-snug text-slate-600">
                  {b.label}
                </span>
                <Icon
                  className={`h-3.5 w-3.5 shrink-0 mt-0.5 ${
                    isSelected ? "text-blue-600" : "text-slate-400"
                  }`}
                />
              </div>
              <p className="mt-2.5 text-xl font-semibold tracking-tight text-slate-900 tabular-nums">
                {countVal.toLocaleString("en-IN")}
              </p>
            </button>
          );
        })}
      </div>

      {/* Production Queue Filters & Table */}
      <Card className="flex flex-col overflow-hidden lg:min-h-0 lg:flex-1">
        <CardHeader className="shrink-0 bg-slate-50/40 px-4 py-3">
          <div className="space-y-3">
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-12">
              <div className="sm:col-span-2 lg:col-span-6">
                <SearchInput
                  placeholder="Search by order #, client, or item..."
                  value={search}
                  onChange={(e) => {
                    setSearch(e.target.value);
                  }}
                  onClear={() => {
                    setSearch("");
                  }}
                  aria-label="Search production queue"
                  className="bg-white"
                />
              </div>

              <div className="lg:col-span-3">
                <DatePicker
                  value={dateFrom}
                  onChange={(v) => {
                    setDateFrom(v);
                  }}
                  placeholder="From date"
                  ariaLabel="Date from"
                />
              </div>

              <div className="lg:col-span-3">
                <DatePicker
                  value={dateTo}
                  onChange={(v) => {
                    setDateTo(v);
                  }}
                  placeholder="To date"
                  ariaLabel="Date to"
                  align="right"
                />
              </div>
            </div>

            <div className="grid gap-3 sm:grid-cols-3">
              <div>
                <Select
                  value={categoryFilter}
                  onChange={(e) => {
                    const nextCat = e.target.value as ItemCategory | "";
                    setCategoryFilter(nextCat);
                    if (nextCat === "id_card") {
                      setLanyardSizeFilter("");
                    }
                  }}
                  aria-label="Filter by item category"
                >
                  <option value="">All Categories</option>
                  <option value="id_card">ID Card Items</option>
                  <option value="lanyard">Lanyard Items</option>
                </Select>
              </div>

              <div>
                <Select
                  value={lanyardSizeFilter}
                  disabled={categoryFilter === "id_card"}
                  onChange={(e) => {
                    setLanyardSizeFilter(e.target.value);
                  }}
                  aria-label="Filter by lanyard size"
                >
                  <option value="">
                    {categoryFilter === "id_card" ? "Lanyard Size (N/A)" : "All Lanyard Sizes"}
                  </option>
                  {(catalog?.lanyard_sizes || []).map((sz) => (
                    <option key={sz.id} value={sz.id}>
                      {sz.name} ({sz.batch_capacity || 30}/batch)
                    </option>
                  ))}
                </Select>
              </div>

              <div>
                <Select
                  value={stageFilter}
                  onChange={(e) => {
                    setStageFilter(e.target.value);
                  }}
                  aria-label="Filter by production stage"
                >
                  <option value="">All Workflow Stages</option>
                  <option value="printing">Stage: Printing</option>
                  <option value="assembly">Stage: Making</option>
                  <option value="production_completed">Stage: Production Completed</option>
                  <option value="ready_for_dispatch">Stage: Ready for Dispatch</option>
                  <option value="dispatch">Stage: Dispatch</option>
                </Select>
              </div>
            </div>
          </div>
        </CardHeader>

        <CardContent className="flex flex-col p-0 lg:min-h-0 lg:flex-1">
          {isLoading ? (
            <div className="py-12 text-center">
              <Spinner label="Loading production queue..." />
            </div>
          ) : isError || !queueData ? (
            <div className="py-10 text-center">
              <p className="text-sm text-red-600">Unable to load production queue.</p>
              <Button variant="outline" size="sm" className="mt-3" onClick={() => void refetch()}>
                Retry
              </Button>
            </div>
          ) : (
            <>
              {jobs.length === 0 ? (
                <div className="px-4 py-12 text-center">
                  <Printer className="mx-auto h-7 w-7 text-slate-300" />
                  <p className="mt-2 text-sm font-medium text-slate-800">
                    No production items match the current filters
                  </p>
                  <p className="mt-1 text-[13px] text-slate-500">
                    Order items enter the production queue upon order creation.
                  </p>
                </div>
              ) : (
                <Table
                  embedded
                  stickyHeader
                  wrapperClassName="lg:min-h-0 lg:flex-1 overflow-y-auto"
                  footer={
                    <InfiniteScrollSentinel
                      hasNextPage={Boolean(hasNextPage)}
                      isFetchingNextPage={isFetchingNextPage}
                      onLoadMore={() => void fetchNextPage()}
                      totalCount={totalJobsCount}
                      loadedCount={jobs.length}
                    />
                  }
                >
                <TableHeader>
                  <TableRow>
                    <TableHead className="px-5">Order &amp; Client</TableHead>
                    <TableHead className="px-3">Item &amp; Specs</TableHead>
                    <TableHead className="px-3 text-right">Required Qty</TableHead>
                    <TableHead className="px-3">1. Printing</TableHead>
                    <TableHead className="px-3">2. Making</TableHead>
                    <TableHead className="px-3">3. Dispatch Readiness</TableHead>
                    <TableHead className="px-5 text-right">Action</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {jobs.map((job) => {
                    const isCard = job.item.category === "id_card";
                    return (
                      <TableRow key={job.id}>
                        <TableCell className="px-5">
                          <div className="flex items-center gap-1.5">
                            <Link
                              to={`/orders/${job.item.order_id}`}
                              className="font-semibold text-blue-600 tabular-nums hover:underline"
                            >
                              {job.item.order_number}
                            </Link>
                          </div>
                          <Link
                            to={`/clients/${job.item.client_id}`}
                            className="mt-0.5 block max-w-[190px] truncate text-[13px] font-medium text-slate-800 hover:text-blue-600 hover:underline"
                            title={job.item.client_name}
                          >
                            {job.item.client_name}
                          </Link>
                          <span className="text-[11.5px] text-slate-400">
                            {formatShortDate(job.item.order_date)}
                          </span>
                        </TableCell>

                        <TableCell className="px-3">
                          <Link
                            to={`/production/jobs/${job.id}`}
                            className="font-semibold text-slate-900 hover:text-blue-600 hover:underline"
                          >
                            {job.item.item_name}
                          </Link>
                          <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs text-slate-500">
                            <span className="inline-flex items-center gap-1 font-medium text-slate-600">
                              {isCard ? (
                                <>
                                  <CreditCard className="h-3 w-3" />
                                  ID Card
                                </>
                              ) : (
                                <>
                                  <Ribbon className="h-3 w-3" />
                                  Lanyard
                                </>
                              )}
                            </span>
                            <span>&middot;</span>
                            {isCard ? (
                              <span className="text-slate-500">
                                {job.item.card_orientation_label} &middot; {job.item.card_printing_label}
                              </span>
                            ) : (
                              <span className="text-slate-600">
                                {job.item.lanyard_size_option_detail?.name || "Size"} ({job.batch_capacity}
                                /batch)
                              </span>
                            )}
                          </div>
                        </TableCell>

                        <TableCell className="px-3 text-right font-semibold text-slate-900 tabular-nums whitespace-nowrap">
                          <div>{job.required_quantity.toLocaleString("en-IN")}</div>
                          {(job.item.allocated_from_surplus_quantity ?? 0) > 0 ? (
                            <div className="text-[11px] font-normal text-slate-500">
                              of {job.item.ordered_quantity.toLocaleString("en-IN")} ({job.item.allocated_from_surplus_quantity} prev)
                            </div>
                          ) : null}
                        </TableCell>

                        <TableCell className="px-3 whitespace-nowrap">
                          <Badge dot variant={getPrintingBadgeVariant(job.printing_status)}>
                            {job.printing_status_label}
                          </Badge>
                          <div className="mt-1 text-xs text-slate-500 tabular-nums">
                            {job.successful_printed_quantity.toLocaleString("en-IN")} /{" "}
                            {job.required_quantity.toLocaleString("en-IN")} good
                            {job.total_rejected_quantity > 0 ? (
                              <span className="ml-1 text-red-600">
                                ({job.total_rejected_quantity} waste)
                              </span>
                            ) : null}
                          </div>
                        </TableCell>

                        <TableCell className="px-3 whitespace-nowrap">
                          <Badge
                            dot
                            variant={
                              job.making_status === "completed"
                                ? "success"
                                : job.making_status === "in_progress"
                                  ? "info"
                                  : "neutral"
                            }
                          >
                            {job.making_status_label || "Not Started"}
                          </Badge>
                          <div className="mt-1 text-xs text-slate-500">
                            {job.making_assignments && job.making_assignments.length > 1
                              ? `Split (${job.making_assignments.length} workers)`
                              : job.making_location === "by_labour"
                                ? job.making_labourer_name || "By Labour"
                                : job.making_location === "in_office"
                                  ? "In Office"
                                  : "Unassigned"}
                          </div>
                        </TableCell>

                        <TableCell className="px-3 whitespace-nowrap">
                          {job.is_ready_for_dispatch ? (
                            <Badge variant="success">
                              <CheckCircle2 className="h-3 w-3" />
                              Ready ({job.ready_for_packing_quantity.toLocaleString("en-IN")})
                            </Badge>
                          ) : (
                            <span className="text-xs text-slate-500 tabular-nums">
                              Pending ({job.quantity_pending.toLocaleString("en-IN")})
                            </span>
                          )}
                        </TableCell>

                        <TableCell className="px-5 text-right whitespace-nowrap">
                          <Link
                            to={`/production/jobs/${job.id}`}
                            className="inline-flex h-7 items-center rounded-[4px] border border-blue-200 bg-blue-50/80 px-2.5 text-xs font-medium text-blue-700 transition-colors hover:bg-blue-100"
                            data-testid={`manage-job-${job.id}`}
                          >
                            Manage
                          </Link>
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
              )}
            </>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
