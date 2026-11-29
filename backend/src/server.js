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
import { errorHandler } from './middleware/errors.js';

import { pool } from './config/db.js';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = process.env.PORT || 5000;

const allowedOrigins = [
  process.env.CLIENT_URL,
  'http://localhost:5173',
  'http://127.0.0.1:5173',
  'http://localhost:4173',
  'http://127.0.0.1:4173',
].filter(Boolean);

app.use(cors({
  origin: (origin, callback) => {
    if (!origin || allowedOrigins.includes(origin) || process.env.NODE_ENV !== 'production') {
      return callback(null, true);
    }
    return callback(new Error('Not allowed by CORS'));
  },
  credentials: true,
}));

// 10mb: base64-encoded poster PNGs would otherwise hit 413
app.use(express.json({ limit: '10mb' }));

// serve uploaded images as static files
app.use('/uploads', express.static(path.join(__dirname, '../uploads')));

// health check endpoint
app.get('/health', async (req, res) => {
  let dbStatus = 'connected';
  try {
    await pool.query('SELECT 1');
  } catch {
    dbStatus = 'disconnected';
  }
  res.json({
    status: dbStatus === 'connected' ? 'ok' : 'degraded',
    database: dbStatus,
    serverTime: new Date().toISOString(),
  });
});

// api routes
app.use('/api/auth', authRoutes);
app.use('/api/announcements', announcementRoutes);
app.use('/api/displays', displayRoutes);
app.use('/api/pairing', pairingRoutes);
app.use('/api/users', userRoutes);
app.use('/api/colleges', collegeRoutes);

app.use(errorHandler);

app.listen(PORT, () => {
  console.log(`Server running on port ${PORT}`);
});

export default app;
