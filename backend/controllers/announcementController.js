
const db = require('../config/database');

function isValidDateOnly(value) {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
        return false;
    }

    const [year, month, day] = value.split('-').map(Number);
    const date = new Date(Date.UTC(year, month - 1, day));
    return year >= 1000
        && year <= 9999
        && date.getUTCFullYear() === year
        && date.getUTCMonth() === month - 1
        && date.getUTCDate() === day;
}

// GET PUBLISHED ANNOUNCEMENTS
exports.getAnnouncements = async (req, res) => {
    try {
        const [announcements] = await db.execute(
            `SELECT a.*, u.fullname AS author_name,
                    EXISTS (
                        SELECT 1
                        FROM archived_records ar
                        WHERE ar.entity_type = 'announcement'
                          AND ar.source_id = a.id
                    ) AS is_archived
             FROM announcements a
             JOIN users u ON a.author_id = u.id
             WHERE a.published_at IS NOT NULL
               AND a.published_at <= NOW()
             ORDER BY a.published_at DESC`
        );

        const [archivedAnnouncements] = await db.execute(
            `SELECT ar.source_id, ar.record_data
             FROM archived_records ar
             LEFT JOIN announcements a ON a.id = ar.source_id
             WHERE ar.entity_type = 'announcement'
               AND a.id IS NULL`
        );
        const recoveredAnnouncements = archivedAnnouncements
            .map((archived) => {
                const record = typeof archived.record_data === 'string'
                    ? JSON.parse(archived.record_data)
                    : archived.record_data;
                return {
                    ...record,
                    id: record.id || archived.source_id,
                    is_archived: 1
                };
            })
            .filter((announcement) => announcement.published_at);
        const allAnnouncements = [...announcements, ...recoveredAnnouncements];
        allAnnouncements.sort(
            (a, b) => new Date(b.published_at) - new Date(a.published_at)
        );
        res.json(allAnnouncements);

    } catch (error) {
        res.status(500).json({
            message: 'Unable to retrieve announcements.'
        });
    }
};

// OFFICIAL: CREATE ANNOUNCEMENT
exports.createAnnouncement = async (req, res) => {
    try {
        const { title, category, content, event_date } = req.body;

        if (!title || !category || !content) {
            return res.status(400).json({
                message: 'All fields are required.'
            });
        }
        if (event_date && !isValidDateOnly(event_date)) {
            return res.status(400).json({
                message: 'Event date must be a valid calendar date.'
            });
        }

        const [result] = await db.execute(
            `INSERT INTO announcements
            (author_id, title, category, content, event_date, published_at)
            SELECT ?, ?, ?, ?, ?, NOW()
            WHERE ? IS NULL OR CAST(? AS DATE) >= CURRENT_DATE()`,
            [
                req.session.userId,
                title,
                category,
                content,
                event_date || null,
                event_date || null,
                event_date || null
            ]
        );
        if (!result.affectedRows) {
            return res.status(400).json({
                message: 'Event date cannot be before today.'
            });
        }

        res.status(201).json({
            message: 'Announcement published!',
            id: result.insertId
        });

    } catch (error) {
        res.status(500).json({
            message: 'Unable to publish announcement.'
        });
    }
};

// OFFICIAL: DELETE ANNOUNCEMENT
exports.deleteAnnouncement = async (req, res) => {
    if (!/^\d+$/.test(req.params.id) || Number(req.params.id) < 1) {
        return res.status(400).json({
            message: 'Invalid announcement ID.'
        });
    }

    let connection;
    try {
        connection = await db.getConnection();
        await connection.beginTransaction();
        const [archivedResult] = await connection.execute(
            `DELETE FROM archived_records
             WHERE entity_type = 'announcement' AND source_id = ?`,
            [req.params.id]
        );
        const [result] = await connection.execute(
            'DELETE FROM announcements WHERE id = ?',
            [req.params.id]
        );

        if (!result.affectedRows && !archivedResult.affectedRows) {
            await connection.rollback();
            return res.status(404).json({
                message: 'Announcement not found.'
            });
        }

        await connection.commit();
        res.json({
            message: 'Announcement deleted.'
        });

    } catch (error) {
        if (connection) {
            await connection.rollback();
        }
        console.error('Delete announcement error:', error);
        res.status(500).json({
            message: 'Unable to delete announcement.'
        });
    } finally {
        if (connection) {
            connection.release();
        }
    }
};
