const express = require('express');
const router = express.Router();

const controller = require('../controllers/archiveController');
const auth = require('../middleware/authMiddleware');
const role = require('../middleware/roleMiddleware');

router.use(auth, role('official', 'admin'));
router.get('/', controller.getArchivedRecords);
router.post('/:id/restore', controller.restoreRecord);
router.post('/:type/:id', controller.archiveRecord);

module.exports = router;
