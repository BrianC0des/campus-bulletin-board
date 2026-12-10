import express from 'express';
import cors from 'cors';
import dotenv from 'dotenv';
import path from 'path';
import { fileURLToPath } from 'url';

import authRoutes from './routes/auth.js';
import announcementRoutes from './routes/announcements.js';
import displayRoutes from './routes/displays.js';
import pairingRoutes from './routes/pairing.js';
import userRoutes from './routes/users.js';
import collegeRoutes from './routes/colleges.js';
import organizationRoutes from './routes/organizations.js';
import { errorHandler } from './middleware/errors.js';
import { assertAuthConfig, isDevMailboxEnabled } from './middleware/auth.js';
import { parseTrustedProxyCidrs } from './middleware/trustedProxy.js';
import { devMailbox, clearDevMailbox } from './services/emailService.js';

dotenv.config();
assertAuthConfig();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = process.env.PORT || 5000;
// Trust forwarded client IPs only from explicitly configured proxy addresses.
app.set('trust proxy', parseTrustedProxyCidrs(process.env.TRUSTED_PROXY_CIDRS));

app.use(cors({ origin: process.env.CLIENT_URL || 'http://localhost:5173', credentials: true }));
// 10mb: base64-encoded poster PNGs would otherwise hit 413
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true, limit: '1mb' }));

// serve uploaded images as static files
app.use('/uploads', express.static(path.join(__dirname, '../uploads')));

// health check endpoint
app.get('/health', (req, res) => {
  res.json({ status: 'ok', serverTime: new Date().toISOString() });
});

// The dev mailbox is available only in an explicitly opted-in local/test runtime.
if (isDevMailboxEnabled()) {
  app.get('/api/dev/mailbox', (req, res) => {
    res.json({ emails: devMailbox });
  });

  app.delete('/api/dev/mailbox', (req, res) => {
    clearDevMailbox();
    res.json({ success: true, message: 'Dev mailbox cleared' });
  });
}

// api routes
app.use('/api/auth', authRoutes);
app.use('/api/announcements', announcementRoutes);
app.use('/api/displays', displayRoutes);
app.use('/api/pairing', pairingRoutes);
app.use('/api/users', userRoutes);
app.use('/api/colleges', collegeRoutes);
app.use('/api/organizations', organizationRoutes);

app.use(errorHandler);

app.listen(PORT, () => {
  console.log(`Server running on port ${PORT}`);
});

export default app;
