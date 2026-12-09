const express = require("express");
const router = express.Router();

const { verifyErpSyncSignature } = require("../middleware/erpSyncAuth");
const erpSyncCtrl = require("../controllers/erpSyncController");

router.use(verifyErpSyncSignature);

router.get("/health", erpSyncCtrl.health);
router.put("/products/upsert", erpSyncCtrl.upsertProduct);
router.post("/inventory/sync", erpSyncCtrl.syncInventory);
router.post("/sales/record", erpSyncCtrl.recordOfflineSale);
router.get("/orders", erpSyncCtrl.pullOrders);
router.patch("/orders/:externalOrderId/status", erpSyncCtrl.updateOrderStatus);

module.exports = router;
