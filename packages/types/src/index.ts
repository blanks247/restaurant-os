export type SupportedLocale = "en-IN" | "hi-IN" | "te-IN";

export const DEFAULT_LOCALE: SupportedLocale = "en-IN";
export const SUPPORTED_LOCALES: readonly SupportedLocale[] = [
  "en-IN",
  "hi-IN",
  "te-IN",
] as const;

export enum RoleCode {
  OWNER = "OWNER",
  MANAGER = "MANAGER",
  CASHIER = "CASHIER",
  WAITER = "WAITER",
  KITCHEN = "KITCHEN",
  INVENTORY_MGR = "INVENTORY_MGR",
  ACCOUNTANT = "ACCOUNTANT",
}

export const PERMISSIONS = {
  TENANT_SETTINGS_READ: "tenant.settings.read",
  TENANT_SETTINGS_WRITE: "tenant.settings.write",
  OUTLET_MANAGE: "outlet.manage",
  STAFF_READ: "staff.read",
  STAFF_MANAGE: "staff.manage",
  MENU_READ: "menu.read",
  MENU_WRITE: "menu.write",
  MENU_AVAILABILITY_TOGGLE: "menu.availability.toggle",
  POS_ORDER_CREATE: "pos.order.create",
  POS_BILL_FINALIZE: "pos.bill.finalize",
  POS_PAYMENT_CAPTURE: "pos.payment.capture",
  POS_DISCOUNT_APPLY: "pos.discount.apply",
  POS_BILL_VOID: "pos.bill.void",
  POS_BILL_REFUND: "pos.bill.refund",
  SHIFT_MANAGE: "shift.manage",
  KDS_VIEW: "kds.view",
  KDS_UPDATE: "kds.update",
  INVENTORY_READ: "inventory.read",
  INVENTORY_WRITE: "inventory.write",
  INVENTORY_APPROVE: "inventory.approve",
  RECIPE_STEPS_READ: "recipe.steps.read",
  RECIPE_COST_READ: "recipe.cost.read",
  RECIPE_WRITE: "recipe.write",
  PURCHASE_MANAGE: "purchase.manage",
  PURCHASE_APPROVE: "purchase.approve",
  EXPENSE_READ: "expense.read",
  EXPENSE_WRITE: "expense.write",
  FINANCE_REPORTS_READ: "finance.reports.read",
  AUDIT_LOGS_READ: "audit.logs.read",
} as const;

export type PermissionCode = (typeof PERMISSIONS)[keyof typeof PERMISSIONS];

/**
 * Authenticated tenant context derived strictly from server-verified JWT.
 * Client-supplied tenantId values are NEVER accepted.
 */
export interface AuthenticatedTenantUser {
  userId: string;
  tenantId: string;
  email: string;
  fullName: string;
  preferredLocale: SupportedLocale;
  roleCode: RoleCode;
  /** Empty array + isAllOutlets=true means tenant-wide access (Owner). */
  isAllOutlets: boolean;
  allowedOutletIds: string[];
  permissions: PermissionCode[];
  maxDiscountPct: number;
}

export interface ApiSuccessResponse<T> {
  data: T;
  meta: {
    requestId: string;
    timestamp: string;
  };
}

export interface ApiErrorResponse {
  error: {
    code: string;
    message: string;
    details?: Array<{ field?: string; issue: string }>;
    requestId: string;
  };
}

export type OfflineSyncEventType =
  | "ORDER_CREATED"
  | "ORDER_ITEMS_ADDED"
  | "BILL_FINALIZED"
  | "PAYMENT_CAPTURED"
  | "OFFLINE_BILL_COMPLETED"
  | "SHIFT_OPENED"
  | "SHIFT_CLOSED";

export interface OfflineSyncEvent<TPayload = Record<string, unknown>> {
  idempotencyKey: string;
  terminalCode: string;
  outletId: string;
  eventType: OfflineSyncEventType;
  clientTimestamp: string;
  payload: TPayload;
}

export type OfflineSyncStatus =
  | "APPLIED"
  | "DUPLICATE_IGNORED"
  | "CONFLICT_FLAGGED"
  | "REJECTED";
