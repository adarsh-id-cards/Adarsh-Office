import type {
  CatalogCategory,
  CatalogOption,
  CatalogOverviewResponse,
} from "@/types/orders";

export const CATALOG_CATEGORY_META: Record<
  CatalogCategory,
  {
    label: string;
    pluralLabel: string;
    placeholder: string;
    defaultApplicableTo: "id_card" | "lanyard" | "both";
  }
> = {
  card_type: {
    label: "Card Type",
    pluralLabel: "Card Types",
    placeholder: "e.g. PVC Glossy, RFID Mifare",
    defaultApplicableTo: "id_card",
  },
  lanyard_size: {
    label: "Lanyard Size",
    pluralLabel: "Lanyard Sizes",
    placeholder: "e.g. 25 mm",
    defaultApplicableTo: "lanyard",
  },
  holder: {
    label: "Holder",
    pluralLabel: "Holders",
    placeholder: "e.g. Waterproof Zipper Pouch",
    defaultApplicableTo: "both",
  },
  hook: {
    label: "Hook",
    pluralLabel: "Hooks",
    placeholder: "e.g. Carabiner Metal Hook",
    defaultApplicableTo: "lanyard",
  },
  accessory: {
    label: "Accessory",
    pluralLabel: "Accessories",
    placeholder: "e.g. Yoyo Reel, Safety Clip",
    defaultApplicableTo: "both",
  },
};

export function collapseCatalogOptionName(raw: string): string {
  return raw.trim().replace(/\s+/g, " ");
}

export function normalizeCatalogOptionName(raw: string): string {
  return collapseCatalogOptionName(raw).toLowerCase();
}

export function findDuplicateCatalogOption(
  options: CatalogOption[] | undefined,
  candidateName: string,
): CatalogOption | undefined {
  const target = normalizeCatalogOptionName(candidateName);
  if (!target || !options) return undefined;
  return options.find((opt) => normalizeCatalogOptionName(opt.name) === target);
}

export function resolveApplicableTo(
  category: CatalogCategory,
  slot: "id_card" | "lanyard",
): "id_card" | "lanyard" | "both" {
  if (category === "accessory" || category === "holder") {
    return "both";
  }
  if (category === "card_type") {
    return "id_card";
  }
  if (slot === "lanyard") {
    return "lanyard";
  }
  return CATALOG_CATEGORY_META[category].defaultApplicableTo;
}

const OVERVIEW_KEY_BY_CATEGORY: Record<CatalogCategory, keyof CatalogOverviewResponse> = {
  card_type: "card_types",
  lanyard_size: "lanyard_sizes",
  holder: "holders",
  hook: "hooks",
  accessory: "accessories",
};

export function getCatalogOptionsForCategory(
  catalog: CatalogOverviewResponse | undefined,
  category: CatalogCategory,
): CatalogOption[] {
  if (!catalog) return [];
  const key = OVERVIEW_KEY_BY_CATEGORY[category];
  return catalog[key] ?? [];
}

export function appendOptionToCatalogOverview(
  prev: CatalogOverviewResponse | undefined,
  created: CatalogOption,
): CatalogOverviewResponse | undefined {
  if (!prev) return prev;
  const key = OVERVIEW_KEY_BY_CATEGORY[created.category];
  const current = prev[key] ?? [];
  if (current.some((opt) => opt.id === created.id)) {
    return prev;
  }
  return {
    ...prev,
    [key]: [...current, created],
  };
}
