export type EmployeeLiveStatus = "active" | "idle" | "off_shift" | "offline";

export type ActivityCategory = "productive" | "neutral" | "unproductive" | "idle";

export interface EmployeeDailySummaryDto {
  productive_seconds: number;
  neutral_seconds: number;
  unproductive_seconds: number;
  idle_seconds: number;
  working_seconds?: number;
  not_working_seconds?: number;
  wasting_seconds?: number;
  total_active_seconds: number;
  total_tracked_seconds: number;
  productive_hours: number;
  working_hours?: number;
  not_working_hours?: number;
  wasting_hours?: number;
  total_hours: number;
  productivity_score: number;
  first_seen_at: string | null;
  last_seen_at: string | null;
  pc_started_at?: string | null;
  pc_ended_at?: string | null;
}

export interface EmployeeDeviceDto {
  id: string;
  device_name: string;
  machine_guid: string;
  os_version: string;
  agent_version: string;
  token_prefix: string;
  is_active: boolean;
  last_seen_at: string | null;
  last_ip: string | null;
  current_app: string;
  current_window_title: string;
  current_status: EmployeeLiveStatus;
  live_status: EmployeeLiveStatus;
  installed_software: string[];
  created_at: string;
}

export interface EmployeeDto {
  id: string;
  user: string | null;
  user_username: string | null;
  employee_code: string;
  full_name: string;
  department: string;
  designation: string;
  email: string;
  phone: string;
  work_shift_hours: string;
  track_only_shift_hours: boolean;
  shift_start_time: string;
  shift_end_time: string;
  idle_threshold_seconds: number;
  is_active: boolean;
  is_archived: boolean;
  notes: string;
  devices_count: number;
  live_status: EmployeeLiveStatus;
  current_app: string;
  current_window_title: string;
  last_seen_at: string | null;
  today_summary: EmployeeDailySummaryDto;
  devices?: EmployeeDeviceDto[];
  created_at: string;
  updated_at: string;
}

export interface EmployeeTeamStats {
  active_count: number;
  idle_count: number;
  off_shift_count?: number;
  offline_count: number;
  total_productive_hours: number;
  avg_productive_hours: number;
  team_productivity_score: number;
}

export interface EmployeeListResponse {
  date: string;
  count: number;
  agent_exe_available: boolean;
  team_stats: EmployeeTeamStats;
  results: EmployeeDto[];
}

export interface EmployeeHourlyActivityItem {
  app: string;
  category: ActivityCategory;
  seconds: number;
  minutes: number;
}

export interface EmployeeHourlyReason {
  reason: string;
  seconds: number;
}

export interface EmployeeHourlyTimelineSegment {
  start_minute: number;
  end_minute: number;
  minutes: number;
  status: "working" | "not_working" | "wasting" | "off";
  seconds: number;
  reasons: EmployeeHourlyReason[];
}

export interface EmployeeHourlyBucket {
  hour: number;
  productive_seconds: number;
  neutral_seconds: number;
  unproductive_seconds: number;
  idle_seconds: number;
  untracked_seconds?: number;
  genuine_work_seconds?: number;
  passive_seconds?: number;
  top_activities?: EmployeeHourlyActivityItem[];
  working_reasons?: EmployeeHourlyReason[];
  not_working_reasons?: EmployeeHourlyReason[];
  wasting_reasons?: EmployeeHourlyReason[];
  segments?: EmployeeHourlyTimelineSegment[];
}

export interface WorkConclusionSessionDto {
  app: string;
  process_name: string;
  is_browser: boolean;
  category: ActivityCategory;
  open_seconds: number;
  active_work_seconds: number;
  passive_seconds: number;
  engagement_pct: number;
  tabs_count: number;
  tabs_worked: string[];
  verdict: "working" | "not_working" | "wasting";
  verdict_label: string;
  work_note: string;
}

export interface WorkConclusionDto {
  verdict: "working" | "not_working" | "wasting";
  verdict_label: string;
  summary: string;
  engagement_score: number;
  working_seconds: number;
  not_working_seconds: number;
  wasting_seconds: number;
  genuine_work_seconds: number;
  light_work_seconds: number;
  passive_open_seconds: number;
  repetitive_seconds: number;
  measured_seconds: number;
  sessions: WorkConclusionSessionDto[];
}

export interface EmployeeTopApp {
  app: string;
  category: ActivityCategory;
  seconds: number;
  minutes: number;
  share_percent: number;
}

export interface EmployeeTrendPoint {
  date: string;
  day_label?: string;
  productive_seconds?: number;
  productive_hours: number;
  neutral_hours: number;
  unproductive_hours: number;
  idle_hours: number;
  pc_started_at?: string | null;
  pc_ended_at?: string | null;
  productivity_score: number;
}

export interface EmployeeWeeklyReportDto {
  start_date: string;
  end_date: string;
  label: string;
  productive_seconds: number;
  neutral_seconds: number;
  unproductive_seconds: number;
  idle_seconds: number;
  total_active_seconds: number;
  total_tracked_seconds: number;
  productive_hours: number;
  productivity_score: number;
  days_active: number;
  days: EmployeeTrendPoint[];
}

export interface EmployeeMonthWeekRow {
  week_label: string;
  start_date: string;
  end_date: string;
  days_active: number;
  productive_seconds: number;
  productive_hours: number;
  neutral_hours?: number;
  unproductive_hours: number;
  idle_hours: number;
  pc_started_at?: string | null;
  pc_ended_at?: string | null;
  productivity_score: number;
}

export interface EmployeeMonthlyReportDto {
  month: string;
  label: string;
  start_date: string;
  end_date: string;
  productive_seconds: number;
  neutral_seconds: number;
  unproductive_seconds: number;
  idle_seconds: number;
  total_active_seconds: number;
  total_tracked_seconds: number;
  productive_hours: number;
  productivity_score: number;
  days_active: number;
  weeks: EmployeeMonthWeekRow[];
}

export interface ActivitySampleDto {
  id: string;
  recorded_at: string;
  work_date: string;
  duration_seconds: number;
  process_name: string;
  window_title: string;
  app_or_domain: string;
  category: ActivityCategory;
  matched_rule_label: string;
  is_idle: boolean;
  idle_seconds: number;
  device_name: string;
}

export interface EmployeeReportResponse {
  date: string;
  employee: EmployeeDto;
  devices: EmployeeDeviceDto[];
  hourly_breakdown: EmployeeHourlyBucket[];
  work_conclusion?: WorkConclusionDto;
  top_apps: EmployeeTopApp[];
  trend: EmployeeTrendPoint[];
  weekly_report: EmployeeWeeklyReportDto;
  monthly_report: EmployeeMonthlyReportDto;
  recent_samples: ActivitySampleDto[];
}

export interface ProductivityRuleDto {
  id: string;
  label: string;
  pattern: string;
  match_field: "both" | "process_name" | "window_title";
  category: "productive" | "neutral" | "unproductive";
  priority: number;
  is_active: boolean;
  created_at: string;
}

export interface EmployeeWritePayload {
  user?: string | null;
  employee_code?: string;
  full_name: string;
  department?: string;
  designation?: string;
  email?: string;
  phone?: string;
  work_shift_hours?: string;
  track_only_shift_hours?: boolean;
  shift_start_time?: string;
  shift_end_time?: string;
  idle_threshold_seconds?: number;
  is_active?: boolean;
  notes?: string;
  initial_device_name?: string;
}

export interface DeviceEnrollmentResponse {
  device: EmployeeDeviceDto;
  raw_token: string;
  server_url: string;
  config_json: Record<string, unknown>;
}
