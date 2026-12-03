/**
 * TypeScript interfaces for the office-managed Labour module and labour making assignments.
 */
import type { ItemCategory, OrderStatus } from "@/types/orders";
import type { MakingLocation, MakingStatus, PrintingStatus } from "@/types/production";

export interface RequiredMaterialLine {
  key: string;
  name: string;
  quantity: number;
  unit: string;
  on_hand_quantity?: number;
  more_to_give_quantity?: number;
}

export interface LabourMaterialBalance {
  key: string;
  name: string;
  unit: string;
  is_custom: boolean;
  required_quantity: number;
  on_hand_quantity: number;
  total_given_quantity: number;
  total_returned_quantity: number;
  total_used_quantity: number;
  more_to_give_quantity: number;
  extra_on_hand_quantity: number;
}

export type MaterialTransactionType = "given" | "returned" | "used";

export interface LabourMaterialTransactionRecord {
  id: string;
  labourer: string;
  transaction_type: MaterialTransactionType;
  transaction_type_label: string;
  material_name: string;
  unit: string;
  quantity: number;
  production_job: string | null;
  order_number: string;
  item_name: string;
  notes: string;
  recorded_at: string;
  created_by_username: string;
  created_at: string;
}

export interface LabourMaterialsLedgerResponse {
  balances: LabourMaterialBalance[];
  transactions: LabourMaterialTransactionRecord[];
  suggested_units: string[];
}

export interface LabourerActiveJobSummary {
  assignment_id: string;
  job_id: string;
  order_id: string;
  order_number: string;
  client_name: string;
  item_name: string;
  assigned_quantity: number;
  ordered_quantity: number;
  printing_status: PrintingStatus;
  printing_status_label: string;
  making_status: MakingStatus;
  making_status_label: string;
  making_assigned_at: string | null;
  updated_at: string;
  required_materials?: RequiredMaterialLine[];
}

export interface LabourerRecord {
  id: string;
  name: string;
  contact_number: string;
  is_active: boolean;
  is_archived: boolean;
  joined_date: string;
  notes: string;
  active_jobs_count: number;
  completed_jobs_count: number;
  active_pieces_count: number;
  active_jobs?: LabourerActiveJobSummary[];
  active_materials_summary?: RequiredMaterialLine[];
  material_balances?: LabourMaterialBalance[];
  created_at: string;
  updated_at: string;
}

export interface LabourMakingAssignmentRecord {
  assignment_id: string;
  job_id: string;
  order_id: string;
  order_number: string;
  order_date: string;
  order_status: OrderStatus;
  client_id: string;
  client_name: string;
  order_item_id: string;
  line_number: number;
  item_name: string;
  category: ItemCategory;
  category_label: string;
  spec_summary: string;
  assigned_quantity: number;
  ordered_quantity: number;
  required_quantity: number;
  required_materials?: RequiredMaterialLine[];
  dispatched_quantity: number;
  remaining_quantity: number;
  printing_status: PrintingStatus;
  printing_status_label: string;
  successful_printed_quantity: number;
  making_location: MakingLocation;
  making_location_label: string;
  making_status: MakingStatus;
  making_status_label: string;
  making_labourer: string | null;
  making_labourer_name: string;
  making_labourer_contact: string;
  making_notes: string;
  making_assigned_at: string | null;
  making_completed_at: string | null;
  is_production_completed: boolean;
  is_ready_for_dispatch: boolean;
  updated_at: string;
}
