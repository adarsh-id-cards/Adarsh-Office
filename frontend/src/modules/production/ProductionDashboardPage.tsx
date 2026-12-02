import * as React from "react";
import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import {
  CheckCircle2,
  CreditCard,
  Layers,
  PackageCheck,
  Palette,
  Printer,
  Ribbon,
  Wrench,
} from "lucide-react";
import { productionService } from "@/services/productionService";
import { catalogService } from "@/services/catalogService";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { DatePicker } from "@/components/ui/date-picker";
import { SearchInput } from "@/components/ui/input";
import { Pagination } from "@/components/ui/pagination";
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
    key: "awaiting_design",
    label: "Awaiting Design",
    countKey: "awaiting_design",
    icon: Palette,
  },
  {
    key: "under_design",
    label: "Under Design",
    countKey: "under_design",
    icon: Palette,
  },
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
    key: "lanyards_ready_for_assembly",
    label: "Lanyards Ready for Assembly",
    countKey: "lanyards_ready_for_assembly",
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
  const [categoryFilter, setCategoryFilter] = React.useState<ItemCategory | "">("");
  const [lanyardSizeFilter, setLanyardSizeFilter] = React.useState("");
  const [stageFilter, setStageFilter] = React.useState("");
  const [activeBucket, setActiveBucket] = React.useState("");
  const [dateFrom, setDateFrom] = React.useState("");
  const [dateTo, setDateTo] = React.useState("");
  const [page, setPage] = React.useState(1);
  const [pageSize, setPageSize] = React.useState(20);

  const { data: overview, isError: isOverviewError } = useQuery({
    queryKey: ["production", "overview"],
    queryFn: () => productionService.getOverview(),
  });

  const { data: catalog } = useQuery({
    queryKey: ["catalog", "overview"],
    queryFn: () => catalogService.getCatalogOverview(),
  });

  const { data: queueData, isLoading, isError } = useQuery({
    queryKey: [
      "production",
      "queue",
      {
        search,
        categoryFilter,
        lanyardSizeFilter,
        stageFilter,
        activeBucket,
        dateFrom,
        dateTo,
        page,
        pageSize,
      },
    ],
    queryFn: () =>
      productionService.listQueue({
        search: search.trim() || undefined,
        category: categoryFilter || undefined,
        lanyard_size: lanyardSizeFilter || undefined,
        stage: stageFilter || undefined,
        bucket: activeBucket || undefined,
        date_from: dateFrom || undefined,
        date_to: dateTo || undefined,
        page,
        page_size: pageSize,
      }),
  });

  React.useEffect(() => {
    if (!queueData || queueData.count === 0) return;
    const maxPage = Math.max(1, Math.ceil(queueData.count / pageSize));
    if (page > maxPage) {
      setPage(maxPage);
    }
  }, [queueData, page, pageSize]);

  const handleBucketToggle = (bucketKey: string) => {
    setActiveBucket((prev) => (prev === bucketKey ? "" : bucketKey));
    setPage(1);
  };

  return (
    <div className="flex flex-col space-y-5 lg:h-[calc(100dvh-6.5rem-2px)] lg:overflow-hidden">
      <PageHeader
        title="Production Management"
        subtitle="Design, printing, assembly, and dispatch stages."
        actions={
          activeBucket ? (
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                setActiveBucket("");
                setPage(1);
              }}
            >
              Clear Overview Filter
            </Button>
          ) : undefined
        }
      />

      {/* Production Overview Buckets */}
      {isOverviewError ? (
        <div className="rounded-[10px] border border-red-200 bg-red-50 px-3.5 py-2 text-xs text-red-700">
          Unable to load live production summary counters.
        </div>
      ) : null}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-7">
        {OVERVIEW_BUCKETS.map((b) => {
          const Icon = b.icon;
          const isSelected = activeBucket === b.key;
          const countVal = overview ? overview[b.countKey] : 0;

          return (
            <button
              key={b.key}
              type="button"
              onClick={() => handleBucketToggle(b.key)}
              className={`flex flex-col justify-between rounded-xl border p-3.5 text-left transition-all shadow-[0_1px_2px_rgba(15,23,42,0.03)] ${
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
        <CardHeader className="shrink-0 bg-slate-50/40 px-5 py-3.5">
          <div className="space-y-3">
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-12">
              <div className="sm:col-span-2 lg:col-span-6">
                <SearchInput
                  placeholder="Search by order #, client, or item..."
                  value={search}
                  onChange={(e) => {
                    setSearch(e.target.value);
                    setPage(1);
                  }}
                  onClear={() => {
                    setSearch("");
                    setPage(1);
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
                    setPage(1);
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
                    setPage(1);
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
                    setPage(1);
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
                    setPage(1);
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
                    setPage(1);
                  }}
                  aria-label="Filter by production stage"
                >
                  <option value="">All Workflow Stages</option>
                  <option value="design">Stage: Design</option>
                  <option value="printing">Stage: Printing</option>
                  <option value="assembly">Stage: Assembly (Lanyard)</option>
                  <option value="production_completed">Stage: Production Completed</option>
                  <option value="ready_for_dispatch">Stage: Ready for Dispatch</option>
                  <option value="dispatch">Stage: Dispatch (Lanyard)</option>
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
            <p className="py-10 text-center text-sm text-red-600">
              Unable to load production queue. Please refresh.
            </p>
          ) : (
            <>
              {queueData.results.length === 0 ? (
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
                >
                <TableHeader>
                  <TableRow>
                    <TableHead className="px-5">Order &amp; Client</TableHead>
                    <TableHead className="px-3">Item &amp; Specs</TableHead>
                    <TableHead className="px-3 text-right">Required Qty</TableHead>
                    <TableHead className="px-3">1. Design</TableHead>
                    <TableHead className="px-3">2. Printing</TableHead>
                    <TableHead className="px-3">3. Assembly</TableHead>
                    <TableHead className="px-3">Dispatch Readiness</TableHead>
                    <TableHead className="px-5 text-right">Action</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {queueData.results.map((job) => {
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
                          <Badge dot variant={getDesignBadgeVariant(job.design_status)}>
                            {job.design_status_label}
                          </Badge>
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
                          {isCard ? (
                            <span className="text-xs text-slate-400">N/A</span>
                          ) : (
                            <div>
                              <Badge dot variant={getAssemblyBadgeVariant(job.assembly_status)}>
                                {job.assembly_status_label}
                              </Badge>
                              {job.completed_assembly_quantity > 0 ? (
                                <div className="mt-1 text-xs text-slate-500 tabular-nums">
                                  {job.completed_assembly_quantity.toLocaleString("en-IN")} /{" "}
                                  {job.required_quantity.toLocaleString("en-IN")}
                                </div>
                              ) : null}
                            </div>
                          )}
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
                            className="inline-flex h-7 items-center rounded-md border border-blue-200 bg-blue-50/80 px-2.5 text-xs font-medium text-blue-700 transition-colors hover:bg-blue-100"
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

              {queueData.count > 0 ? (
                <Pagination
                  totalCount={queueData.count}
                  page={page}
                  pageSize={pageSize}
                  onPageChange={setPage}
                  onPageSizeChange={(next) => {
                    setPageSize(next);
                    setPage(1);
                  }}
                />
              ) : null}
            </>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
