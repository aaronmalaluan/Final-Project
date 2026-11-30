const db = require('../config/database');

exports.getPrograms = async (req, res) => {
    try {
        const [programs] = await db.execute(
            `SELECT ap.id, ap.author_id, ap.title, ap.category, ap.description,
                    ap.eligibility, DATE_FORMAT(ap.deadline, '%Y-%m-%d') AS deadline,
                    ap.created_at,
                    EXISTS (
                        SELECT 1
                        FROM archived_records ar
                        WHERE ar.entity_type = 'assistance'
                          AND ar.source_id = ap.id
                    ) AS is_archived
             FROM assistance_programs ap
             ORDER BY ap.created_at DESC`
        );
        res.json(programs);
    } catch (error) {
        console.error('Get assistance programs error:', error);
        res.status(500).json({ message: 'Unable to retrieve assistance programs.' });
    }
};

exports.createProgram = async (req, res) => {
    const { title, category, description, eligibility, deadline } = req.body;
    if (!title || !category || !description) {
        return res.status(400).json({ message: 'Title, category, and description are required.' });
    }
    if (typeof deadline !== 'string' || !deadline.trim()) {
        return res.status(400).json({ message: 'A deadline is required.' });
    }

    const deadlineDate = deadline.trim();
    const parsedDeadline = new Date(`${deadlineDate}T00:00:00.000Z`);
    if (
        !/^\d{4}-\d{2}-\d{2}$/.test(deadlineDate) ||
        Number.isNaN(parsedDeadline.getTime()) ||
        parsedDeadline.toISOString().slice(0, 10) !== deadlineDate
    ) {
        return res.status(400).json({ message: 'Enter a valid deadline date.' });
    }

    const today = new Date();
    const todayDate = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
    if (deadlineDate < todayDate) {
        return res.status(400).json({ message: 'The deadline cannot be in the past.' });
    }

    try {
        const [result] = await db.execute(
            `INSERT INTO assistance_programs
             (author_id, title, category, description, eligibility, deadline)
             VALUES (?, ?, ?, ?, ?, ?)`,
            [
                req.session.userId,
                title.trim(),
                category.trim(),
                description,
                eligibility || null,
                deadlineDate
            ]
        );
        res.status(201).json({ message: 'Assistance program published.', id: result.insertId });
    } catch (error) {
        console.error('Create assistance program error:', error);
        res.status(500).json({ message: 'Unable to publish the assistance program.' });
    }
};

exports.deleteProgram = async (req, res) => {
    const { id } = req.params;
    if (!/^\d+$/.test(id) || Number(id) < 1) {
        return res.status(400).json({ message: 'Invalid assistance program ID.' });
    }

    let connection;
    try {
        connection = await db.getConnection();
        await connection.beginTransaction();
        const [archivedResult] = await connection.execute(
            `DELETE FROM archived_records
             WHERE entity_type = 'assistance' AND source_id = ?`,
            [id]
        );
        const [result] = await connection.execute(
            'DELETE FROM assistance_programs WHERE id = ?',
            [id]
        );
        if (!result.affectedRows && !archivedResult.affectedRows) {
            await connection.rollback();
            return res.status(404).json({ message: 'Assistance program not found.' });
        }

        await connection.commit();
        res.json({ message: 'Assistance program deleted.' });
    } catch (error) {
        if (connection) {
            await connection.rollback();
        }
        console.error('Delete assistance program error:', error);
        res.status(500).json({ message: 'Unable to delete the assistance program.' });
    } finally {
        if (connection) {
            connection.release();
        }
    }
};
