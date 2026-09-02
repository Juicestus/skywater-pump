import 'dotenv/config';
import express, { type ErrorRequestHandler } from 'express';
import cors from 'cors';
import mongoose from 'mongoose';

const app = express();

app.use(cors({ origin: process.env.CLIENT_URL ?? 'http://localhost:5173' }));
app.use(express.json());

app.get('/api/health', (_req, res) => res.json({ ok: true }));

const errorHandler: ErrorRequestHandler = (err, _req, res, _next) => {
  console.error(err);
  res.status(500).json({ message: err instanceof Error ? err.message : 'Server error' });
};
app.use(errorHandler);

const { MONGO_URI, PORT = 5000 } = process.env;
if (!MONGO_URI) throw new Error('MONGO_URI is not set');

await mongoose.connect(MONGO_URI);
console.log('mongo connected');
app.listen(Number(PORT), () => console.log(`server on :${PORT}`));