const express = require("express");
const router = express.Router();
const PDFDocument = require("pdfkit");

const Invoice = require("../model/Invoice");
const Company = require("../model/Company");

router.get("/pdf/:id", async (req, res) => {
  try {
    const invoice = await Invoice.findById(req.params.id);

    if (!invoice) {
      return res.status(404).json({
        success: false,
        message: "Invoice not found",
      });
    }

    const company = await Company.findById(invoice.companyId);

    if (!company) {
      return res.status(404).json({
        success: false,
        message: "Company not found",
      });
    }

    res.setHeader("Content-Type", "application/pdf");

    res.setHeader(
      "Content-Disposition",
      `attachment; filename=${invoice.invoiceNumber}.pdf`
    );

    const doc = new PDFDocument({
      size: "A4",
      margin: 40,
    });

    doc.pipe(res);

    const formatDate = (date) =>
      date
        ? new Date(date).toLocaleDateString("en-IN", {
            day: "numeric",
            month: "long",
            year: "numeric",
          })
        : "-";

    const formatMoney = (amount) =>
      `₹${Number(amount || 0).toLocaleString("en-IN", {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      })}`;

    // =================================
    // HEADER
    // =================================

    doc
      .font("Helvetica-Bold")
      .fontSize(24)
      .text("Invoice", 40, 40);

    doc
      .font("Helvetica-Bold")
      .fontSize(18)
      .text(company.companyName || "Company", 360, 40, {
        width: 180,
        align: "right",
      });

    let y = 95;

    // =================================
    // INVOICE DETAILS
    // =================================

    const labelX = 40;
    const valueX = 140;

    const rows = [
      ["Invoice number", invoice.invoiceNumber],
      ["Date of issue", formatDate(invoice.invoiceDate)],
      ["Date due", formatDate(invoice.dueDate)],
      ["Billing cycle", invoice.billingCycle],
      ["Plan name", invoice.planName || "Subscription"],
    ];

    doc.fontSize(10);

    rows.forEach(([label, value]) => {
      doc.font("Helvetica-Bold").text(label, labelX, y);

      doc.font("Helvetica").text(value || "-", valueX, y);

      y += 18;
    });

    y += 30;

    // =================================
    // COMPANY DETAILS
    // =================================

    const leftX = 40;
    const rightX = 320;

    doc.font("Helvetica-Bold");
    doc.text("Company Details", leftX, y);

    doc.font("Helvetica");

    const companyInfo = [
      company.companyName,
      company.address,
      company.email,
      company.phone,
      company.website,
    ]
      .filter(Boolean)
      .join("\n");

    doc.text(companyInfo, leftX, y + 20, {
      width: 220,
    });

    // =================================
    // BILL TO
    // =================================

    doc.font("Helvetica-Bold");
    doc.text("Bill To", rightX, y);

    doc.font("Helvetica");

    doc.text(
      [
        company.companyName,
        company.email,
        company.phone,
      ]
        .filter(Boolean)
        .join("\n"),
      rightX,
      y + 20,
      {
        width: 220,
      }
    );

    y += 150;

    // =================================
    // AMOUNT DUE
    // =================================

    doc
      .font("Helvetica-Bold")
      .fontSize(18)
      .text(
        `${formatMoney(
          invoice.totalAmount || invoice.amount
        )} due ${formatDate(invoice.dueDate)}`,
        40,
        y
      );

    y += 40;

    doc
      .font("Helvetica")
      .fontSize(10)
      .text(
        `${formatDate(
          invoice.invoiceDate
        )} - ${formatDate(invoice.dueDate)}`,
        40,
        y
      );

    y += 50;

    // =================================
    // TABLE HEADER
    // =================================

    doc.font("Helvetica").fontSize(10);

    doc.text("Description", 40, y);

    doc.text("Qty", 340, y, {
      width: 40,
      align: "right",
    });

    doc.text("Unit Price", 420, y, {
      width: 70,
      align: "right",
    });

    doc.text("Amount", 500, y, {
      width: 60,
      align: "right",
    });

    y += 18;

    doc.moveTo(40, y).lineTo(555, y).stroke();

    y += 12;

    // =================================
    // ITEM ROW
    // =================================

    doc.text(
      invoice.planName || "Subscription Plan",
      40,
      y,
      {
        width: 260,
      }
    );

    doc.text("1", 340, y, {
      width: 40,
      align: "right",
    });

    doc.text(
      formatMoney(invoice.amount),
      420,
      y,
      {
        width: 70,
        align: "right",
      }
    );

    doc.text(
      formatMoney(invoice.amount),
      500,
      y,
      {
        width: 60,
        align: "right",
      }
    );

    y += 25;

    doc.moveTo(40, y).lineTo(555, y).stroke();

    y += 35;

    // =================================
    // TOTALS
    // =================================

    const totalLabelX = 380;
    const totalValueX = 470;

    doc.font("Helvetica");

    doc.text("Subtotal", totalLabelX, y);

    doc.text(
      formatMoney(invoice.amount),
      totalValueX,
      y,
      {
        width: 90,
        align: "right",
      }
    );

    y += 20;

    doc.text("Total", totalLabelX, y);

    doc.text(
      formatMoney(
        invoice.totalAmount || invoice.amount
      ),
      totalValueX,
      y,
      {
        width: 90,
        align: "right",
      }
    );

    y += 25;

    doc.font("Helvetica-Bold");

    doc.text("Amount Due", totalLabelX, y);

    doc.text(
      formatMoney(
        invoice.totalAmount || invoice.amount
      ),
      totalValueX,
      y,
      {
        width: 90,
        align: "right",
      }
    );

    y += 70;

    // =================================
    // FOOTER
    // =================================

    doc.font("Helvetica");
    doc.fontSize(10);

    doc.text(
      `Payment Status: ${(
        invoice.paymentStatus || "pending"
      ).toUpperCase()}`,
      40,
      y
    );

    y += 25;

    doc.text(
      `Company Code: ${company.companyCode || "-"}`,
      40,
      y
    );

    y += 20;

    doc.text(
      "Thank you for choosing our services.",
      40,
      y
    );

    doc.end();
  } catch (err) {
    console.error(err);

    if (!res.headersSent) {
      return res.status(500).json({
        success: false,
        message: err.message,
      });
    }
  }
});

module.exports = router;