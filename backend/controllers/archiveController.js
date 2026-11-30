const db = require('../config/database');

const archiveTables = {
    concern: 'concerns',
    lost_found: 'lost_found',
    announcement: 'announcements',
    assistance: 'assistance_programs'
};

exports.getArchivedRecords = async (req, res) => {
    try {
        const [records] = await db.execute(
            `SELECT id, entity_type, source_id, record_data, archived_at
             FROM archived_records
             ORDER BY archived_at DESC`
        );
        res.json({
            records: records.map((record) => ({
                ...record,
                record_data: typeof record.record_data === 'string'
                    ? JSON.parse(record.record_data)
                    : record.record_data
            }))
        });
    } catch (error) {
        console.error('Get archived records error:', error);
        res.status(500).json({ message: 'Unable to retrieve archived records.' });
    }
};

exports.archiveRecord = async (req, res) => {
    const { type, id } = req.params;
    const table = archiveTables[type];

    if (!table) {
        return res.status(400).json({ message: 'Unsupported archive record type.' });
    }
    if (!/^\d+$/.test(id) || Number(id) < 1) {
        return res.status(400).json({ message: 'Invalid record ID.' });
    }

    let connection;
    try {
        connection = await db.getConnection();
        await connection.beginTransaction();

        let record;
        if (type === 'concern') {
            const [concerns] = await connection.execute(
                `SELECT c.*, u.fullname AS resident_name
                 FROM concerns c
                 LEFT JOIN users u ON c.user_id = u.id
                 WHERE c.id = ?
                 FOR UPDATE`,
                [id]
            );
            if (!concerns.length) {
                await connection.rollback();
                return res.status(404).json({ message: 'Concern not found.' });
            }

            const [updates] = await connection.execute(
                `SELECT cu.*, u.fullname AS official_name
                 FROM concern_updates cu
                 LEFT JOIN users u ON cu.official_id = u.id
                 WHERE cu.concern_id = ?
                 ORDER BY cu.created_at ASC`,
                [id]
            );
            record = { ...concerns[0], updates };
        } else if (type === 'announcement') {
            const [announcements] = await connection.execute(
                `SELECT a.*, u.fullname AS author_name
                 FROM announcements a
                 LEFT JOIN users u ON a.author_id = u.id
                 WHERE a.id = ?
                 FOR UPDATE`,
                [id]
            );
            if (!announcements.length) {
                await connection.rollback();
                return res.status(404).json({ message: 'Announcement not found.' });
            }
            record = announcements[0];
        } else if (type === 'assistance') {
            const [programs] = await connection.execute(
                `SELECT ap.*, DATE_FORMAT(ap.deadline, '%Y-%m-%d') AS deadline_date
                 FROM assistance_programs ap
                 WHERE ap.id = ?
                 FOR UPDATE`,
                [id]
            );
            if (!programs.length) {
                await connection.rollback();
                return res.status(404).json({ message: 'Assistance program not found.' });
            }
            record = programs[0];
        } else {
            const [listings] = await connection.execute(
                `SELECT * FROM lost_found WHERE id = ? FOR UPDATE`,
                [id]
            );
            if (!listings.length) {
                await connection.rollback();
                return res.status(404).json({ message: 'Lost and found listing not found.' });
            }
            record = listings[0];
        }

        const [archived] = await connection.execute(
            `INSERT INTO archived_records
             (entity_type, source_id, record_data, archived_by)
             VALUES (?, ?, ?, ?)`,
            [type, id, JSON.stringify(record), req.session.userId]
        );

        if (type === 'concern') {
            await connection.execute(
                'DELETE FROM concern_updates WHERE concern_id = ?',
                [id]
            );
        }
        if (type !== 'announcement' && type !== 'assistance') {
            await connection.execute(`DELETE FROM ${table} WHERE id = ?`, [id]);
        }

        await connection.commit();
        res.status(201).json({ message: 'Record archived.', id: archived.insertId });
    } catch (error) {
        if (connection) {
            await connection.rollback();
        }
        console.error('Archive record error:', error);
        res.status(500).json({ message: 'Unable to archive the record.' });
    } finally {
        if (connection) {
            connection.release();
        }
    }
};

exports.restoreRecord = async (req, res) => {
    const { id } = req.params;
    if (!/^\d+$/.test(id) || Number(id) < 1) {
        return res.status(400).json({ message: 'Invalid archive record ID.' });
    }

    let connection;
    try {
        connection = await db.getConnection();
        await connection.beginTransaction();

        const [archivedRecords] = await connection.execute(
            `SELECT id, entity_type, source_id, record_data
             FROM archived_records
             WHERE id = ?
             FOR UPDATE`,
            [id]
        );
        if (!archivedRecords.length) {
            await connection.rollback();
            return res.status(404).json({ message: 'Archived record not found.' });
        }

        const archived = archivedRecords[0];
        const record = typeof archived.record_data === 'string'
            ? JSON.parse(archived.record_data)
            : archived.record_data;
        if (!record || typeof record !== 'object' || Array.isArray(record)) {
            throw new Error('Archived record data is invalid.');
        }

        if (archived.entity_type === 'concern') {
            if (!Array.isArray(record.updates)) {
                throw new Error('Archived concern updates are invalid.');
            }
            await connection.execute(
                `INSERT INTO concerns
                 (id, user_id, title, description, category, location, status, created_at, updated_at)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
                [
                    archived.source_id,
                    record.user_id,
                    record.title,
                    record.description,
                    record.category,
                    record.location,
                    record.status,
                    record.created_at,
                    record.updated_at
                ]
            );
            for (const update of record.updates) {
                await connection.execute(
                    `INSERT INTO concern_updates
                     (id, concern_id, official_id, update_message, status, created_at)
                     VALUES (?, ?, ?, ?, ?, ?)`,
                    [
                        update.id,
                        archived.source_id,
                        update.official_id,
                        update.update_message,
                        update.status,
                        update.created_at
                    ]
                );
            }
        } else if (archived.entity_type === 'lost_found') {
            await connection.execute(
                `INSERT INTO lost_found
                 (id, user_id, item_name, category, description, location, item_status, contact_info, created_at)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
                [
                    archived.source_id,
                    record.user_id,
                    record.item_name,
                    record.category,
                    record.description,
                    record.location,
                    record.item_status,
                    record.contact_info,
                    record.created_at
                ]
            );
        } else if (archived.entity_type === 'announcement') {
            const [existingAnnouncements] = await connection.execute(
                'SELECT id FROM announcements WHERE id = ? FOR UPDATE',
                [archived.source_id]
            );
            if (!existingAnnouncements.length) {
                await connection.execute(
                    `INSERT INTO announcements
                     (id, author_id, title, category, content, event_date, published_at, created_at)
                     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
                    [
                        archived.source_id,
                        record.author_id,
                        record.title,
                        record.category,
                        record.content,
                        record.event_date || null,
                        record.published_at,
                        record.created_at
                    ]
                );
            }
        } else if (archived.entity_type === 'assistance') {
            const [existingPrograms] = await connection.execute(
                'SELECT id FROM assistance_programs WHERE id = ? FOR UPDATE',
                [archived.source_id]
            );
            if (!existingPrograms.length) {
                await connection.execute(
                    `INSERT INTO assistance_programs
                     (id, author_id, title, category, description, eligibility, deadline, created_at)
                     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
                    [
                        archived.source_id,
                        record.author_id,
                        record.title,
                        record.category,
                        record.description,
                        record.eligibility,
                        record.deadline_date || record.deadline,
                        record.created_at
                    ]
                );
            }
        } else {
            throw new Error('Unsupported archived record type.');
        }

        await connection.execute(
            'DELETE FROM archived_records WHERE id = ?',
            [id]
        );
        await connection.commit();
        res.json({
            message: 'Record restored.',
            entity_type: archived.entity_type
        });
    } catch (error) {
        if (connection) {
            await connection.rollback();
        }
        if (error.code === 'ER_DUP_ENTRY' || error.code === 'ER_NO_REFERENCED_ROW_2') {
            return res.status(409).json({
                message: 'Record cannot be restored because it conflicts with existing data.'
            });
        }
        console.error('Restore archived record error:', error);
        res.status(500).json({ message: 'Unable to restore the archived record.' });
    } finally {
        if (connection) {
            connection.release();
        }
    }
};
