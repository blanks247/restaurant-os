import { PrismaClient } from "@prisma/client";
import { PERMISSIONS, RoleCode, type PermissionCode } from "@restaurant-os/types";

const prisma = new PrismaClient();

const ROLE_TEMPLATES: Array<{
  code: RoleCode;
  name: string;
  maxDiscountPct: number;
  permissions: PermissionCode[];
}> = [
  {
    code: RoleCode.OWNER,
    name: "Owner",
    maxDiscountPct: 100,
    permissions: Object.values(PERMISSIONS),
  },
  {
    code: RoleCode.MANAGER,
    name: "Manager",
    maxDiscountPct: 25,
    permissions: [
      PERMISSIONS.STAFF_READ,
      PERMISSIONS.STAFF_MANAGE,
      PERMISSIONS.MENU_READ,
      PERMISSIONS.MENU_WRITE,
      PERMISSIONS.MENU_AVAILABILITY_TOGGLE,
      PERMISSIONS.POS_ORDER_CREATE,
      PERMISSIONS.POS_BILL_FINALIZE,
      PERMISSIONS.POS_PAYMENT_CAPTURE,
      PERMISSIONS.POS_DISCOUNT_APPLY,
      PERMISSIONS.POS_BILL_VOID,
      PERMISSIONS.POS_BILL_REFUND,
      PERMISSIONS.SHIFT_MANAGE,
      PERMISSIONS.KDS_VIEW,
      PERMISSIONS.KDS_UPDATE,
      PERMISSIONS.INVENTORY_READ,
      PERMISSIONS.INVENTORY_WRITE,
      PERMISSIONS.INVENTORY_APPROVE,
      PERMISSIONS.RECIPE_STEPS_READ,
      PERMISSIONS.RECIPE_COST_READ,
      PERMISSIONS.RECIPE_WRITE,
      PERMISSIONS.PURCHASE_MANAGE,
      PERMISSIONS.PURCHASE_APPROVE,
      PERMISSIONS.EXPENSE_READ,
      PERMISSIONS.EXPENSE_WRITE,
      PERMISSIONS.FINANCE_REPORTS_READ,
      PERMISSIONS.AUDIT_LOGS_READ,
    ],
  },
  {
    code: RoleCode.CASHIER,
    name: "Cashier",
    maxDiscountPct: 10,
    permissions: [
      PERMISSIONS.MENU_READ,
      PERMISSIONS.MENU_AVAILABILITY_TOGGLE,
      PERMISSIONS.POS_ORDER_CREATE,
      PERMISSIONS.POS_BILL_FINALIZE,
      PERMISSIONS.POS_PAYMENT_CAPTURE,
      PERMISSIONS.POS_DISCOUNT_APPLY,
      PERMISSIONS.SHIFT_MANAGE,
      PERMISSIONS.KDS_VIEW,
    ],
  },
  {
    code: RoleCode.WAITER,
    name: "Waiter / Captain",
    maxDiscountPct: 0,
    permissions: [
      PERMISSIONS.MENU_READ,
      PERMISSIONS.POS_ORDER_CREATE,
      PERMISSIONS.KDS_VIEW,
    ],
  },
  {
    code: RoleCode.KITCHEN,
    name: "Kitchen Staff",
    maxDiscountPct: 0,
    permissions: [
      PERMISSIONS.MENU_READ,
      PERMISSIONS.MENU_AVAILABILITY_TOGGLE,
      PERMISSIONS.KDS_VIEW,
      PERMISSIONS.KDS_UPDATE,
      PERMISSIONS.INVENTORY_READ,
      PERMISSIONS.RECIPE_STEPS_READ,
    ],
  },
  {
    code: RoleCode.INVENTORY_MGR,
    name: "Inventory Manager",
    maxDiscountPct: 0,
    permissions: [
      PERMISSIONS.MENU_READ,
      PERMISSIONS.MENU_AVAILABILITY_TOGGLE,
      PERMISSIONS.INVENTORY_READ,
      PERMISSIONS.INVENTORY_WRITE,
      PERMISSIONS.INVENTORY_APPROVE,
      PERMISSIONS.RECIPE_STEPS_READ,
      PERMISSIONS.RECIPE_COST_READ,
      PERMISSIONS.RECIPE_WRITE,
      PERMISSIONS.PURCHASE_MANAGE,
    ],
  },
  {
    code: RoleCode.ACCOUNTANT,
    name: "Accountant",
    maxDiscountPct: 0,
    permissions: [
      PERMISSIONS.TENANT_SETTINGS_READ,
      PERMISSIONS.MENU_READ,
      PERMISSIONS.INVENTORY_READ,
      PERMISSIONS.RECIPE_COST_READ,
      PERMISSIONS.EXPENSE_READ,
      PERMISSIONS.EXPENSE_WRITE,
      PERMISSIONS.FINANCE_REPORTS_READ,
      PERMISSIONS.AUDIT_LOGS_READ,
    ],
  },
];

const DEFAULT_PLANS = [
  { code: "starter", name: "Starter", monthlyPrice: 499, annualPrice: 4990, maxOutlets: 1, maxEmployees: 5 },
  { code: "basic", name: "Basic", monthlyPrice: 999, annualPrice: 9990, maxOutlets: 1, maxEmployees: 15 },
  { code: "professional", name: "Professional", monthlyPrice: 1999, annualPrice: 19990, maxOutlets: 3, maxEmployees: 50 },
  { code: "business", name: "Business", monthlyPrice: 3999, annualPrice: 39990, maxOutlets: 10, maxEmployees: 200 },
];

async function seed() {
  for (const plan of DEFAULT_PLANS) {
    await prisma.plan.upsert({
      where: { code: plan.code },
      update: { name: plan.name, monthlyPrice: plan.monthlyPrice, annualPrice: plan.annualPrice },
      create: plan,
    });
  }

  for (const code of Object.values(PERMISSIONS)) {
    const [module] = code.split(".");
    await prisma.permission.upsert({
      where: { code },
      update: {},
      create: { code, module, description: `Permission for ${code}` },
    });
  }

  const allPerms = await prisma.permission.findMany();
  const permByCode = new Map(allPerms.map((p) => [p.code, p.id]));

  for (const tpl of ROLE_TEMPLATES) {
    let role = await prisma.role.findFirst({
      where: { tenantId: null, code: tpl.code },
    });
    if (!role) {
      role = await prisma.role.create({
        data: {
          tenantId: null,
          code: tpl.code,
          name: tpl.name,
          maxDiscountPct: tpl.maxDiscountPct,
          isSystem: true,
        },
      });
    }

    for (const permCode of tpl.permissions) {
      const permissionId = permByCode.get(permCode);
      if (permissionId) {
        await prisma.rolePermission.upsert({
          where: { roleId_permissionId: { roleId: role.id, permissionId } },
          update: {},
          create: { roleId: role.id, permissionId },
        });
      }
    }
  }

  console.log("Seed completed: plans, permissions, and 7 system roles provisioned.");
}

seed()
  .catch((err) => {
    console.error("Seed failed:", err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
