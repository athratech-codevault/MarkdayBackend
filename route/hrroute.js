router.post("/hr/sync-employee", async (req, res) => {
  try {
    if (req.headers["x-api-key"] !== "ims-secret") {
      return res.status(401).json({ error: "Unauthorized IMS" });
    }

    const { empId, name, email, phone, role, companyCode } = req.body;

    const existing = await User.findOne({ empId, companyCode });

    if (existing) {
      return res.json({ message: "Employee already exists" });
    }

    const newUser = new User({
      empId,
      name,
      email,
      phone,
      role,
      companyCode,
      hireDate: new Date(),
      password: "123456" // temporary password
    });

    await newUser.save();

    res.json({ message: "Employee synced successfully" });

  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Sync error" });
  }
});