/**
 * Authentication and internal user role types.
 */

export type UserRole = "owner_admin" | "office_worker" | "labour";

export interface AuthUser {
  id: string;
  username: string;
  email: string;
  full_name: string;
  role: UserRole;
  role_label: string;
  is_owner_admin: boolean;
  is_active: boolean;
  can_access_id_card?: boolean;
  can_access_lanyard?: boolean;
  can_create_orders?: boolean;
  can_delete_orders?: boolean;
  can_update_stage?: boolean;
  can_dispatch_orders?: boolean;
  can_manage_labour?: boolean;
  can_manage_clients?: boolean;
  can_manage_items?: boolean;
  can_manage_employees?: boolean;
  allowed_item_categories?: Array<"id_card" | "lanyard">;
  permissions: string[];
  last_login: string | null;
  created_at: string;
  updated_at: string;
}

export interface LoginCredentials {
  username: string;
  password: string;
}

export interface LoginResponse {
  user: AuthUser;
  csrfToken: string;
}

export interface CurrentUserResponse {
  user: AuthUser;
}

export interface ChangePasswordPayload {
  current_password: string;
  new_password: string;
  confirm_password: string;
}
