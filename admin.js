// Member tracking + admin portal endpoints.
const { ObjectId } = require('mongodb');
const { requireUser, requireAdmin, ADMIN_EMAIL } = require('./auth');

const lower = (v) => String(v || '').trim().toLowerCase();

function registerAdmin(app, { db, serviceCollection, reviewCollection }) {
    const userCollection = db.collection('Users');
    userCollection.createIndex({ email: 1 }, { unique: true }).catch(() => { });

    // Is this email removed by the admin? (used to block posting)
    async function isRemoved(email) {
        if (!email) return false;
        const u = await userCollection.findOne({ email: lower(email) }, { projection: { status: 1 } });
        return u?.status === 'removed';
    }

    // ---------- Called by the site every time someone logs in ----------
    app.post('/users/login', requireUser, async (req, res) => {
        try {
            const { email, name, picture } = req.user;
            const now = new Date();
            const existing = await userCollection.findOne({ email });
            if (existing?.status === 'removed') {
                return res.send({ success: true, status: 'removed' });
            }
            const displayName = req.body?.name || name || existing?.name || '';
            const photo = req.body?.photo || picture || existing?.photo || '';
            // count: false -> just "seen" again in the same browser session
            const countIt = req.body?.count !== false;
            await userCollection.updateOne(
                { email },
                {
                    $set: { name: displayName, photo, lastLoginAt: now, status: 'active' },
                    $setOnInsert: { email, createdAt: now },
                    $inc: { loginCount: countIt ? 1 : 0 },
                },
                { upsert: true }
            );
            res.send({ success: true, status: 'active', isAdmin: email === ADMIN_EMAIL });
        } catch (error) {
            console.error('Error recording login:', error);
            res.status(500).send({ success: false, message: 'Could not record login' });
        }
    });

    // ---------- Admin: overview numbers ----------
    app.get('/admin/stats', requireAdmin, async (req, res) => {
        try {
            const weekAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
            const [members, activeMembers, removedMembers, activeThisWeek, courses, reviews, ratingAgg] = await Promise.all([
                userCollection.countDocuments(),
                userCollection.countDocuments({ status: { $ne: 'removed' } }),
                userCollection.countDocuments({ status: 'removed' }),
                userCollection.countDocuments({ lastLoginAt: { $gte: weekAgo } }),
                serviceCollection.countDocuments(),
                reviewCollection.countDocuments(),
                reviewCollection.aggregate([
                    { $group: { _id: null, avg: { $avg: { $convert: { input: '$rating', to: 'double', onError: null, onNull: null } } } } },
                ]).toArray(),
            ]);
            res.send({ members, activeMembers, removedMembers, activeThisWeek, courses, reviews, avgRating: ratingAgg[0]?.avg || 0 });
        } catch (error) {
            console.error('Error loading admin stats:', error);
            res.status(500).send({ success: false, message: 'Failed to load stats' });
        }
    });

    // ---------- Admin: members with how much they posted ----------
    app.get('/admin/members', requireAdmin, async (req, res) => {
        try {
            const [users, courseCounts, reviewCounts] = await Promise.all([
                userCollection.find().sort({ lastLoginAt: -1 }).toArray(),
                serviceCollection.aggregate([{ $group: { _id: { $toLower: '$userEmail' }, n: { $sum: 1 } } }]).toArray(),
                reviewCollection.aggregate([{ $group: { _id: { $toLower: '$email' }, n: { $sum: 1 } } }]).toArray(),
            ]);
            const cMap = new Map(courseCounts.map((c) => [c._id, c.n]));
            const rMap = new Map(reviewCounts.map((r) => [r._id, r.n]));
            res.send(users.map((u) => ({
                ...u,
                isAdmin: u.email === ADMIN_EMAIL,
                courseCount: cMap.get(u.email) || 0,
                reviewCount: rMap.get(u.email) || 0,
            })));
        } catch (error) {
            console.error('Error loading members:', error);
            res.status(500).send({ success: false, message: 'Failed to load members' });
        }
    });

    // ---------- Admin: all courses (who posted what) ----------
    app.get('/admin/courses', requireAdmin, async (req, res) => {
        try {
            const [courses, counts] = await Promise.all([
                serviceCollection.find().sort({ _id: -1 }).toArray(),
                reviewCollection.aggregate([{ $group: { _id: '$serviceId', n: { $sum: 1 } } }]).toArray(),
            ]);
            const cMap = new Map(counts.map((c) => [String(c._id), c.n]));
            res.send(courses.map((c) => ({ ...c, reviewCount: cMap.get(String(c._id)) || 0, createdAt: c._id.getTimestamp() })));
        } catch (error) {
            console.error('Error loading admin courses:', error);
            res.status(500).send({ success: false, message: 'Failed to load courses' });
        }
    });

    // ---------- Admin: all reviews (who reviewed what) ----------
    app.get('/admin/reviews', requireAdmin, async (req, res) => {
        try {
            const reviews = await reviewCollection.find().sort({ _id: -1 }).toArray();
            const ids = [...new Set(reviews.map((r) => r.serviceId))].filter((id) => ObjectId.isValid(id)).map((id) => new ObjectId(id));
            const courses = await serviceCollection.find({ _id: { $in: ids } }).project({ courseTitle: 1 }).toArray();
            const titles = new Map(courses.map((c) => [String(c._id), c.courseTitle]));
            res.send(reviews.map((r) => ({ ...r, courseTitle: titles.get(r.serviceId) || null })));
        } catch (error) {
            console.error('Error loading admin reviews:', error);
            res.status(500).send({ success: false, message: 'Failed to load reviews' });
        }
    });

    // ---------- Admin: remove / restore a member ----------
    // body: { status: 'removed' | 'active', deleteContent?: boolean }
    app.patch('/admin/members/:email', requireAdmin, async (req, res) => {
        try {
            const email = lower(req.params.email);
            const { status, deleteContent } = req.body || {};
            if (!['removed', 'active'].includes(status)) {
                return res.status(400).send({ success: false, message: 'Invalid status' });
            }
            if (email === ADMIN_EMAIL) {
                return res.status(400).send({ success: false, message: 'The admin account cannot be removed.' });
            }
            const result = await userCollection.updateOne(
                { email },
                { $set: { status, statusChangedAt: new Date() } }
            );
            if (!result.matchedCount) return res.status(404).send({ success: false, message: 'Member not found' });

            let deleted = { courses: 0, reviews: 0 };
            if (status === 'removed' && deleteContent) {
                const emailRx = new RegExp(`^${email.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i');
                const [c, r] = await Promise.all([
                    serviceCollection.deleteMany({ userEmail: emailRx }),
                    reviewCollection.deleteMany({ email: emailRx }),
                ]);
                deleted = { courses: c.deletedCount, reviews: r.deletedCount };
            }
            res.send({ success: true, status, deleted });
        } catch (error) {
            console.error('Error updating member:', error);
            res.status(500).send({ success: false, message: 'Failed to update member' });
        }
    });

    // ---------- Admin: moderation ----------
    app.delete('/admin/courses/:id', requireAdmin, async (req, res) => {
        if (!ObjectId.isValid(req.params.id)) return res.status(404).send({ success: false });
        const r = await serviceCollection.deleteOne({ _id: new ObjectId(req.params.id) });
        await reviewCollection.deleteMany({ serviceId: req.params.id });
        res.send({ success: r.deletedCount > 0 });
    });

    app.delete('/admin/reviews/:id', requireAdmin, async (req, res) => {
        if (!ObjectId.isValid(req.params.id)) return res.status(404).send({ success: false });
        const r = await reviewCollection.deleteOne({ _id: new ObjectId(req.params.id) });
        res.send({ success: r.deletedCount > 0 });
    });

    return { isRemoved };
}

module.exports = { registerAdmin };
