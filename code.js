
const express = require("express");
const router = express.Router();
const PDFDocument = require("pdfkit");

const Invoice = require("../model/Invoice");
const Company = require("../model/Company");

router.get("/pdf/:id", async (req, res) => {
  try {
    // ===========================
    // Get Invoice
    // ===========================
    const invoice = await Invoice.findById(req.params.id);

    if (!invoice) {
      return res.status(404).json({
        success: false,
        message: "Invoice not found",
      });
    }

    // ===========================
    // Get Company
    // ===========================
    const company = await Company.findById(invoice.companyId);

    if (!company) {
      return res.status(404).json({
        success: false,
        message: "Company not found",
      });
    }

    // ===========================
    // Headers
    // ===========================
    res.setHeader("Content-Type", "application/pdf");

    if (req.query.download === "true") {
      res.setHeader(
        "Content-Disposition",
        `attachment; filename=${invoice.invoiceNumber}.pdf`
      );
    } else {
      res.setHeader(
        "Content-Disposition",
        "inline"
      );
    }

    // ===========================
    // PDF
    // ===========================
    const doc = new PDFDocument({
      size: "A4",
      margin: 40,
    });

    doc.pipe(res);

    // ===========================
    // Header
    // ===========================
    doc
      .fontSize(28)
      .font("Helvetica-Bold")
      .text("INVOICE", 40, 40);

    doc
      .fontSize(14)
      .font("Helvetica")
      .text(company.companyName, 400, 45);

    doc.moveDown();

    const invoiceDate = invoice.invoiceDate
      ? new Date(invoice.invoiceDate).toLocaleDateString()
      : "-";

    const dueDate = invoice.dueDate
      ? new Date(invoice.dueDate).toLocaleDateString()
      : "-";

    doc.fontSize(11);

    doc.text(`Invoice Number : ${invoice.invoiceNumber}`);
    doc.text(`Invoice Date : ${invoiceDate}`);
    doc.text(`Due Date : ${dueDate}`);
    doc.text(`Billing Cycle : ${invoice.billingCycle || "-"}`);

    doc.moveDown(2);

    // ===========================
    // Bill To
    // ===========================
    doc
      .font("Helvetica-Bold")
      .fontSize(13)
      .text("Bill To");

    doc
      .font("Helvetica")
      .fontSize(11)
      .text(company.companyName);

    doc.text(company.email || "-");

    doc.text(company.phone || "-");

    doc.moveDown(2);

    // ===========================
    // Table Header
    // ===========================
    let y = doc.y;

    doc.font("Helvetica-Bold");

    doc.text("Description", 40, y);

    doc.text("Qty", 320, y);

    doc.text("Unit Price", 390, y);

    doc.text("Amount", 500, y);

    doc
      .moveTo(40, y + 18)
      .lineTo(560, y + 18)
      .stroke();

    // ===========================
    // Table Row
    // ===========================
    doc.font("Helvetica");

    const rowY = y + 28;

    doc.text(
      invoice.planName || "Subscription Plan",
      40,
      rowY
    );

    doc.text("1", 320, rowY);

    doc.text(
      `₹${invoice.amount || 0}`,
      390,
      rowY
    );

    doc.text(
      `₹${invoice.amount || 0}`,
      500,
      rowY
    );

    doc
      .moveTo(40, rowY + 20)
      .lineTo(560, rowY + 20)
      .stroke();

    // ===========================
    // Totals
    // ===========================
    const totalY = rowY + 60;

    const subtotal =
      invoice.amount || 0;

    const discount =
      invoice.discount || 0;

    const tax =
      invoice.tax || 0;

    const lateFee =
      invoice.lateFee || 0;

    const total =
      invoice.totalAmount ||
      subtotal + tax + lateFee - discount;

    doc.text("Subtotal", 380, totalY);
    doc.text(`₹${subtotal}`, 500, totalY);

    doc.text("Discount", 380, totalY + 20);
    doc.text(`₹${discount}`, 500, totalY + 20);

    doc.text("Tax", 380, totalY + 40);
    doc.text(`₹${tax}`, 500, totalY + 40);

    doc.text("Late Fee", 380, totalY + 60);
    doc.text(`₹${lateFee}`, 500, totalY + 60);

    doc
      .font("Helvetica-Bold")
      .text("Total Amount", 380, totalY + 90);

    doc.text(`₹${total}`, 500, totalY + 90);

    // ===========================
    // Payment Status
    // ===========================
    doc.moveDown(7);

    doc
      .font("Helvetica-Bold")
      .fontSize(12)
      .text(
        `Payment Status : ${(
          invoice.paymentStatus || "pending"
        ).toUpperCase()}`
      );

    // ===========================
    // Footer
    // ===========================
    doc.moveDown();

    doc
      .font("Helvetica")
      .fontSize(10)
      .text(
        "Thank you for choosing our services."
      );

    doc.text(
      "This is a computer generated invoice and does not require a signature."
    );

    doc.end();
  } catch (err) {
    console.error(err);

    res.status(500).json({
      success: false,
      message: err.message,
    });
  }
});

module.exports = router;


router.post("/subscription/create", async (req, res) => {
  try {
    const {
      companyId,
      planId,
      billingCycle = "monthly",
      paymentMethod = "",
      transactionId = "",
    } = req.body;

    // ==========================
    // Validation
    // ==========================
    if (!companyId || !planId) {
      return res.status(400).json({
        success: false,
        message: "companyId and planId are required",
      });
    }

    // ==========================
    // Company Check
    // ==========================
    const company = await Company.findById(companyId);

    if (!company) {
      return res.status(404).json({
        success: false,
        message: "Company not found",
      });
    }

    // ==========================
    // Plan Check
    // ==========================
    const plan = await Plan.findById(planId);

    if (!plan) {
      return res.status(404).json({
        success: false,
        message: "Plan not found",
      });
    }

    // ==========================
    // Expire Old Subscription
    // ==========================
    await Subscription.updateMany(
      {
        companyId,
        status: "active",
      },
      {
        $set: {
          status: "expired",
        },
      }
    );

    // ==========================
    // Calculate Amount
    // ==========================
    const amount =
      billingCycle === "yearly"
        ? plan.yearlyPrice
        : plan.monthlyPrice;

    // ==========================
    // Dates
    // ==========================
    const startDate = new Date();
    const endDate = new Date(startDate);

    if (billingCycle === "yearly") {
      endDate.setFullYear(endDate.getFullYear() + 1);
    } else {
      endDate.setMonth(endDate.getMonth() + 1);
    }

    // ==========================
    // Create Subscription
    // ==========================
    const subscription = await Subscription.create({
      companyId,
      planId,
      billingCycle,
      amount,
      startDate,
      endDate,
      status: "active",
      paymentStatus: "paid",
    });

    // ==========================
    // Generate Invoice Number
    // ==========================
    const invoiceNumber =
      "INV-" +
      Date.now() +
      "-" +
      Math.floor(1000 + Math.random() * 9000);

    // ==========================
    // Save Invoice
    // ==========================
    const invoice = await Invoice.create({
      companyId,
      subscriptionId: subscription._id,

      invoiceNumber,

      type: "purchase",

      planName: plan.name,

      billingCycle,

      amount,

      discount: 0,

      tax: 0,

      lateFee: 0,

      totalAmount: amount,

      paymentStatus: "paid",

      paymentMethod,

      transactionId,

      invoiceDate: new Date(),

      dueDate: endDate,
    });

    // ==========================
    // Update Company
    // ==========================
    await Company.findByIdAndUpdate(companyId, {
      subscriptionStatus: "active",
      subscriptionStart: startDate,
      subscriptionEnd: endDate,
    });

    // ==========================
    // Response
    // ==========================
    return res.status(201).json({
      success: true,
      message: "Subscription created successfully",

      subscription,

      invoiceId: invoice._id,

      invoiceNumber: invoice.invoiceNumber,

      previewUrl: `/api/invoice/pdf/${invoice._id}`,

      downloadUrl: `/api/invoice/pdf/${invoice._id}?download=true`,
    });
  } catch (err) {
    console.error(err);

    return res.status(500).json({
      success: false,
      message: err.message,
    });
  }
});

