const mongoose = require("mongoose");

const featureSchema = new mongoose.Schema({
  key: {
    type: String,
    required: true,
    unique: true
  },

  name: {
    type: String,
    required: true
  },

  pricingType: {
    type: String,
    enum: ["perEmployee", "fixed"],
    default: "fixed"
  },

  price: {
    type: Number,
    default: 0
  },

  status: {
    type: String,
    default: "active"
  }
}, {
  timestamps: true
});

module.exports = mongoose.model("Feature", featureSchema);