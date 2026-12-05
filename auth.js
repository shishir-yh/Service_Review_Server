// Verifies Firebase ID tokens sent by the client as "Authorization: Bearer <token>".
// Uses Google's public keys, so no Firebase service-account file is needed.
const { createRemoteJWKSet, jwtVerify } = require('jose');

const PROJECT_ID = process.env.FIREBASE_PROJECT_ID || 'service-review-a2ab2';
const ADMIN_EMAIL = (process.env.ADMIN_EMAIL || '').toLowerCase();

const JWKS = createRemoteJWKSet(
    new URL('https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com')
);

async function verifyToken(req) {
    const header = req.get('Authorization') || '';
    const token = header.startsWith('Bearer ') ? header.slice(7) : null;
    if (!token) return null;
    try {
        const { payload } = await jwtVerify(token, JWKS, {
            issuer: `https://securetoken.google.com/${PROJECT_ID}`,
            audience: PROJECT_ID,
        });
        if (!payload.email) return null;
        return {
            uid: payload.sub,
            email: String(payload.email).toLowerCase(),
            name: payload.name || '',
            picture: payload.picture || '',
        };
    } catch {
        return null;
    }
}

// Any signed-in user
async function requireUser(req, res, next) {
    const user = await verifyToken(req);
    if (!user) return res.status(401).send({ success: false, message: 'Please log in again.' });
    req.user = user;
    next();
}

// Only the admin account (ADMIN_EMAIL in .env)
async function requireAdmin(req, res, next) {
    const user = await verifyToken(req);
    if (!user) return res.status(401).send({ success: false, message: 'Please log in again.' });
    if (!ADMIN_EMAIL || user.email !== ADMIN_EMAIL) {
        return res.status(403).send({ success: false, message: 'Admins only.' });
    }
    req.user = user;
    next();
}

module.exports = { requireUser, requireAdmin, ADMIN_EMAIL };
