import { ForbiddenException, Injectable, NotFoundException } from "@nestjs/common";
import PDFDocument from "pdfkit";
import { PrismaClient, withTenantContext } from "@restaurant-os/database";
import type { AuthenticatedTenantUser } from "@restaurant-os/types";
import { microUnitsToDisplay } from "@restaurant-os/utils";

function formatInrPaise(paise: bigint): string {
  const num = Number(paise) / 100;
  return `Rs. ${num.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

@Injectable()
export class PoPdfService {
  constructor(private readonly prisma: PrismaClient) {}

  /**
   * Dedicated server-side GST-compliant Purchase Order PDF generator (PDFKit).
   * Never depends on browser window.print().
   */
  async generatePurchaseOrderPdf(
    user: AuthenticatedTenantUser,
    poId: string,
  ): Promise<{ buffer: Buffer; filename: string }> {
    const data = await withTenantContext(
      this.prisma,
      user.tenantId,
      async (tx) => {
        const po = await tx.purchaseOrder.findFirst({
          where: { id: poId, tenantId: user.tenantId },
          include: {
            supplier: true,
            outlet: { include: { restaurant: true } },
            items: { include: { item: true } },
          },
        });
        if (!po) {
          throw new NotFoundException({
            code: "PO_NOT_FOUND",
            message: "Purchase order not found.",
          });
        }
        if (!user.isAllOutlets && !user.allowedOutletIds.includes(po.outletId)) {
          throw new ForbiddenException({
            code: "OUTLET_ACCESS_DENIED",
            message: "Not authorized to export Purchase Orders for this outlet.",
          });
        }
        return po;
      },
    );

    const buffer = await new Promise<Buffer>((resolve, reject) => {
      const doc = new PDFDocument({ size: "A4", margin: 40 });
      const chunks: Buffer[] = [];
      doc.on("data", (chunk: Buffer) => chunks.push(chunk));
      doc.on("end", () => resolve(Buffer.concat(chunks)));
      doc.on("error", reject);

      const restaurant = data.outlet.restaurant;
      const gstin = data.outlet.gstinOverride ?? restaurant.gstin ?? "UNREGISTERED";

      // Header Banner
      doc.fontSize(18).font("Helvetica-Bold").text(restaurant.brandName, 40, 40);
      doc
        .fontSize(9)
        .font("Helvetica")
        .text(`Legal Name: ${restaurant.legalName}`, 40, 62)
        .text(`Outlet: ${data.outlet.name} (${data.outlet.code})`, 40, 75)
        .text(`GSTIN: ${gstin}   |   FSSAI: ${restaurant.fssaiNumber ?? "N/A"}`, 40, 88);

      doc
        .fontSize(16)
        .font("Helvetica-Bold")
        .text("PURCHASE ORDER", 360, 40, { align: "right" });
      doc
        .fontSize(9)
        .font("Helvetica")
        .text(`PO Number: ${data.poNumber}`, 360, 62, { align: "right" })
        .text(`Financial Year: ${data.financialYear}`, 360, 75, { align: "right" })
        .text(`Status: ${data.status}`, 360, 88, { align: "right" })
        .text(`Date: ${data.createdAt.toISOString().slice(0, 10)}`, 360, 101, {
          align: "right",
        });

      doc.moveTo(40, 118).lineTo(555, 118).stroke();

      // Supplier Block
      doc.fontSize(10).font("Helvetica-Bold").text("SUPPLIER DETAILS", 40, 128);
      doc
        .fontSize(9)
        .font("Helvetica")
        .text(`${data.supplier.name} (${data.supplier.code})`, 40, 143)
        .text(`GSTIN: ${data.supplier.gstin ?? "N/A"}`, 40, 156)
        .text(`Phone: ${data.supplier.phone ?? "N/A"}   |   Terms: Net ${data.supplier.paymentTermsDays} days`, 40, 169)
        .text(`Address: ${data.supplier.billingAddress ?? "On file"}`, 40, 182);

      // Items Table Header
      let y = 210;
      doc.rect(40, y, 515, 20).fill("#F1F5F9");
      doc
        .fillColor("#0F172A")
        .fontSize(8)
        .font("Helvetica-Bold")
        .text("#", 45, y + 6)
        .text("Item / SKU", 65, y + 6)
        .text("Qty", 230, y + 6, { width: 55, align: "right" })
        .text("Rate", 290, y + 6, { width: 60, align: "right" })
        .text("Taxable", 355, y + 6, { width: 65, align: "right" })
        .text("GST", 425, y + 6, { width: 55, align: "right" })
        .text("Total", 485, y + 6, { width: 65, align: "right" });

      y += 24;
      doc.font("Helvetica").fontSize(8);

      data.items.forEach((line, idx) => {
        const nameMap = line.item.nameI18n as Record<string, string>;
        const itemName = nameMap["en-IN"] ?? Object.values(nameMap)[0] ?? line.item.sku;
        const taxable = line.lineTotalPaise - line.taxPaise;
        const gstPct = (line.taxRateBps / 100).toFixed(1);

        doc
          .fillColor("#0F172A")
          .text(String(idx + 1), 45, y)
          .text(`${itemName} (${line.item.sku})`, 65, y, { width: 160 })
          .text(`${microUnitsToDisplay(line.orderedMicro)} ${line.item.baseUnit}`, 230, y, {
            width: 55,
            align: "right",
          })
          .text(formatInrPaise(line.unitCostPaise), 290, y, { width: 60, align: "right" })
          .text(formatInrPaise(taxable), 355, y, { width: 65, align: "right" })
          .text(`${gstPct}% (${formatInrPaise(line.taxPaise)})`, 420, y, {
            width: 65,
            align: "right",
          })
          .text(formatInrPaise(line.lineTotalPaise), 485, y, { width: 65, align: "right" });

        y += 20;
      });

      doc.moveTo(40, y + 4).lineTo(555, y + 4).stroke();
      y += 14;

      // GST & Totals Summary
      const halfTax = data.taxTotalPaise / 2n;
      const remTax = data.taxTotalPaise - halfTax;
      doc
        .fontSize(9)
        .font("Helvetica")
        .text(`Taxable Subtotal: ${formatInrPaise(data.subtotalPaise)}`, 340, y, {
          width: 210,
          align: "right",
        })
        .text(`CGST: ${formatInrPaise(halfTax)}   |   SGST: ${formatInrPaise(remTax)}`, 340, y + 14, {
          width: 210,
          align: "right",
        })
        .font("Helvetica-Bold")
        .fontSize(11)
        .text(`Grand Total: ${formatInrPaise(data.grandTotalPaise)}`, 340, y + 30, {
          width: 210,
          align: "right",
        });

      // Terms & Authorized Signature
      const footerY = Math.max(y + 70, 660);
      doc
        .fontSize(8)
        .font("Helvetica-Bold")
        .text("Terms & Conditions:", 40, footerY)
        .font("Helvetica")
        .text(
          "1. Goods must meet FSSAI hygiene & expiry standards. 2. Quote PO number on all tax invoices & delivery challans. 3. Subject to quality verification at GRN.",
          40,
          footerY + 12,
          { width: 320 },
        );

      doc
        .moveTo(400, footerY + 38)
        .lineTo(550, footerY + 38)
        .stroke()
        .font("Helvetica-Bold")
        .text("Authorized Signatory", 400, footerY + 43, { width: 150, align: "center" });

      doc.end();
    });

    return {
      buffer,
      filename: `${data.poNumber.replace(/[^a-zA-Z0-9_-]/g, "_")}.pdf`,
    };
  }
}
