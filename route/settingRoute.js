
const express = require("express");
const router = express.Router();

const User = require("../model/user");
const SystemSetting = require("../model/SystemSetting");
const {protect}=require('../middleware/auth')




router.get("/settings/get", protect, async (req, res) => {
  try {
    const settings = await SystemSetting.findOne({
      companyId: req.user.companyId
    });

    res.json({
      success: true,
      settings
    });
  } catch (err) {
    res.status(500).json({
      success: false,
      message: err.message
    });
  }
});
router.put("/settings", protect, async (req, res) => {
  try {
    const settings = await SystemSetting.findOneAndUpdate(
      { companyId: req.user.companyId },
      { $set: req.body },
      { new: true }
    );

    res.json({
      success: true,
      settings
    });
  } catch (err) {
    res.status(500).json({
      success: false,
      message: err.message
    });
  }
});


router.put("/settings/activation", protect, async (req, res) => {
  try {
    const settings = await SystemSetting.findOneAndUpdate(
      { companyId: req.user.companyId },

      {
        $set: req.body
      },

      {
        new: true
      }
    );

    return res.json({
      success: true,
      message: "Settings updated successfully",
      settings
    });

  } catch (err) {
    return res.status(500).json({
      success: false,
      message: err.message
    });
  }
});




module.exports = router;
