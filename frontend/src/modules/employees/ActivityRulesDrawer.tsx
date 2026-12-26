import * as React from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { RefreshCw, Trash2 } from "lucide-react";
import { useUiShellStore } from "@/hooks/useToastStore";
import { ApiClientError } from "@/services/apiClient";
import { employeeService } from "@/services/employeeService";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Drawer } from "@/components/ui/drawer";
import { Input } from "@/components/ui/input";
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
import type { ProductivityRuleDto } from "@/types/employee";

const COMMON_WASTING_PRESETS: Array<{ label: string; pattern: string }> = [
  { label: "YouTube", pattern: "youtube" },
  { label: "Instagram", pattern: "instagram" },
  { label: "Facebook", pattern: "facebook" },
  { label: "Netflix", pattern: "netflix" },
  { label: "Hotstar", pattern: "hotstar" },
  { label: "JioCinema", pattern: "jiocinema" },
  { label: "Spotify", pattern: "spotify" },
  { label: "Reddit", pattern: "reddit" },
  { label: "Twitter / X", pattern: "twitter" },
  { label: "WhatsApp", pattern: "whatsapp" },
  { label: "Games / Steam", pattern: "steam" },
];

function ruleCategoryLabel(cat: ProductivityRuleDto["category"]): string {
  if (cat === "productive") return "Working";
  if (cat === "unproductive") return "Time Wasting";
  return "Not Working";
}

interface ActivityRulesDrawerProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  canManage: boolean;
  defaultCategory?: ProductivityRuleDto["category"];
}

export function ActivityRulesDrawer({
  open,
  onOpenChange,
  canManage,
  defaultCategory = "unproductive",
}: ActivityRulesDrawerProps): React.ReactElement {
  const queryClient = useQueryClient();
  const addToast = useUiShellStore((s) => s.addToast);

  const [filterTab, setFilterTab] = React.useState<"all" | ProductivityRuleDto["category"]>("all");
  const [ruleLabel, setRuleLabel] = React.useState("");
  const [rulePattern, setRulePattern] = React.useState("");
  const [ruleMatchField, setRuleMatchField] = React.useState<"both" | "process_name" | "window_title">("both");
  const [ruleCategory, setRuleCategory] = React.useState<ProductivityRuleDto["category"]>(defaultCategory);
  const [rulePriority, setRulePriority] = React.useState("30");

  React.useEffect(() => {
    if (open) {
      setRuleCategory(defaultCategory);
    }
  }, [open, defaultCategory]);

  const rulesQuery = useQuery({
    queryKey: ["employees", "rules"],
    queryFn: () => employeeService.listRules(),
    enabled: open,
  });

  const addRuleMutation = useMutation({
    mutationFn: (payload?: { label: string; pattern: string; category: ProductivityRuleDto["category"]; priority?: number }) =>
      employeeService.createRule({
        label: (payload?.label ?? ruleLabel).trim(),
        pattern: (payload?.pattern ?? rulePattern).trim().toLowerCase(),
        match_field: ruleMatchField,
        category: payload?.category ?? ruleCategory,
        priority: payload?.priority ?? (parseInt(rulePriority, 10) || 30),
        is_active: true,
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["employees"] });
      setRuleLabel("");
      setRulePattern("");
      addToast({
        title: "Rule Saved & Applied",
        description: "Updated recent 7 days with this classification rule.",
        variant: "success",
      });
    },
    onError: (err) => {
      addToast({
        title: "Could not add rule",
        description: err instanceof ApiClientError ? err.message : "Invalid rule fields.",
        variant: "error",
      });
    },
  });

  const deleteRuleMutation = useMutation({
    mutationFn: (id: string) => employeeService.deleteRule(id),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["employees"] });
    },
  });

  const recalculateMutation = useMutation({
    mutationFn: () => employeeService.recalculateRules(7),
    onSuccess: (res) => {
      void queryClient.invalidateQueries({ queryKey: ["employees"] });
      addToast({
        title: "Recalculated",
        description: `Re-classified ${res.reclassified_samples} activity sample(s).`,
        variant: "success",
      });
    },
  });

  const rules = rulesQuery.data?.results ?? [];
  const filteredRules = React.useMemo(
    () => (filterTab === "all" ? rules : rules.filter((r) => r.category === filterTab)),
    [rules, filterTab],
  );
  const existingPatterns = React.useMemo(
    () => new Set(rules.map((r) => r.pattern.trim().toLowerCase())),
    [rules],
  );

  return (
    <Drawer
      open={open}
      onOpenChange={onOpenChange}
      title="Time Wasting & Activity Configuration"
      description="Configure which apps, websites, or keywords count as Time Wasting, Not Working, or Working."
      size="lg"
    >
      <div className="space-y-4">
        {canManage ? (
          <div className="space-y-3 rounded-[3px] border border-slate-300 bg-slate-50 p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-medium text-slate-800">
                Add App / Website Rule
              </span>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => recalculateMutation.mutate()}
                disabled={recalculateMutation.isPending}
              >
                <RefreshCw className={recalculateMutation.isPending ? "h-3.5 w-3.5 animate-spin" : "h-3.5 w-3.5"} />
                Apply to Last 7 Days
              </Button>
            </div>

            <div className="grid grid-cols-1 gap-2 sm:grid-cols-12">
              <div className="sm:col-span-3">
                <Input
                  value={ruleLabel}
                  onChange={(e) => setRuleLabel(e.target.value)}
                  placeholder="Name (e.g. Hotstar)"
                  data-testid="rule-label-input"
                />
              </div>
              <div className="sm:col-span-3">
                <Input
                  value={rulePattern}
                  onChange={(e) => setRulePattern(e.target.value)}
                  placeholder="Match word (e.g. hotstar)"
                  data-testid="rule-pattern-input"
                />
              </div>
              <div className="sm:col-span-2">
                <Select
                  value={ruleMatchField}
                  onChange={(e) => setRuleMatchField(e.target.value as ProductivityRuleDto["match_field"])}
                >
                  <option value="both">App &amp; Title</option>
                  <option value="process_name">Process</option>
                  <option value="window_title">Window Title</option>
                </Select>
              </div>
              <div className="sm:col-span-2">
                <Select
                  value={ruleCategory}
                  onChange={(e) => setRuleCategory(e.target.value as ProductivityRuleDto["category"])}
                  data-testid="rule-category-select"
                >
                  <option value="unproductive">Time Wasting</option>
                  <option value="neutral">Not Working</option>
                  <option value="productive">Working</option>
                </Select>
              </div>
              <div className="sm:col-span-1">
                <Input
                  type="number"
                  min="1"
                  max="999"
                  value={rulePriority}
                  onChange={(e) => setRulePriority(e.target.value)}
                  title="Priority (lower runs first)"
                />
              </div>
              <div className="sm:col-span-1 flex justify-end">
                <Button
                  type="button"
                  size="sm"
                  onClick={() => addRuleMutation.mutate(undefined)}
                  disabled={!ruleLabel.trim() || !rulePattern.trim() || addRuleMutation.isPending}
                  data-testid="rule-add-btn"
                >
                  Add
                </Button>
              </div>
            </div>

            <div className="border-t border-slate-200 pt-2">
              <p className="mb-1.5 text-[11px] text-slate-600">Quick mark as Time Wasting:</p>
              <div className="flex flex-wrap gap-1.5">
                {COMMON_WASTING_PRESETS.filter((p) => !existingPatterns.has(p.pattern)).map((preset) => (
                  <button
                    key={preset.pattern}
                    type="button"
                    disabled={addRuleMutation.isPending}
                    onClick={() =>
                      addRuleMutation.mutate({
                        label: preset.label,
                        pattern: preset.pattern,
                        category: "unproductive",
                        priority: 35,
                      })
                    }
                    className="rounded-[3px] border border-red-200 bg-white px-2 py-0.5 text-[11px] text-red-700 transition-colors hover:border-red-400 hover:bg-red-50"
                  >
                    + {preset.label}
                  </button>
                ))}
              </div>
            </div>
          </div>
        ) : null}

        <div className="flex flex-wrap items-center gap-1.5">
          {(
            [
              { key: "all", label: `All (${rules.length})` },
              {
                key: "unproductive",
                label: `Time Wasting (${rules.filter((r) => r.category === "unproductive").length})`,
              },
              {
                key: "productive",
                label: `Working (${rules.filter((r) => r.category === "productive").length})`,
              },
              {
                key: "neutral",
                label: `Not Working (${rules.filter((r) => r.category === "neutral").length})`,
              },
            ] as const
          ).map((tab) => (
            <button
              key={tab.key}
              type="button"
              onClick={() => setFilterTab(tab.key)}
              className={
                filterTab === tab.key
                  ? "rounded-[3px] bg-slate-900 px-2.5 py-1 text-xs font-medium text-white"
                  : "rounded-[3px] border border-slate-300 bg-white px-2.5 py-1 text-xs text-slate-700 hover:bg-slate-50"
              }
            >
              {tab.label}
            </button>
          ))}
        </div>

        {rulesQuery.isLoading ? (
          <div className="flex justify-center py-8">
            <Spinner />
          </div>
        ) : (
          <div className="overflow-hidden rounded-[3px] border border-slate-300">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="w-[65px]">PRI</TableHead>
                  <TableHead>LABEL</TableHead>
                  <TableHead>MATCH WORD</TableHead>
                  <TableHead>MATCH</TableHead>
                  <TableHead>TYPE</TableHead>
                  {canManage ? <TableHead className="w-[60px] text-right">DEL</TableHead> : null}
                </TableRow>
              </TableHeader>
              <TableBody>
                {filteredRules.map((r) => (
                  <TableRow key={r.id}>
                    <TableCell className="text-xs text-slate-500">{r.priority}</TableCell>
                    <TableCell className="text-xs font-medium text-slate-900">{r.label}</TableCell>
                    <TableCell className="font-mono text-xs text-slate-700">{r.pattern}</TableCell>
                    <TableCell className="text-xs text-slate-600">{r.match_field}</TableCell>
                    <TableCell>
                      <Badge
                        variant={
                          r.category === "productive"
                            ? "success"
                            : r.category === "unproductive"
                              ? "destructive"
                              : "warning"
                        }
                      >
                        {ruleCategoryLabel(r.category)}
                      </Badge>
                    </TableCell>
                    {canManage ? (
                      <TableCell className="text-right">
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          className="h-[28px] w-[28px] p-0 text-red-600"
                          onClick={() => deleteRuleMutation.mutate(r.id)}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </Button>
                      </TableCell>
                    ) : null}
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
      </div>
    </Drawer>
  );
}
