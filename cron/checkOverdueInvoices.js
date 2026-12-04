const cron = require("node-cron");
const Invoice = require("../model/Invoice");

// ₹20 per day late fee
const LATE_FEE_PER_DAY = 20;

cron.schedule("0 0 * * *", async () => {
  try {
    console.log("Checking overdue invoices...");

    const invoices = await Invoice.find({
      paymentStatus: { $in: ["pending", "overdue"] },
    });

    for (const invoice of invoices) {
      if (!invoice.dueDate) continue;

      const today = new Date();
      const dueDate = new Date(invoice.dueDate);

      const lateDays = Math.max(
        0,
        Math.floor(
          (today - dueDate) / (1000 * 60 * 60 * 24)
        )
      );

      if (lateDays > 0) {
        invoice.paymentStatus = "overdue";

        invoice.lateFee = lateDays * LATE_FEE_PER_DAY;

        invoice.totalAmount =
          invoice.amount + invoice.lateFee;

        await invoice.save();
      }
    }

    console.log("Overdue invoice check completed.");
  } catch (err) {
    console.log(err.message);
  }
});