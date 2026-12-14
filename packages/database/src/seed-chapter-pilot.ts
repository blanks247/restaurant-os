/**
 * Idempotent CHAPTER (Gudivada, Andhra Pradesh) Pilot Onboarding Seed Script.
 * Run ONLY when explicitly authorized by the restaurant owner to provision pilot data:
 *   DATABASE_URL="<admin-url>" npx tsx packages/database/src/seed-chapter-pilot.ts
 * Never deletes or overwrites existing financial transactions.
 */
import { PrismaClient } from "@prisma/client";

async function main() {
  const prisma = new PrismaClient();
  try {
    const existing = await prisma.restaurant.findFirst({
      where: { brandName: "CHAPTER — Gudivada Pilot" },
    });
    if (existing) {
      console.log(
        `[CHAPTER Pilot] Restaurant already provisioned (id=${existing.id}). Skipping destructive changes.`,
      );
      return;
    }

    console.log(
      "[CHAPTER Pilot] Ready for owner-authorized onboarding via POST /api/v1/auth/register + /api/v1/onboarding wizard.",
    );
    console.log(
      "[CHAPTER Pilot] Recommended pilot config: Timezone=Asia/Kolkata, Currency=INR, Locales=en-IN/hi-IN/te-IN, GST=5% (2.5% CGST + 2.5% SGST), PaperWidth=80mm.",
    );
  } finally {
    await prisma.$disconnect();
  }
}

void main();
