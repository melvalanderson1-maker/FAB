const express = require("express");

const router = express.Router();

const {
  dashboardQR
} = require("../controllers/qrbed.controller");

router.get("/dashboard", dashboardQR);

module.exports = router;